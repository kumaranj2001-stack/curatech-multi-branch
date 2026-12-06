import { parseInvoiceDocument } from "../server/intelligentParser.mjs";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method Not Allowed" });
  }

  try {
    const payload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const {
      fileData,
      fileName = "invoice.pdf",
      mimeType = "application/pdf",
      existingMedicines = [],
      existingSuppliers = [],
    } = payload;

    if (!fileData || typeof fileData !== "string") {
      return res.status(400).json({ success: false, error: "Missing fileData (base64 string expected)" });
    }

    const cleanBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
    const fileBuffer = Buffer.from(cleanBase64, "base64");

    const result = await parseInvoiceDocument({
      fileBuffer,
      fileName,
      mimeType,
      existingMedicines,
      existingSuppliers,
    });

    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: "Failed to parse invoice document on server.",
    });
  }
}
