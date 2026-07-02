const DEFAULT_MAX_ENTRIES = 1000;
const SKIP_THOUGHT_SIGNATURE_VALIDATOR = "skip_thought_signature_validator";

export class ThoughtSignatureCache {
  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = maxEntries;
    this.signatures = new Map();
  }

  set(toolCallId, signature) {
    if (!toolCallId || !signature) return;
    this.signatures.set(toolCallId, signature);
    if (this.signatures.size > this.maxEntries) {
      const oldest = this.signatures.keys().next().value;
      this.signatures.delete(oldest);
    }
  }

  get(toolCallId) {
    return this.signatures.get(toolCallId);
  }
}

export function captureThoughtSignaturesFromObject(value, cache) {
  const choices = Array.isArray(value?.choices) ? value.choices : [];
  for (const choice of choices) {
    const toolCalls = choice?.delta?.tool_calls || choice?.message?.tool_calls || [];
    for (const toolCall of toolCalls) {
      const signature = toolCall?.extra_content?.google?.thought_signature;
      cache.set(toolCall?.id, signature);
    }
  }
}

export function createThoughtSignatureSseObserver(cache) {
  let pending = "";
  return {
    observe(chunk) {
      pending += chunk.toString("utf8");
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          captureThoughtSignaturesFromObject(JSON.parse(data), cache);
        } catch {
          // Ignore partial or non-JSON SSE data; the upstream response still passes through unchanged.
        }
      }
    },
    flush() {
      if (!pending.startsWith("data:")) return;
      const data = pending.slice(5).trim();
      if (!data || data === "[DONE]") return;
      try {
        captureThoughtSignaturesFromObject(JSON.parse(data), cache);
      } catch {
        // Ignore malformed tail data.
      }
    }
  };
}

export function applyThoughtSignatures(payload, cache) {
  if (!Array.isArray(payload?.messages)) return payload;
  return {
    ...payload,
    messages: payload.messages.map((message) => {
      if (!Array.isArray(message?.tool_calls)) return message;
      let changed = false;
      const toolCalls = message.tool_calls.map((toolCall) => {
        if (toolCall?.extra_content?.google?.thought_signature) return toolCall;
        const signature = cache.get(toolCall?.id);
        if (!signature) {
          changed = true;
          return {
            ...toolCall,
            extra_content: {
              ...toolCall.extra_content,
              google: {
                ...toolCall.extra_content?.google,
                thought_signature: SKIP_THOUGHT_SIGNATURE_VALIDATOR
              }
            }
          };
        }
        changed = true;
        return {
          ...toolCall,
          extra_content: {
            ...toolCall.extra_content,
            google: {
              ...toolCall.extra_content?.google,
              thought_signature: signature
            }
          }
        };
      });
      return changed ? { ...message, tool_calls: toolCalls } : message;
    })
  };
}
