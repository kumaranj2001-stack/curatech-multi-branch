import { computeGstFilingSummary } from "../../server/supportHandler.mjs";
import { db, COLLECTIONS } from "../../server/firebase.mjs";
import { collection, getDocs } from "firebase/firestore";
import {
  applySecurityHeaders,
  enforceRateLimit,
  formatSafeError,
  getCallerAuth,
  getOrCreateTraceId,
  resolveAuthorizedBranch,
  sanitizeInput,
} from "../../server/securityMiddleware.mjs";

export default async function handler(req, res) {
  const traceId = getOrCreateTraceId(req);
  applySecurityHeaders(res, req, traceId);
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (!enforceRateLimit(req, res, "read")) {
    return;
  }

  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method Not Allowed", traceId });
  }

  const auth = getCallerAuth(req);
  if (!auth || !["developer", "superadmin", "admin"].includes(auth.role)) {
    return res.status(auth ? 403 : 401).json({
      success: false,
      error: auth ? "Access Denied: Insufficient permissions." : "Authentication required.",
      traceId,
    });
  }

  try {
    const rawPayload = req.method === "POST"
      ? (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {})
      : {};
    const payload = sanitizeInput(rawPayload);
    const branchId = resolveAuthorizedBranch(auth, payload.branchId || req.query?.branchId || "");

    let invoices = Array.isArray(payload.invoices) ? payload.invoices : null;
    let grns = Array.isArray(payload.grns) ? payload.grns : null;

    if (!invoices || !grns) {
      const [invSnap, grnSnap] = await Promise.all([
        getDocs(collection(db, COLLECTIONS.invoices)),
        getDocs(collection(db, COLLECTIONS.grns)),
      ]);
      if (!invoices) invoices = invSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!grns) grns = grnSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }

    const summary = computeGstFilingSummary({
      invoices,
      grns,
      from: payload.from || req.query?.from || "",
      to: payload.to || req.query?.to || "",
      branchId,
    });
    return res.status(200).json({ success: true, ...summary });
  } catch (err) {
    const status = Number(err?.statusCode) || 400;
    return res.status(status).json(formatSafeError(err, traceId, status));
  }
}
