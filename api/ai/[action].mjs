import { proxyOpenRouterChat } from "../../server/aiProxyHandler.mjs";
import { getSafeIntegrationStatus } from "../../server/config.mjs";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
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
      const payload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const host = req.headers?.host || "";
      const referer = host ? `https://${host}` : "";
      const result = await proxyOpenRouterChat(payload, referer);
      return res.status(200).json({ success: true, ...result });
    } catch (err) {
      const status = err?.statusCode || 500;
      return res.status(status).json({
        success: false,
        error: status >= 500 ? "Document parser request failed. Please verify backend configuration." : err?.message || "Invalid parser request",
      });
    }
  }

  return res.status(404).json({ success: false, error: `Unknown parser action "${action}".` });
}
