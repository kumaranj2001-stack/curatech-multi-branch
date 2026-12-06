import {
  WHATSAPP_SUPPORT_NUMBER,
  WHATSAPP_SUPPORT_DIGITS,
  SUPPORT_KNOWLEDGE_BASE,
  queryKnowledgeBase,
  getDesktopReleases,
  resolveDirectInstaller,
} from "../../server/supportHandler.mjs";

export default async function handler(req, res) {
  const action = Array.isArray(req.query?.action) ? req.query.action[0] : req.query?.action || "";
  const origin =
    (typeof req.query?.origin === "string" && req.query.origin) ||
    `https://${req.headers["x-forwarded-host"] || req.headers.host || "curatech-multi-branch.vercel.app"}`;

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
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
      const payload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const result = queryKnowledgeBase(String(payload.message || ""));
      return res.status(200).json({
        success: true,
        whatsappNumber: WHATSAPP_SUPPORT_NUMBER,
        whatsappUrl: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`,
        ...result,
      });
    } catch (err) {
      return res.status(400).json({ success: false, error: err?.message || "Invalid chat request" });
    }
  }

  if (action === "desktop-releases" && (req.method === "GET" || req.method === "HEAD")) {
    if (req.method === "HEAD") return res.status(200).end();
    const { _internalBlobs, ...publicReleases } = await getDesktopReleases(origin);
    return res.status(200).json({ success: true, ...publicReleases });
  }

  if (action === "download" && req.method === "GET") {
    const platform = typeof req.query?.platform === "string" ? req.query.platform : "";
    const resolved = await resolveDirectInstaller(platform, origin);
    if (!resolved.ready) {
      return res.status(404).json({ success: false, error: resolved.error, filename: resolved.filename });
    }
    if (resolved.downloadUrl && /^https?:\/\//i.test(resolved.downloadUrl)) {
      res.setHeader("Cache-Control", "no-store");
      return res.redirect(302, resolved.downloadUrl);
    }
    return res.status(404).json({ success: false, error: "Installer asset URL unavailable." });
  }

  return res.status(404).json({ success: false, error: `Unknown support route: ${action}` });
}
