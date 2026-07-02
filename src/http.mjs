export function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
    ...headers
  });
  res.end(payload);
}

export function sendError(res, status, message, code = "proxy_error", extra = {}) {
  sendJson(res, status, {
    error: {
      message,
      type: code,
      code,
      ...extra
    }
  });
}

export function isLocalAddress(address) {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

import { timingSafeEqual } from "node:crypto";

export function isAuthorized(req, config) {
  if (isLocalAddress(req.socket?.remoteAddress)) return true;
  const token = config.secrets.bearerToken;
  if (!token) return false;
  const authHeader = req.headers.authorization || "";
  const expected = `Bearer ${token}`;
  if (authHeader.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));
}

export function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Request body too large."), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString()));
    req.on("error", reject);
  });
}

export function parseJsonBody(body) {
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    const err = new Error("Request body must be valid JSON.");
    err.statusCode = 400;
    throw err;
  }
}

export function logRequest(req, status, startedAt) {
  const elapsed = Date.now() - startedAt;
  console.log(`${new Date().toISOString()} ${req.method} ${req.url} ${status} ${elapsed}ms`);
}
