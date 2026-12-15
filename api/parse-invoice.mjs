import { parseInvoiceDocument } from "../server/intelligentParser.mjs";
import {
  applySecurityHeaders,
  enforceRateLimit,
  formatSafeError,
  getCallerAuth,
  getOrCreateTraceId,
  sanitizeInput,
} from "../server/securityMiddleware.mjs";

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

  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method Not Allowed", traceId });
  }

  const auth = getCallerAuth(req);
  if (!auth) {
    return res.status(401).json({ success: false, error: "Authentication required.", traceId });
  }

  try {
    const rawPayload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const payload = sanitizeInput(rawPayload);
    const {
      fileData,
      fileName = "invoice.pdf",
      mimeType = "application/pdf",
      existingMedicines = [],
      existingSuppliers = [],
    } = payload;

    if (!fileData || typeof fileData !== "string") {
      return res.status(400).json({ success: false, error: "Missing fileData (base64 string expected)", traceId });
    }

    const cleanBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(cleanBase64) || cleanBase64.length > 28 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: "Invalid or oversized base64 document payload.", traceId });
    }

    const fileBuffer = Buffer.from(cleanBase64, "base64");
    if (fileBuffer.length === 0 || fileBuffer.length > 20 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: "Document size must be between 1 byte and 20MB.", traceId });
    }

    const result = await parseInvoiceDocument({
      fileBuffer,
      fileName,
      mimeType,
      existingMedicines,
      existingSuppliers,
    });

    return res.status(200).json(result);
  } catch (err) {
    const status = Number(err?.statusCode) || 500;
    return res.status(status).json(formatSafeError(err, traceId, status));
  }
}
