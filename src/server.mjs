import http from "node:http";
import { createRegistry, toOpenAIModelList } from "./models.mjs";
import { isAuthorized, logRequest, parseJsonBody, readRequestBody, sendError, sendJson } from "./http.mjs";
import { buildChatPayload, buildImagePayload, toOpenAIImageResponse } from "./transform.mjs";
import { buildGenerateContentPath, buildOpenApiPath, pipeVertex, requestVertex } from "./upstream.mjs";
import { summarizeConfig } from "./config.mjs";
import { ThoughtSignatureCache, applyThoughtSignatures } from "./thought-signatures.mjs";

function normalizePath(url) {
  return new URL(url, "http://localhost").pathname;
}

function isLegacyChatPath(config, path) {
  return path === `${config.vertex.openApiBasePath}/chat/completions`;
}

export function createProxyServer(config, deps = {}) {
  const registry = createRegistry(config);
  const vertexPipe = deps.pipeVertex || pipeVertex;
  const vertexRequest = deps.requestVertex || requestVertex;
  const thoughtSignatureCache = deps.thoughtSignatureCache || new ThoughtSignatureCache();

  return http.createServer(async (req, res) => {
    const startedAt = Date.now();
    let status = 500;
    try {
      const path = normalizePath(req.url);

      if (req.method === "GET" && path === "/healthz") {
        status = 200;
        sendJson(res, status, {
          ok: true,
          service: "gcloud-openai-proxy",
          config: summarizeConfig(config)
        });
        return;
      }

      if (!isAuthorized(req, config)) {
        status = 401;
        sendError(res, status, "Missing or invalid bearer token.", "unauthorized");
        return;
      }

      if (req.method === "GET" && path === "/v1/models") {
        status = 200;
        sendJson(res, status, toOpenAIModelList(registry));
        return;
      }

      if (req.method !== "POST") {
        status = 405;
        sendError(res, status, "Only GET /healthz, GET /v1/models, and POST generation requests are supported.", "method_not_allowed");
        return;
      }

      const body = parseJsonBody(await readRequestBody(req, config.limits.maxBodyBytes));

      if (path === "/v1/chat/completions" || isLegacyChatPath(config, path)) {
        let payload = buildChatPayload(body, registry, config);
        if (payload.model.startsWith("google/")) {
          payload = applyThoughtSignatures(payload, thoughtSignatureCache);
        }
        const targetPath = isLegacyChatPath(config, path) ? path : buildOpenApiPath(config, "/chat/completions");
        const ac = new AbortController();
        req.on("close", () => ac.abort());
        status = await vertexPipe(config, targetPath, payload, req.headers, res, thoughtSignatureCache, ac.signal);
        return;
      }

      if (path === "/v1/images/generations") {
        const { model, payload, responseFormat } = buildImagePayload(body, registry);
        const ac = new AbortController();
        req.on("close", () => ac.abort());
        const vertex = await vertexRequest(config, buildGenerateContentPath(config, model.upstream), payload, req.headers, ac.signal);
        status = vertex.statusCode;
        if (status < 200 || status >= 300) {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(vertex.body);
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(vertex.body.toString());
        } catch {
          status = 502;
          sendError(res, status, "Upstream image response was not valid JSON.", "bad_upstream_response");
          return;
        }
        sendJson(res, status, toOpenAIImageResponse(parsed, responseFormat));
        return;
      }

      status = 404;
      sendError(res, status, `Unknown endpoint: ${path}`, "not_found");
    } catch (error) {
      status = error.statusCode || 502;
      if (!res.headersSent) {
        const clientMessage = status >= 500 ? "Internal proxy error." : error.message;
        sendError(res, status, clientMessage, error.code || "proxy_error");
      } else {
        res.end();
      }
    } finally {
      logRequest(req, status, startedAt);
    }
  });
}
