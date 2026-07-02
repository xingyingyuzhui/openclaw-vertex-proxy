import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./src/config.mjs";
import { loadDotEnv } from "./src/env.mjs";
import { createProxyServer } from "./src/server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
loadDotEnv(__dirname);

const config = loadConfig(resolve(__dirname, "config.json"));
const server = createProxyServer(config);

server.listen(config.listen.port, config.listen.host, () => {
  console.log(`gcloud-openai-proxy listening on http://${config.listen.host}:${config.listen.port}`);
});

function gracefulShutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(() => {
    console.log("All connections drained, exiting.");
    process.exit(0);
  });
  setTimeout(() => {
    console.error("Forced exit after timeout");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
