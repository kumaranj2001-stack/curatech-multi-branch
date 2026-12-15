import { proxyOpenRouterChat } from "../../server/aiProxyHandler.mjs";
import { getSafeIntegrationStatus } from "../../server/config.mjs";
import {
  applySecurityHeaders,
  enforceRateLimit,
  formatSafeError,
  getCallerAuth,
  getOrCreateTraceId,
  sanitizeInput,
} from "../../server/securityMiddleware.mjs";

export default async function handler(req, res) {
  const traceId = getOrCreateTraceId(req);
  applySecurityHeaders(res, req, traceId);
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (!enforceRateLimit(req, res, "write")) {
    return;
  }

  const auth = getCallerAuth(req);
  if (!auth) {
    return res.status(401).json({ success: false, error: "Authentication required.", traceId });
  }

  const action = String(req.query?.action || "").toLowerCase();

  if (req.method === "GET" && action === "status") {
    return res.status(200).json({
      success: true,
      integrations: getSafeIntegrationStatus(),
    });
  }

  if (req.method === "POST" && action === "chat") {
    try {
      const rawPayload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const payload = sanitizeInput(rawPayload);
      const result = await proxyOpenRouterChat(payload);
      return res.status(200).json({ success: true, ...result });
    } catch (err) {
      const status = Number(err?.statusCode) || 500;
      return res.status(status).json(formatSafeError(err, traceId, status));
    }
  }

  return res.status(404).json({ success: false, error: `Unknown parser action "${action}".`, traceId });
}
