import { isChatModel, isImageModel, resolveChatModel, resolveImageModel } from "./models.mjs";

export function buildChatPayload(input, registry, config) {
  if (!input.model) {
    const err = new Error("Missing required field: model.");
    err.statusCode = 400;
    throw err;
  }
  if (isImageModel(registry, input.model)) {
    const err = new Error("Model is image-only. Use /v1/images/generations.");
    err.statusCode = 400;
    err.code = "image_model_on_chat_endpoint";
    throw err;
  }

  const model = resolveChatModel(registry, input.model);
  if (!model) {
    const err = new Error(`Unknown chat model: ${input.model}`);
    err.statusCode = 400;
    err.code = "unknown_chat_model";
    throw err;
  }

  const body = { ...input, model: model.upstream };
  if (body.model.startsWith("google/") && !body.reasoning_effort && config.reasoning?.googleChatDefault) {
    body.reasoning_effort = config.reasoning.googleChatDefault;
  }
  return body;
}

export function buildImagePayload(input, registry) {
  if (!input.model) {
    const err = new Error("Missing required field: model.");
    err.statusCode = 400;
    throw err;
  }
  if (isChatModel(registry, input.model)) {
    const err = new Error("Model is chat-only. Use /v1/chat/completions.");
    err.statusCode = 400;
    err.code = "chat_model_on_image_endpoint";
    throw err;
  }

  const model = resolveImageModel(registry, input.model);
  if (!model) {
    const err = new Error(`Unknown image model: ${input.model}`);
    err.statusCode = 400;
    err.code = "unknown_image_model";
    throw err;
  }
  if (!input.prompt || typeof input.prompt !== "string") {
    const err = new Error("Missing required field: prompt.");
    err.statusCode = 400;
    throw err;
  }

  return {
    model,
    payload: {
      contents: [
        {
          role: "user",
          parts: [{ text: input.prompt }]
        }
      ],
      generationConfig: {
        responseModalities: model.responseModalities || ["TEXT", "IMAGE"]
      }
    },
    responseFormat: input.response_format || "b64_json"
  };
}

export function toOpenAIImageResponse(vertexBody, responseFormat = "b64_json") {
  const parts = vertexBody?.candidates?.[0]?.content?.parts || [];
  const images = [];
  const text = [];

  for (const part of parts) {
    if (typeof part.text === "string" && part.text) text.push(part.text);
    const inline = part.inlineData || part.inline_data;
    if (inline?.data) {
      const item = {};
      if (responseFormat === "url") {
        item.b64_json = inline.data;
        item.metadata = { note: "Vertex returned inline image data; URL output is not available." };
      } else {
        item.b64_json = inline.data;
      }
      if (text.length) item.revised_prompt = text.join("\n");
      images.push(item);
    }
  }

  return {
    created: Math.floor(Date.now() / 1000),
    data: images,
    metadata: text.length ? { text: text.join("\n") } : undefined
  };
}
