import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export function loadConfig(configPath = resolve(process.cwd(), "config.json")) {
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const apiKey = process.env.GOOGLE_PROXY_KEY;
  const bearerToken = process.env.PROXY_BEARER_TOKEN || "";

  if (!apiKey) {
    throw new Error("GOOGLE_PROXY_KEY is not set.");
  }

  const host = config.listen?.host || "127.0.0.1";
  if (!LOOPBACK_HOSTS.has(host) && !bearerToken) {
    throw new Error("PROXY_BEARER_TOKEN is required when listening on a non-loopback host.");
  }

  return {
    ...config,
    listen: {
      host,
      port: Number(config.listen?.port || process.env.GOOGLE_PROXY_PORT || 18792)
    },
    limits: {
      maxBodyBytes: config.limits?.maxBodyBytes || 52_428_800,
      upstreamTimeoutMs: config.limits?.upstreamTimeoutMs || 120_000,
    },
    secrets: {
      googleProxyKey: apiKey,
      bearerToken
    }
  };
}

export function summarizeConfig(config) {
  return {
    listen: config.listen,
    vertex: {
      host: config.vertex.host,
      project: config.vertex.project,
      location: config.vertex.location
    },
    models: {
      chat: (config.models?.chat || []).map((model) => model.id),
      image: (config.models?.image || []).map((model) => model.id)
    }
  };
}
