# gcloud-openai-proxy

本地/局域网 OpenAI-compatible 代理，将客户端请求转发到 Google Cloud Vertex AI / Agent Platform endpoint。

## 能力边界

- 聊天模型走 `/v1/chat/completions`。
- 生图模型走 `/v1/images/generations`。
- `gemini-3-pro-image-preview` 是 image-capable 模型，不是 LLM chat model，不能走 `/v1/chat/completions`。
- MiMo 不经过本代理，仍由 OpenClaw 的 `xiaomi-coding/mimo-v2.5` provider 处理。

## 当前模型

Chat:

- `gemini-3.1-pro-preview` -> `google/gemini-3.1-pro-preview`
- `gemini-3.1-flash-lite-preview` -> `google/gemini-3.1-flash-lite-preview`
- `grok-4.20-non-reasoning` -> `xai/grok-4.20-non-reasoning`

Image:

- `gemini-3-pro-image-preview` -> Vertex Gemini `generateContent`

## 配置

非密钥配置在 `config.json`：

- `listen.host` / `listen.port`
- Vertex project/location/upstream path
- chat/image model registry
- request body limit and upstream timeout
- Gemini chat reasoning default

密钥在 `.env`：

```bash
GOOGLE_PROXY_KEY=your-google-api-key
GOOGLE_PROXY_PORT=18792
PROXY_BEARER_TOKEN=change-me-for-lan-access
```

`PROXY_BEARER_TOKEN` 只在监听非 loopback 地址时必需。本机 `127.0.0.1` / `::1` 请求免鉴权；局域网请求必须带：

```bash
Authorization: Bearer <PROXY_BEARER_TOKEN>
```

如果 `config.json` 绑定 `0.0.0.0` 但没有设置 `PROXY_BEARER_TOKEN`，服务会拒绝启动。

## 运行

```bash
npm start
npm run dev
npm test
```

LaunchAgent 运维：

```bash
npm run install-launchagent
npm run restart
npm run doctor
npm run smoke
```

LaunchAgent:

- Label: `com.qin.gcloud-openai-proxy`
- Script: `/Users/qin/Documents/GoogleCloudAPI/proxy.mjs`
- Logs: `/Users/qin/.openclaw/logs/gcloud-openai-proxy.log` and `.err.log`

## API

Health:

```bash
curl http://127.0.0.1:18792/healthz
```

Models:

```bash
curl http://127.0.0.1:18792/v1/models
```

Chat:

```bash
curl -sS http://127.0.0.1:18792/v1/chat/completions \
  -H "Content-Type: application/json" \
  --data '{
    "model": "gemini-3.1-flash-lite-preview",
    "messages": [{"role": "user", "content": "Reply with only OK."}],
    "max_tokens": 16
  }'
```

Image:

```bash
curl -sS http://127.0.0.1:18792/v1/images/generations \
  -H "Content-Type: application/json" \
  --data '{
    "model": "gemini-3-pro-image-preview",
    "prompt": "A clean product photo of a red cube on a white desk",
    "response_format": "b64_json"
  }'
```

## OpenClaw 集成

OpenClaw 的 `vertex-proxy.baseUrl` 应指向：

```text
http://127.0.0.1:18792/v1
```

OpenClaw LLM provider 只配置 chat 模型，不配置 `gemini-3-pro-image-preview`。

## 设计约束

- Node ESM，零运行时依赖。
- 使用 Node 标准库 HTTP/HTTPS，不引入 Express/Fastify。
- 不记录 API key、Bearer token 或完整图片 base64。
- 旧 Vertex OpenAI 长路径仍兼容 chat 请求一个版本周期，但新配置统一使用 `/v1`。
