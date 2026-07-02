import https from "node:https";
import { createThoughtSignatureSseObserver } from "./thought-signatures.mjs";

const ALLOWED_REQUEST_HEADERS = new Set([
  "accept", "content-type", "content-length", "accept-encoding"
]);

const upstreamAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 50,
  maxFreeSockets: 10,
  scheduling: "lifo",
});

function summarizeChatPayload(payload) {
  return {
    model: payload?.model,
    stream: payload?.stream,
    tools: Array.isArray(payload?.tools) ? payload.tools.length : 0,
    messages: Array.isArray(payload?.messages) ? payload.messages.map((message) => ({
      role: message?.role,
      tool_call_id: message?.tool_call_id,
      tool_calls: Array.isArray(message?.tool_calls) ? message.tool_calls.map((toolCall) => ({
        id: toolCall?.id,
        name: toolCall?.function?.name,
        hasThoughtSignature: Boolean(toolCall?.extra_content?.google?.thought_signature)
      })) : undefined
    })) : []
  };
}

function logUpstreamError(statusCode, payload, body) {
  if (statusCode < 400) return;
  const text = body.toString("utf8").slice(0, 2000);
  console.error(JSON.stringify({
    event: "vertex_upstream_error",
    statusCode,
    request: summarizeChatPayload(payload),
    responseBody: text
  }));
}

function buildSafeHeaders(incomingHeaders, config, bodyLength) {
  const headers = { host: config.vertex.host };
  for (const [key, value] of Object.entries(incomingHeaders)) {
    if (ALLOWED_REQUEST_HEADERS.has(key.toLowerCase())) {
      headers[key] = value;
    }
  }
  headers["content-type"] = "application/json";
  headers["accept-encoding"] = "identity";
  headers["content-length"] = bodyLength;
  headers["x-goog-api-key"] = config.secrets.googleProxyKey;
  return headers;
}

export function buildOpenApiPath(config, path) {
  return `${config.vertex.openApiBasePath}${path}`;
}

export function buildGenerateContentPath(config, modelId) {
  return `/${config.vertex.generateContentApiVersion}/projects/${config.vertex.project}/locations/${config.vertex.location}/publishers/google/models/${modelId}:generateContent`;
}

function doRequest(config, path, payload, headers, signal) {
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: config.vertex.host,
      path,
      method: "POST",
      headers,
      timeout: config.limits.upstreamTimeoutMs,
      agent: upstreamAgent,
      signal,
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          statusCode: res.statusCode || 502,
          headers: res.headers,
          body: Buffer.concat(chunks)
        });
      });
    });

    req.on("timeout", () => {
      req.destroy(Object.assign(new Error("Upstream request timed out."), { code: "ETIMEDOUT" }));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function withRetry(fn, { maxRetries = 3, baseDelay = 1000 } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const result = await fn();
    if (result.statusCode !== 429 && result.statusCode !== 503) return result;
    if (attempt === maxRetries) return result;
    const retryAfter = result.headers?.["retry-after"];
    const delay = retryAfter
      ? parseInt(retryAfter, 10) * 1000
      : Math.min(baseDelay * 2 ** attempt + Math.random() * 500, 30_000);
    console.warn(JSON.stringify({
      event: "retry",
      attempt: attempt + 1,
      maxRetries,
      delayMs: delay,
      statusCode: result.statusCode
    }));
    await new Promise(r => setTimeout(r, delay));
  }
}

export async function requestVertex(config, path, payload, incomingHeaders = {}, signal) {
  const body = JSON.stringify(payload);
  const headers = buildSafeHeaders(incomingHeaders, config, Buffer.byteLength(body));

  return withRetry(() => doRequest(config, path, payload, headers, signal));
}

export function pipeVertex(config, path, payload, incomingHeaders, clientRes, thoughtSignatureCache, signal) {
  const body = JSON.stringify(payload);
  const headers = buildSafeHeaders(incomingHeaders, config, Buffer.byteLength(body));

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: config.vertex.host,
      path,
      method: "POST",
      headers,
      timeout: config.limits.upstreamTimeoutMs,
      agent: upstreamAgent,
      signal,
    }, (upstreamRes) => {
      const safeResponseHeaders = {};
      const ALLOWED_RESPONSE_HEADERS = new Set([
        "content-type", "content-length", "cache-control", "x-request-id"
      ]);
      for (const [key, value] of Object.entries(upstreamRes.headers)) {
        if (ALLOWED_RESPONSE_HEADERS.has(key.toLowerCase())) {
          safeResponseHeaders[key] = value;
        }
      }
      clientRes.writeHead(upstreamRes.statusCode || 502, safeResponseHeaders);
      const observer = thoughtSignatureCache ? createThoughtSignatureSseObserver(thoughtSignatureCache) : null;
      const errorChunks = [];
      let errorSize = 0;
      const MAX_ERROR_CAPTURE = 8192;

      upstreamRes.on("data", (chunk) => {
        if (observer && upstreamRes.headers["content-type"]?.includes("text/event-stream")) {
          observer.observe(chunk);
        }
        if ((upstreamRes.statusCode || 502) >= 400 && errorSize < MAX_ERROR_CAPTURE) {
          errorChunks.push(chunk);
          errorSize += chunk.length;
        }
        const ok = clientRes.write(chunk);
        if (!ok) {
          upstreamRes.pause();
          clientRes.once("drain", () => upstreamRes.resume());
        }
      });

      upstreamRes.on("end", () => {
        observer?.flush();
        if ((upstreamRes.statusCode || 502) >= 400) {
          logUpstreamError(upstreamRes.statusCode || 502, payload, Buffer.concat(errorChunks));
        }
        clientRes.end();
        resolve(upstreamRes.statusCode || 502);
      });
    });

    req.on("timeout", () => {
      req.destroy(Object.assign(new Error("Upstream request timed out."), { code: "ETIMEDOUT" }));
    });
    req.on("error", (err) => {
      if (err.name === "AbortError") {
        if (!clientRes.destroyed) clientRes.end();
        resolve(499);
        return;
      }
      reject(err);
    });
    req.write(body);
    req.end();
  });
}
