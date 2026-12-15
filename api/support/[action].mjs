import {
  WHATSAPP_SUPPORT_NUMBER,
  WHATSAPP_SUPPORT_DIGITS,
  SUPPORT_KNOWLEDGE_BASE,
  queryKnowledgeBase,
  getDesktopReleases,
  resolveDirectInstaller,
  buildDesktopLauncherFile,
  sanitizeTrustedOrigin,
} from "../../server/supportHandler.mjs";
import {
  applySecurityHeaders,
  enforceRateLimit,
  formatSafeError,
  getOrCreateTraceId,
  sanitizeInput,
} from "../../server/securityMiddleware.mjs";

export default async function handler(req, res) {
  const traceId = getOrCreateTraceId(req);
  applySecurityHeaders(res, req, traceId);

  const action = Array.isArray(req.query?.action) ? req.query.action[0] : req.query?.action || "";
  const trustedOrigin = sanitizeTrustedOrigin(typeof req.query?.origin === "string" ? req.query.origin : "");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (!enforceRateLimit(req, res, "read")) {
    return;
  }

  if (action === "kb" && (req.method === "GET" || req.method === "HEAD")) {
    if (req.method === "HEAD") return res.status(200).end();
    return res.status(200).json({
      success: true,
      whatsapp: {
        number: WHATSAPP_SUPPORT_NUMBER,
        digits: WHATSAPP_SUPPORT_DIGITS,
        url: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`,
      },
      articles: SUPPORT_KNOWLEDGE_BASE,
    });
  }

  if (action === "chat" && req.method === "POST") {
    try {
      const rawPayload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const payload = sanitizeInput(rawPayload);
      const result = queryKnowledgeBase(String(payload.message || ""));
      return res.status(200).json({
        success: true,
        whatsappNumber: WHATSAPP_SUPPORT_NUMBER,
        whatsappUrl: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`,
        ...result,
      });
    } catch (err) {
      return res.status(400).json(formatSafeError(err, traceId, 400));
    }
  }

  if (action === "desktop-releases" && (req.method === "GET" || req.method === "HEAD")) {
    if (req.method === "HEAD") return res.status(200).end();
    const { _internalBlobs, ...publicReleases } = await getDesktopReleases(trustedOrigin);
    return res.status(200).json({ success: true, ...publicReleases });
  }

  if (action === "download" && req.method === "GET") {
    const platform = typeof req.query?.platform === "string" ? req.query.platform : "";
    const resolved = await resolveDirectInstaller(platform, trustedOrigin);
    if (!resolved.ready) {
      return res.status(404).json({ success: false, error: resolved.error, filename: resolved.filename, traceId });
    }
    if (resolved.downloadUrl && /^https:\/\//i.test(resolved.downloadUrl)) {
      res.setHeader("Cache-Control", "no-store");
      return res.redirect(302, resolved.downloadUrl);
    }
    return res.status(404).json({ success: false, error: "Installer asset URL unavailable.", traceId });
  }

  if (action === "desktop-launcher" && req.method === "GET") {
    const platform = typeof req.query?.platform === "string" ? req.query.platform : "windows";
    const file = buildDesktopLauncherFile(platform, trustedOrigin);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(file.content);
  }

  return res.status(404).json({ success: false, error: `Unknown support route: ${action}`, traceId });
}
