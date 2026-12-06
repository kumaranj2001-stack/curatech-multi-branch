import { computeGstFilingSummary } from "../../server/supportHandler.mjs";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  try {
    const payload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const summary = computeGstFilingSummary({
      invoices: Array.isArray(payload.invoices) ? payload.invoices : [],
      grns: Array.isArray(payload.grns) ? payload.grns : [],
      from: payload.from || req.query?.from || "",
      to: payload.to || req.query?.to || "",
      branchId: payload.branchId || req.query?.branchId || "",
    });
    return res.status(200).json({ success: true, ...summary });
  } catch (err) {
    return res.status(400).json({ success: false, error: err?.message || "GST calculation failed" });
  }
}
