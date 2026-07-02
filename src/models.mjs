export function createRegistry(config) {
  const chatById = new Map();
  const chatByUpstream = new Map();
  const imageById = new Map();
  const imageByUpstream = new Map();

  for (const model of config.models.chat || []) {
    chatById.set(model.id, model);
    chatByUpstream.set(model.upstream, model);
  }
  for (const model of config.models.image || []) {
    imageById.set(model.id, model);
    imageByUpstream.set(model.upstream, model);
  }

  return {
    chatById,
    chatByUpstream,
    imageById,
    imageByUpstream,
    allModels: [...(config.models.chat || []), ...(config.models.image || [])]
  };
}

export function toOpenAIModelList(registry) {
  const created = 0;
  return {
    object: "list",
    data: registry.allModels.map((model) => ({
      id: model.id,
      object: "model",
      created,
      owned_by: model.owned_by || "google",
      metadata: {
        type: registry.imageById.has(model.id) ? "image" : "chat",
        upstream: model.upstream
      }
    }))
  };
}

export function resolveChatModel(registry, modelId) {
  return registry.chatById.get(modelId) || registry.chatByUpstream.get(modelId);
}

export function resolveImageModel(registry, modelId) {
  return registry.imageById.get(modelId) || registry.imageByUpstream.get(modelId);
}

export function isImageModel(registry, modelId) {
  return registry.imageById.has(modelId) || registry.imageByUpstream.has(modelId);
}

export function isChatModel(registry, modelId) {
  return registry.chatById.has(modelId) || registry.chatByUpstream.has(modelId);
}
