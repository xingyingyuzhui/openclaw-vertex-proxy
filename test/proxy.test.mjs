import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.mjs";
import { isAuthorized } from "../src/http.mjs";
import { createRegistry, toOpenAIModelList } from "../src/models.mjs";
import { createProxyServer } from "../src/server.mjs";
import { buildChatPayload, buildImagePayload, toOpenAIImageResponse } from "../src/transform.mjs";

function sampleConfig(overrides = {}) {
  return {
    listen: { host: "127.0.0.1", port: 18792 },
    vertex: {
      host: "aiplatform.googleapis.com",
      project: "gen-lang-client-0746366363",
      location: "global",
      openApiBasePath: "/v1beta1/projects/gen-lang-client-0746366363/locations/global/endpoints/openapi",
      generateContentApiVersion: "v1"
    },
    limits: { maxBodyBytes: 1024 * 1024, upstreamTimeoutMs: 1000 },
    reasoning: { googleChatDefault: "minimal" },
    models: {
      chat: [
        { id: "gemini-3.1-flash-lite-preview", upstream: "google/gemini-3.1-flash-lite-preview", owned_by: "google" },
        { id: "grok-4.20-non-reasoning", upstream: "xai/grok-4.20-non-reasoning", owned_by: "xai" }
      ],
      image: [
        { id: "gemini-3-pro-image-preview", upstream: "gemini-3-pro-image-preview", owned_by: "google", responseModalities: ["TEXT", "IMAGE"] }
      ]
    },
    secrets: { googleProxyKey: "test-key", bearerToken: "lan-token" },
    ...overrides
  };
}

async function withServer(server, fn) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("loadConfig requires GOOGLE_PROXY_KEY", () => {
  const old = process.env.GOOGLE_PROXY_KEY;
  delete process.env.GOOGLE_PROXY_KEY;
  assert.throws(() => loadConfig(new URL("../config.json", import.meta.url)), /GOOGLE_PROXY_KEY/);
  if (old) process.env.GOOGLE_PROXY_KEY = old;
});

test("non-loopback bind requires bearer token", () => {
  const oldKey = process.env.GOOGLE_PROXY_KEY;
  const oldToken = process.env.PROXY_BEARER_TOKEN;
  process.env.GOOGLE_PROXY_KEY = "x";
  delete process.env.PROXY_BEARER_TOKEN;
  const dir = mkdtempSync(join(tmpdir(), "gcloud-openai-proxy-test-"));
  const configPath = join(dir, "config.json");
  writeFileSync(configPath, JSON.stringify({ listen: { host: "0.0.0.0" }, models: { chat: [], image: [] } }));
  assert.throws(() => loadConfig(configPath), /PROXY_BEARER_TOKEN/);
  if (oldKey) process.env.GOOGLE_PROXY_KEY = oldKey; else delete process.env.GOOGLE_PROXY_KEY;
  if (oldToken) process.env.PROXY_BEARER_TOKEN = oldToken; else delete process.env.PROXY_BEARER_TOKEN;
});

test("model registry marks chat and image models", () => {
  const registry = createRegistry(sampleConfig());
  const list = toOpenAIModelList(registry);
  const image = list.data.find((model) => model.id === "gemini-3-pro-image-preview");
  const chat = list.data.find((model) => model.id === "grok-4.20-non-reasoning");
  assert.equal(image.metadata.type, "image");
  assert.equal(chat.metadata.type, "chat");
});

test("chat payload maps short model and injects minimal reasoning", () => {
  const config = sampleConfig();
  const registry = createRegistry(config);
  const output = buildChatPayload({ model: "gemini-3.1-flash-lite-preview", messages: [] }, registry, config);
  assert.equal(output.model, "google/gemini-3.1-flash-lite-preview");
  assert.equal(output.reasoning_effort, "minimal");
});

test("image-only model is rejected on chat endpoint", () => {
  const config = sampleConfig();
  const registry = createRegistry(config);
  assert.throws(() => buildChatPayload({ model: "gemini-3-pro-image-preview", messages: [] }, registry, config), /image-only/);
});

test("image payload maps prompt to generateContent shape", () => {
  const registry = createRegistry(sampleConfig());
  const output = buildImagePayload({ model: "gemini-3-pro-image-preview", prompt: "Draw a red cube." }, registry);
  assert.equal(output.model.upstream, "gemini-3-pro-image-preview");
  assert.equal(output.payload.contents[0].parts[0].text, "Draw a red cube.");
  assert.deepEqual(output.payload.generationConfig.responseModalities, ["TEXT", "IMAGE"]);
});

test("chat model is rejected on image endpoint", () => {
  const registry = createRegistry(sampleConfig());
  assert.throws(() => buildImagePayload({ model: "grok-4.20-non-reasoning", prompt: "x" }, registry), /chat-only/);
});

test("image response converts inline data to OpenAI b64_json", () => {
  const converted = toOpenAIImageResponse({
    candidates: [{ content: { parts: [{ text: "done" }, { inlineData: { data: "abc", mimeType: "image/png" } }] } }]
  });
  assert.equal(converted.data[0].b64_json, "abc");
  assert.equal(converted.data[0].revised_prompt, "done");
});

test("localhost is authorized without bearer token", () => {
  assert.equal(isAuthorized({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }, sampleConfig()), true);
});

test("remote address requires bearer token", () => {
  const config = sampleConfig();
  assert.equal(isAuthorized({ socket: { remoteAddress: "192.168.1.10" }, headers: {} }, config), false);
  assert.equal(isAuthorized({ socket: { remoteAddress: "192.168.1.10" }, headers: { authorization: "Bearer lan-token" } }, config), true);
});

test("server exposes health, models, chat, and image routes", async () => {
  const config = sampleConfig();
  const server = createProxyServer(config, {
    pipeVertex: async (_config, _path, payload, _headers, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ model: payload.model, reasoning_effort: payload.reasoning_effort }));
      return 200;
    },
    requestVertex: async () => ({
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: Buffer.from(JSON.stringify({
        candidates: [{ content: { parts: [{ text: "ok" }, { inlineData: { data: "img" } }] } }]
      }))
    })
  });

  await withServer(server, async (base) => {
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);

    const models = await fetch(`${base}/v1/models`);
    assert.equal(models.status, 200);
    assert.equal((await models.json()).data.length, 3);

    const chat = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "gemini-3.1-flash-lite-preview", messages: [] })
    });
    assert.equal(chat.status, 200);
    assert.equal((await chat.json()).model, "google/gemini-3.1-flash-lite-preview");

    const badChat = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "gemini-3-pro-image-preview", messages: [] })
    });
    assert.equal(badChat.status, 400);

    const image = await fetch(`${base}/v1/images/generations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "gemini-3-pro-image-preview", prompt: "draw" })
    });
    assert.equal(image.status, 200);
    assert.equal((await image.json()).data[0].b64_json, "img");
  });
});
