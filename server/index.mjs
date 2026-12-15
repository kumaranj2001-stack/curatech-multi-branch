import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseInvoiceDocument } from "./intelligentParser.mjs";
import { calculateBillingTotals } from "./billingCalculator.mjs";
import { filterMedicines } from "./inventoryFilter.mjs";
import {
  validateMedicinePayload,
  createMedicine,
  createMedicineBatch,
  updateMedicine,
  deleteMedicine,
  updateMedicineMinStock,
  isAuthorizedForMinStock,
  searchMedicines,
  getInMemoryMedicines,
  clearInMemoryMedicines,
} from "./medicineHandler.mjs";
import { listApprovedGrns, updateApprovedGrn, deleteApprovedGrn, isDeveloperRole } from "./approvedGrnHandler.mjs";
import { listDoctors, createDoctor, updateDoctor, deleteDoctor } from "./doctorHandler.mjs";
import { listUsers, createUser, updateUser, deleteUser, sanitizeUserOutput } from "./userHandler.mjs";
import { createBranch, updateBranch, deleteBranch, isBranchCreatorRole } from "./branchHandler.mjs";
import {
  WHATSAPP_SUPPORT_NUMBER,
  WHATSAPP_SUPPORT_DIGITS,
  SUPPORT_KNOWLEDGE_BASE,
  queryKnowledgeBase,
  getDesktopReleases,
  resolveDirectInstaller,
  buildDesktopLauncherFile,
  computeGstFilingSummary,
  sanitizeTrustedOrigin,
} from "./supportHandler.mjs";
import { db, COLLECTIONS } from "./firebase.mjs";
import { collection, doc, getDoc, getDocs, setDoc, deleteDoc, writeBatch } from "firebase/firestore";
import {
  getOrCreateTraceId,
  enforceRateLimit,
  idempotencyManager,
  readJsonBody,
  sendCompressedJson,
  hashPassword,
  verifyPassword,
  isValidDocumentId,
  createSessionToken,
  getCallerAuth,
  extractSessionToken,
  revokeSessionToken,
  resolveAuthorizedBranch,
  formatSafeError,
  applySecurityHeaders,
} from "./securityMiddleware.mjs";
import { config, getSafeIntegrationStatus } from "./config.mjs";
import { proxyOpenRouterChat } from "./aiProxyHandler.mjs";

const PORT = process.env.PORT || config.port || 3001;
const MAX_MFA_CHALLENGES = 5000;
const MAX_MFA_ATTEMPTS = 5;

let currentStaffPlan = 5;
let customStaffPlanLimits = { superadmin: 1, admin: 2, staff: 5 };

// In-memory MFA challenge cache (challengeId -> { userId, code, expiresAt, attempts })
const mfaChallenges = new Map();

function pruneAndStoreMfaChallenge(challengeId, entry) {
  const now = Date.now();
  for (const [k, v] of mfaChallenges.entries()) {
    if (now > v.expiresAt) mfaChallenges.delete(k);
  }
  if (!mfaChallenges.has(challengeId) && mfaChallenges.size >= MAX_MFA_CHALLENGES) {
    const oldestKey = mfaChallenges.keys().next().value;
    if (oldestKey !== undefined) mfaChallenges.delete(oldestKey);
  }
  mfaChallenges.set(challengeId, entry);
}

function timingSafeCodeEquals(expected, supplied) {
  const a = Buffer.from(String(expected || ""), "utf8");
  const b = Buffer.from(String(supplied || "").trim(), "utf8");
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function withTimeout(promise, ms, message = "Operation timed out") {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function sendJson(res, statusCode, data, req = null, pathname = "") {
  const effectiveReq = req || res.req || null;
  const traceId = String(res.getHeader("X-Request-Id") || (effectiveReq ? getOrCreateTraceId(effectiveReq) : crypto.randomUUID()));
  applySecurityHeaders(res, effectiveReq, traceId);

  // Scope idempotency cache strictly to authenticated non-auth mutating calls
  if (
    effectiveReq &&
    statusCode >= 200 &&
    statusCode < 400 &&
    (effectiveReq.method === "POST" || effectiveReq.method === "PUT") &&
    !String(pathname).startsWith("/api/auth")
  ) {
    const idempKey = effectiveReq.headers["idempotency-key"] || effectiveReq.headers["x-idempotency-key"];
    if (idempKey && typeof idempKey === "string") {
      const auth = getCallerAuth(effectiveReq);
      if (auth?.uid) {
        idempotencyManager.set(idempKey, statusCode, data, {
          uid: auth.uid,
          method: effectiveReq.method,
          pathname,
        });
      }
    }
  }

  if (effectiveReq) {
    return sendCompressedJson(effectiveReq, res, statusCode, data, {
      "X-Request-Id": traceId,
    });
  }

  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function sendError(res, statusCode, err, req = null) {
  const effectiveReq = req || res.req || null;
  const traceId = String(res.getHeader("X-Request-Id") || (effectiveReq ? getOrCreateTraceId(effectiveReq) : crypto.randomUUID()));
  if (statusCode >= 500) {
    console.error(`[Internal Error trace:${traceId.slice(0, 8)}]`, err);
  }
  const safePayload = formatSafeError(err, traceId, statusCode);
  return sendJson(res, statusCode, safePayload, effectiveReq);
}

function requireRole(req, res, allowedRoles = null) {
  const auth = getCallerAuth(req);
  if (!auth) {
    sendJson(res, 401, { success: false, error: "Authentication required." }, req);
    return null;
  }
  if (Array.isArray(allowedRoles) && !allowedRoles.includes(auth.role)) {
    sendJson(res, 403, { success: false, error: "Access Denied: Insufficient permissions." }, req);
    return null;
  }
  return auth;
}

function cleanFirestoreDoc(obj) {
  const docData = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) docData[k] = v;
  }
  return docData;
}

async function fetchCollectionDocs(collectionName, timeoutMs = 4000) {
  const snap = await withTimeout(getDocs(collection(db, collectionName)), timeoutMs, `Firestore read timeout (${collectionName})`);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function commitFirestoreBatches(collectionName, items) {
  const CHUNK = 450;
  for (let i = 0; i < items.length; i += CHUNK) {
    const batch = writeBatch(db);
    const slice = items.slice(i, i + CHUNK);
    for (const item of slice) {
      batch.set(doc(db, collectionName, item.id), cleanFirestoreDoc(item));
    }
    await withTimeout(batch.commit(), 5000, `Firestore batch commit timeout (${collectionName})`);
  }
}

function sanitizePrescriptionUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  if (/^data:image\/(png|jpe?g|webp);base64,/i.test(s)) return s;
  if (/^data:application\/pdf;base64,/i.test(s)) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {}
  return "";
}

const server = http.createServer(async (req, res) => {
  res.req = req;
  const traceId = getOrCreateTraceId(req);

  try {
    applySecurityHeaders(res, req, traceId);

    const startTime = Date.now();
    let url;
    try {
      url = new URL(req.url || "/", "http://localhost");
    } catch {
      return sendJson(res, 400, { success: false, error: "Malformed request URL." }, req);
    }

    // Structured request logging with sanitized trace ID
    res.on("finish", () => {
      const duration = Date.now() - startTime;
      if (url.pathname !== "/api/health" || duration > 100) {
        console.log(`[${new Date().toISOString()}] [trace:${traceId.slice(0, 8)}] [HTTP ${res.statusCode}] ${req.method} ${url.pathname} (${duration}ms)`);
      }
    });

    // Preflight
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // Differential Rate Limiting across endpoint boundaries
    let rateCategory = "read";
    if (url.pathname.startsWith("/api/auth")) {
      rateCategory = "auth";
    } else if (url.pathname === "/api/system/purge" || url.pathname === "/api/data/purge" || url.pathname === "/api/audit/clear") {
      rateCategory = "system";
    } else if (req.method === "POST" || req.method === "PUT" || req.method === "DELETE" || req.method === "PATCH") {
      rateCategory = "write";
    }

    if (url.pathname !== "/api/health" && url.pathname !== "/") {
      if (!enforceRateLimit(req, res, rateCategory)) {
        return;
      }
    }

    // Scoped Idempotency execution for authenticated mutating requests
    const idempotencyKey = req.headers["idempotency-key"] || req.headers["x-idempotency-key"];
    if (
      idempotencyKey &&
      typeof idempotencyKey === "string" &&
      (req.method === "POST" || req.method === "PUT") &&
      !url.pathname.startsWith("/api/auth")
    ) {
      const auth = getCallerAuth(req);
      if (auth?.uid) {
        const cached = idempotencyManager.get(idempotencyKey, {
          uid: auth.uid,
          method: req.method,
          pathname: url.pathname,
        });
        if (cached) {
          res.setHeader("X-Cache-Lookup", "HIT-IDEMPOTENT");
          return sendJson(res, cached.statusCode, cached.data, req, url.pathname);
        }
      }
    }

    // Minimal public health check (does not expose Firebase project config or secrets)
    if (req.method === "GET" && (url.pathname === "/api/health" || url.pathname === "/")) {
      return sendJson(
        res,
        200,
        {
          status: "ok",
          service: "CuraTech Pharmacy Backend",
          version: "1.0.0",
          traceId,
          timestamp: new Date().toISOString(),
        },
        req,
        url.pathname
      );
    }

    // Authenticated uptime metrics endpoint
    if (req.method === "GET" && url.pathname === "/api/metrics") {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      return sendJson(
        res,
        200,
        {
          success: true,
          timestamp: new Date().toISOString(),
          traceId,
          uptimeSeconds: Math.round(process.uptime()),
          integrations: getSafeIntegrationStatus(),
        },
        req,
        url.pathname
      );
    }

    // Authenticated Firebase connection status (metadata summary only)
    if (req.method === "GET" && url.pathname === "/api/firebase/status") {
      const auth = requireRole(req, res, ["developer", "superadmin"]);
      if (!auth) return;
      try {
        const metaSnap = await withTimeout(getDoc(doc(db, COLLECTIONS.meta, "app")), 4000, "Firestore meta timeout");
        return sendJson(
          res,
          200,
          {
            success: true,
            connected: true,
            metaExists: metaSnap.exists(),
          },
          req,
          url.pathname
        );
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    // Parse invoice endpoint (Authenticated)
    if (req.method === "POST" && url.pathname === "/api/parse-invoice") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 28 * 1024 * 1024, { required: true });
        const {
          fileData,
          fileName = "invoice.pdf",
          mimeType = "application/pdf",
          existingMedicines = [],
          existingSuppliers = [],
        } = payload;

        if (!fileData || typeof fileData !== "string") {
          return sendJson(res, 400, { success: false, error: "Missing fileData (base64 string expected)" }, req);
        }

        const cleanBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
        if (!/^[A-Za-z0-9+/=\r\n]+$/.test(cleanBase64)) {
          return sendJson(res, 400, { success: false, error: "Invalid base64 payload." }, req);
        }
        const fileBuffer = Buffer.from(cleanBase64, "base64");
        if (fileBuffer.length === 0 || fileBuffer.length > 20 * 1024 * 1024) {
          return sendJson(res, 400, { success: false, error: "Document size must be between 1 byte and 20MB." }, req);
        }

        const result = await parseInvoiceDocument({
          fileBuffer,
          fileName,
          mimeType,
          existingMedicines,
          existingSuppliers,
        });

        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // Secure AI Chat & Completion Proxy Endpoint (Authenticated)
    if (req.method === "POST" && url.pathname === "/api/ai/chat") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 2 * 1024 * 1024, { required: true });
        const result = await proxyOpenRouterChat(payload);
        return sendJson(res, 200, { success: true, ...result }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // Staff plan API endpoints
    if (req.method === "GET" && url.pathname === "/api/staff-plan") {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      return sendJson(
        res,
        200,
        {
          success: true,
          staffPlan: currentStaffPlan,
          customStaffPlanLimits,
          options: [{ tier: 5, label: "Fully Customizable", limits: customStaffPlanLimits }],
        },
        req,
        url.pathname
      );
    }

    if (req.method === "POST" && url.pathname === "/api/staff-plan") {
      const auth = requireRole(req, res, ["developer", "superadmin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 256 * 1024, { required: true });
        const { staffPlan, customLimits } = payload;

        if (staffPlan !== undefined) {
          currentStaffPlan = 5;
        }

        if (customLimits && typeof customLimits === "object") {
          customStaffPlanLimits = {
            superadmin: customLimits.superadmin === "unlimited" ? "unlimited" : Math.max(0, Number(customLimits.superadmin) || 0),
            admin: customLimits.admin === "unlimited" ? "unlimited" : Math.max(0, Number(customLimits.admin) || 0),
            staff: customLimits.staff === "unlimited" ? "unlimited" : Math.max(0, Number(customLimits.staff) || 0),
          };
          try {
            await withTimeout(
              setDoc(doc(db, COLLECTIONS.meta, "app"), { staffPlan: 5, customStaffPlanLimits }, { merge: true }),
              3000,
              "Firestore staff plan timeout"
            );
          } catch (dbErr) {
            console.warn("[Staff plan Firestore warning]", dbErr.message);
          }
        }

        return sendJson(
          res,
          200,
          {
            success: true,
            message: "Staff plan updated successfully",
            staffPlan: currentStaffPlan,
            customStaffPlanLimits,
          },
          req,
          url.pathname
        );
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Billing calculation endpoint
    if (req.method === "POST" && (url.pathname === "/api/billing/calculate" || url.pathname === "/api/invoices/calculate")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 1024 * 1024, { required: true });
        const { items = [], discountType = "percent", discountValue = 0 } = payload;
        const result = calculateBillingTotals(items, discountType, discountValue);
        return sendJson(res, 200, { success: true, ...result }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Inventory filter endpoints (Authenticated & branch-scoped)
    if (req.method === "GET" && (url.pathname === "/api/inventory/narcotic" || (url.pathname === "/api/inventory" && url.searchParams.get("filter") === "narcotic"))) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const scopedBranch = resolveAuthorizedBranch(auth, url.searchParams.get("branchId") || "");
        let docs = [];
        try {
          docs = await fetchCollectionDocs(COLLECTIONS.medicines, 2000);
        } catch {
          docs = getInMemoryMedicines();
        }
        const scoped = scopedBranch ? docs.filter((m) => m && m.branchId === scopedBranch) : docs;
        const filtered = filterMedicines(scoped, "narcotic");
        return sendJson(
          res,
          200,
          {
            success: true,
            filter: "narcotic",
            label: "Narcotic Drugs",
            description: "Medicines categorized as narcotic or controlled substances",
            count: filtered.length,
            medicines: filtered,
          },
          req,
          url.pathname
        );
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/inventory/narcotic" || url.pathname === "/api/inventory/filter")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 5 * 1024 * 1024, { required: true });
        const { filter = "narcotic" } = payload;
        const scopedBranch = resolveAuthorizedBranch(auth, payload.branchId || "");
        let meds = [];
        try {
          meds = await fetchCollectionDocs(COLLECTIONS.medicines, 2000);
        } catch {
          meds = Array.isArray(payload.medicines) ? payload.medicines : getInMemoryMedicines();
        }
        const scoped = scopedBranch ? meds.filter((m) => m && m.branchId === scopedBranch) : meds;
        const filtered = filterMedicines(scoped, filter);
        return sendJson(res, 200, { success: true, filter, count: filtered.length, medicines: filtered }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Inventory Medicine Validation Endpoint
    if (req.method === "POST" && (url.pathname === "/api/inventory/medicine/validate" || url.pathname === "/api/medicines/validate")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        const medicineData = payload.medicine || payload;
        const validation = validateMedicinePayload(medicineData, {
          requirePurchaseDetails: payload.requirePurchaseDetails ?? true,
        });
        if (!validation.isValid) {
          return sendJson(res, 400, { success: false, isValid: false, errors: validation.errors, error: validation.message }, req);
        }
        return sendJson(res, 200, { success: true, isValid: true, cleanData: validation.cleanData }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Inventory Medicine List & Search Endpoint
    if (req.method === "GET" && (url.pathname === "/api/inventory/medicines" || url.pathname === "/api/medicines" || url.pathname === "/api/inventory/search")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      const q = url.searchParams.get("q") || url.searchParams.get("search") || "";
      const branchId = resolveAuthorizedBranch(auth, url.searchParams.get("branchId") || "");
      try {
        let firestoreDocs = [];
        try {
          firestoreDocs = await fetchCollectionDocs(COLLECTIONS.medicines, 1500);
        } catch (dbErr) {
          console.warn("[Firestore medicine fetch warning]", dbErr.message);
        }
        const memDocs = getInMemoryMedicines();
        const combined = [...firestoreDocs];
        const existingIds = new Set(combined.map((m) => m.id));
        memDocs.forEach((m) => {
          if (!existingIds.has(m.id)) combined.push(m);
        });
        const result = searchMedicines(combined, { q, branchId });
        return sendJson(res, 200, { success: true, source: firestoreDocs.length ? "firestore" : "local", count: result.length, medicines: result }, req, url.pathname);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    }

    if (req.method === "POST" && url.pathname === "/api/inventory/search") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 2 * 1024 * 1024);
        const q = payload.q || payload.search || "";
        const branchId = resolveAuthorizedBranch(auth, payload.branchId || "");
        let medicines = [];
        try {
          medicines = await fetchCollectionDocs(COLLECTIONS.medicines, 1500);
        } catch {
          medicines = Array.isArray(payload.medicines) ? payload.medicines : [];
        }
        const memDocs = getInMemoryMedicines();
        const combined = [...medicines];
        const existingIds = new Set(combined.map((m) => m.id));
        memDocs.forEach((m) => {
          if (!existingIds.has(m.id)) combined.push(m);
        });
        const result = searchMedicines(combined, { q, branchId });
        return sendJson(res, 200, { success: true, count: result.length, medicines: result }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Inventory Medicine Creation Endpoint
    if (req.method === "POST" && (url.pathname === "/api/inventory/medicine" || url.pathname === "/api/medicines")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 1024 * 1024, { required: true });
        const { medicine, requirePurchaseDetails = true } = payload;
        const medicineData = { ...(medicine || payload) };
        medicineData.branchId = resolveAuthorizedBranch(auth, medicineData.branchId || "") || "br_main";
        if (medicineData.id !== undefined) {
          if (!isValidDocumentId(String(medicineData.id))) {
            return sendJson(res, 400, { success: false, error: "Invalid medicine identifier format." }, req);
          }
          const existingSnap = await withTimeout(getDoc(doc(db, COLLECTIONS.medicines, String(medicineData.id))), 2500, "Medicine lookup timeout");
          if (existingSnap.exists()) {
            return sendJson(res, 409, { success: false, error: "Medicine ID already exists." }, req);
          }
        }

        const existingMeds = await fetchCollectionDocs(COLLECTIONS.medicines, 2500).catch(() => getInMemoryMedicines());
        const result = createMedicine(medicineData, existingMeds, { requirePurchaseDetails });
        await withTimeout(
          setDoc(doc(db, COLLECTIONS.medicines, result.medicine.id), cleanFirestoreDoc(result.medicine)),
          3000,
          "Firestore save timeout"
        );
        return sendJson(res, 201, { success: true, medicine: result.medicine }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Inventory Medicine Batch Creation Endpoint
    if (req.method === "POST" && (url.pathname === "/api/inventory/medicines/batch" || url.pathname === "/api/inventory/medicine/batch")) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 10 * 1024 * 1024, { required: true });
        const rawItems = payload.items || payload.medicines || (Array.isArray(payload) ? payload : []);
        const items = (Array.isArray(rawItems) ? rawItems : []).map((it) => ({
          ...it,
          branchId: resolveAuthorizedBranch(auth, it?.branchId || "") || "br_main",
        }));
        const existingMeds = await fetchCollectionDocs(COLLECTIONS.medicines, 2500).catch(() => getInMemoryMedicines());
        const result = createMedicineBatch(items, existingMeds, {
          requirePurchaseDetails: payload.requirePurchaseDetails ?? true,
          supplier: payload.supplier || "",
        });
        await commitFirestoreBatches(COLLECTIONS.medicines, result.created);
        return sendJson(res, 201, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Inventory Medicine Min-Stock Patch Endpoint (must precede generic PUT /api/inventory/medicine/*)
    if (
      (req.method === "PATCH" || req.method === "POST" || req.method === "PUT") &&
      url.pathname.includes("/min-stock") &&
      (url.pathname.startsWith("/api/inventory/medicine/") || url.pathname.startsWith("/api/medicines/"))
    ) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        const pathParts = url.pathname.split("/").filter(Boolean);
        const id = String(payload.id || pathParts[pathParts.length - 2] || "").trim();
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid medicine identifier format." }, req);
        }

        const medicines = await fetchCollectionDocs(COLLECTIONS.medicines, 2500).catch(() => getInMemoryMedicines());
        const target = medicines.find((m) => m.id === id);
        if (target && auth.role === "admin" && target.branchId && target.branchId !== auth.branchId) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Cross-branch modification prohibited." }, req);
        }

        const result = updateMedicineMinStock(id, payload.minStock, auth.role, medicines);
        await withTimeout(
          setDoc(doc(db, COLLECTIONS.medicines, id), { minStock: result.medicine.minStock }, { merge: true }),
          2500,
          "Firestore minStock timeout"
        );
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Inventory Medicine Update Endpoint
    if (
      (req.method === "PUT" && (url.pathname.startsWith("/api/inventory/medicine/") || url.pathname.startsWith("/api/medicines/"))) ||
      (req.method === "POST" && (url.pathname === "/api/inventory/medicine/update" || url.pathname === "/api/medicines/update"))
    ) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 1024 * 1024, { required: true });
        const pathParts = url.pathname.split("/");
        const urlId = url.pathname.includes("/update") ? null : pathParts[pathParts.length - 1];
        const id = String(payload.id || urlId || "").trim();
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid medicine identifier format." }, req);
        }
        const medicines = await fetchCollectionDocs(COLLECTIONS.medicines, 2500).catch(() => getInMemoryMedicines());
        const target = medicines.find((m) => m.id === id);
        if (target && auth.role === "admin" && target.branchId && target.branchId !== auth.branchId) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Cross-branch modification prohibited." }, req);
        }
        const patch = { ...(payload.patch || payload) };
        if (auth.role === "admin") patch.branchId = auth.branchId;
        const result = updateMedicine(id, patch, medicines, auth.role);
        await withTimeout(
          setDoc(doc(db, COLLECTIONS.medicines, result.medicine.id), cleanFirestoreDoc(result.medicine), { merge: true }),
          2500,
          "Firestore update timeout"
        );
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Inventory Control Feature Settings
    if (req.method === "GET" && url.pathname === "/api/inventory/settings") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const metaSnap = await withTimeout(getDoc(doc(db, COLLECTIONS.meta, "app")), 2500, "Firestore meta timeout");
        const flags = metaSnap.exists() ? metaSnap.data()?.featureFlags || {} : {};
        return sendJson(res, 200, { success: true, flags: { minStockFeature: flags.minStockFeature !== false } }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    if (req.method === "POST" && url.pathname === "/api/inventory/settings") {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 64 * 1024, { required: true });
        if (!isAuthorizedForMinStock(auth.role)) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Only Developer and Admin roles can modify Minimum Stock settings." }, req);
        }
        const minStockFeature = Boolean(payload.minStockFeature);
        await withTimeout(setDoc(doc(db, COLLECTIONS.meta, "app"), { featureFlags: { minStockFeature } }, { merge: true }), 3000, "Firestore settings timeout");
        return sendJson(res, 200, { success: true, message: "Inventory control settings updated successfully", minStockFeature }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // Inventory Medicine Delete Endpoint
    if (
      (req.method === "DELETE" && (url.pathname.startsWith("/api/inventory/medicine/") || url.pathname.startsWith("/api/medicines/"))) ||
      (req.method === "POST" && (url.pathname === "/api/inventory/medicine/delete" || url.pathname === "/api/medicines/delete"))
    ) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 256 * 1024);
        const pathParts = url.pathname.split("/");
        const urlId = url.pathname.includes("/delete") ? null : pathParts[pathParts.length - 1];
        const id = String(payload.id || urlId || "").trim();
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid resource identifier format." }, req);
        }
        const medicines = await fetchCollectionDocs(COLLECTIONS.medicines, 2500).catch(() => getInMemoryMedicines());
        const target = medicines.find((m) => m.id === id);
        if (target && auth.role === "admin" && target.branchId && target.branchId !== auth.branchId) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Cross-branch deletion prohibited." }, req);
        }
        const result = deleteMedicine(id, medicines);
        await withTimeout(deleteDoc(doc(db, COLLECTIONS.medicines, id)), 2500, "Firestore delete timeout");
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // System Data Purge Endpoint (Developer ONLY)
    if (req.method === "POST" && (url.pathname === "/api/system/purge" || url.pathname === "/api/data/purge")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        await readJsonBody(req, 64 * 1024);
        const now = new Date().toISOString();
        clearInMemoryMedicines();
        await withTimeout(
          setDoc(
            doc(db, COLLECTIONS.meta, "app"),
            {
              auditClearedAt: now,
              invoicesClearedAt: now,
              medicinesClearedAt: now,
              grnsClearedAt: now,
              returnsClearedAt: now,
              counters: { invoice: 1000, grn: 500 },
              updatedAt: now,
            },
            { merge: true }
          ),
          4000,
          "Firestore purge meta timeout"
        );
        return sendJson(
          res,
          200,
          {
            success: true,
            message: "All old invoices, inventory tablets, audit logs, and report records purged successfully.",
            purgedAt: now,
          },
          req,
          url.pathname
        );
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // Approved GRN Management Endpoints (Developer role strictly)
    if (req.method === "GET" && url.pathname === "/api/grn/approved") {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      return sendJson(res, 200, { success: true, message: "Developer authorized for approved GRN management", role: auth.role }, req, url.pathname);
    }

    if (req.method === "POST" && (url.pathname === "/api/grn/approved/list" || url.pathname === "/api/grn/approved/filter")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 2 * 1024 * 1024);
        const { search = "", startDate, endDate } = payload;
        const grns = await fetchCollectionDocs(COLLECTIONS.grns, 4000);
        const filtered = listApprovedGrns(grns, { search, startDate, endDate }, auth.role);
        return sendJson(res, 200, { success: true, count: filtered.length, grns: filtered }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if ((req.method === "PUT" && url.pathname.startsWith("/api/grn/approved/")) || (req.method === "POST" && url.pathname === "/api/grn/approved/update")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 2 * 1024 * 1024, { required: true });
        const urlId =
          url.pathname.startsWith("/api/grn/approved/") && url.pathname !== "/api/grn/approved/update"
            ? url.pathname.replace("/api/grn/approved/", "")
            : null;
        const grnId = String(payload.grnId || urlId || "").trim();
        if (!isValidDocumentId(grnId)) {
          return sendJson(res, 400, { success: false, error: "Invalid GRN identifier format." }, req);
        }
        const [grns, medicines] = await Promise.all([
          fetchCollectionDocs(COLLECTIONS.grns, 4000),
          fetchCollectionDocs(COLLECTIONS.medicines, 4000),
        ]);
        const result = updateApprovedGrn(grnId, payload.patchData || payload, grns, medicines, auth.role, payload.adjustStock ?? true);
        await withTimeout(setDoc(doc(db, COLLECTIONS.grns, grnId), cleanFirestoreDoc(result.updatedGrn), { merge: true }), 4000, "Firestore GRN update timeout");
        if (payload.adjustStock !== false) {
          await commitFirestoreBatches(COLLECTIONS.medicines, result.medicines);
        }
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        const statusCode = err?.message?.includes("Access Denied") ? 403 : err?.statusCode || 400;
        return sendError(res, statusCode, err, req);
      }
    }

    if ((req.method === "DELETE" && url.pathname.startsWith("/api/grn/approved/")) || (req.method === "POST" && url.pathname === "/api/grn/approved/delete")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024);
        const urlId =
          url.pathname.startsWith("/api/grn/approved/") && url.pathname !== "/api/grn/approved/delete"
            ? url.pathname.replace("/api/grn/approved/", "")
            : null;
        const grnId = String(payload.grnId || urlId || "").trim();
        if (!isValidDocumentId(grnId)) {
          return sendJson(res, 400, { success: false, error: "Invalid GRN identifier format." }, req);
        }
        const [grns, medicines] = await Promise.all([
          fetchCollectionDocs(COLLECTIONS.grns, 4000),
          fetchCollectionDocs(COLLECTIONS.medicines, 4000),
        ]);
        const result = deleteApprovedGrn(grnId, grns, medicines, auth.role, payload.reverseStock ?? true);
        await withTimeout(deleteDoc(doc(db, COLLECTIONS.grns, grnId)), 3000, "Firestore GRN delete timeout");
        if (payload.reverseStock !== false) {
          await commitFirestoreBatches(COLLECTIONS.medicines, result.medicines);
        }
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        const statusCode = err?.message?.includes("Access Denied") ? 403 : err?.statusCode || 400;
        return sendError(res, statusCode, err, req);
      }
    }

    // Doctor Management Endpoints (Authenticated & branch-scoped)
    if (req.method === "GET" && url.pathname === "/api/doctors") {
      const auth = requireRole(req, res);
      if (!auth) return;
      const q = url.searchParams.get("q") || url.searchParams.get("search") || "";
      const scopedBranch = resolveAuthorizedBranch(auth, url.searchParams.get("branchId") || "");
      try {
        const firestoreDocs = await fetchCollectionDocs(COLLECTIONS.doctors, 3000);
        const scoped = scopedBranch ? firestoreDocs.filter((d) => !d.branchId || d.branchId === scopedBranch) : firestoreDocs;
        const result = listDoctors(scoped, { q });
        return sendJson(res, 200, { success: true, source: "firestore", count: result.length, query: q, doctors: result }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/doctors/list" || url.pathname === "/api/doctors/filter")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024);
        const scopedBranch = resolveAuthorizedBranch(auth, payload.branchId || "");
        const doctors = await fetchCollectionDocs(COLLECTIONS.doctors, 3000);
        const scoped = scopedBranch ? doctors.filter((d) => !d.branchId || d.branchId === scopedBranch) : doctors;
        const result = listDoctors(scoped, { q: payload.q || payload.search || "" });
        return sendJson(res, 200, { success: true, count: result.length, doctors: result }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if (req.method === "POST" && url.pathname === "/api/doctors") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        const metaSnap = await getDoc(doc(db, COLLECTIONS.meta, "app")).catch(() => null);
        const flags = metaSnap && metaSnap.exists() ? metaSnap.data()?.featureFlags || {} : {};
        if (!flags.doctorAddAdminAllowed && auth.role !== "developer") {
          return sendJson(res, 403, { success: false, error: "Access Denied: Adding doctors is restricted to Developer." }, req);
        }
        const docInput = { ...(payload.doctor || payload) };
        docInput.branchId = resolveAuthorizedBranch(auth, docInput.branchId || "") || "br_main";
        const doctors = await fetchCollectionDocs(COLLECTIONS.doctors, 3000);
        if (docInput.id && doctors.some((d) => d.id === docInput.id)) {
          return sendJson(res, 409, { success: false, error: "Doctor ID already exists." }, req);
        }
        const result = createDoctor(docInput, doctors);
        await withTimeout(setDoc(doc(db, COLLECTIONS.doctors, result.doctor.id), cleanFirestoreDoc(result.doctor)), 3000, "Firestore doctor save timeout");
        return sendJson(res, 201, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if ((req.method === "PUT" && url.pathname.startsWith("/api/doctors/")) || (req.method === "POST" && url.pathname === "/api/doctors/update")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        const urlId =
          url.pathname.startsWith("/api/doctors/") && url.pathname !== "/api/doctors/update"
            ? url.pathname.replace("/api/doctors/", "")
            : null;
        const id = String(payload.id || urlId || "").trim();
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid doctor identifier format." }, req);
        }
        const doctors = await fetchCollectionDocs(COLLECTIONS.doctors, 3000);
        const result = updateDoctor(id, payload.patch || payload, doctors);
        await withTimeout(setDoc(doc(db, COLLECTIONS.doctors, result.doctor.id), cleanFirestoreDoc(result.doctor), { merge: true }), 3000, "Firestore doctor update timeout");
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if ((req.method === "DELETE" && url.pathname.startsWith("/api/doctors/")) || (req.method === "POST" && url.pathname === "/api/doctors/delete")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 256 * 1024);
        const urlId =
          url.pathname.startsWith("/api/doctors/") && url.pathname !== "/api/doctors/delete"
            ? url.pathname.replace("/api/doctors/", "")
            : null;
        const id = String(payload.id || urlId || "").trim();
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid doctor identifier format." }, req);
        }
        const doctors = await fetchCollectionDocs(COLLECTIONS.doctors, 3000);
        const result = deleteDoctor(id, doctors);
        await withTimeout(deleteDoc(doc(db, COLLECTIONS.doctors, id)), 3000, "Firestore doctor delete timeout");
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // Multi-Factor Authentication: Challenge Generation Endpoint (Authenticated)
    if (req.method === "POST" && url.pathname === "/api/auth/mfa/challenge") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        await readJsonBody(req, 32 * 1024);
        const challengeId = crypto.randomUUID();
        const code = String(crypto.randomInt(100000, 1000000));
        pruneAndStoreMfaChallenge(challengeId, {
          userId: auth.uid,
          code,
          expiresAt: Date.now() + 5 * 60 * 1000,
          attempts: 0,
        });
        return sendJson(
          res,
          200,
          {
            success: true,
            challengeId,
            expiresInSeconds: 300,
            message: "MFA 6-digit challenge code generated successfully",
          },
          req,
          url.pathname
        );
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // Multi-Factor Authentication: Verification Endpoint (Bound to authenticated caller & attempt-limited)
    if (req.method === "POST" && url.pathname === "/api/auth/mfa/verify") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const { challengeId, code } = await readJsonBody(req, 32 * 1024, { required: true });
        if (!challengeId || !code) {
          return sendJson(res, 400, { success: false, error: "challengeId and code are required" }, req);
        }
        const entry = mfaChallenges.get(String(challengeId));
        if (!entry || Date.now() > entry.expiresAt || entry.userId !== auth.uid) {
          return sendJson(res, 400, { success: false, error: "MFA challenge expired or invalid" }, req);
        }
        if (!timingSafeCodeEquals(entry.code, code)) {
          entry.attempts = (entry.attempts || 0) + 1;
          if (entry.attempts >= MAX_MFA_ATTEMPTS) {
            mfaChallenges.delete(String(challengeId));
          }
          return sendJson(res, 401, { success: false, error: "Invalid verification code" }, req);
        }
        mfaChallenges.delete(String(challengeId));
        const mfaSessionToken = createSessionToken({
          id: auth.uid,
          username: auth.username,
          role: auth.role,
          branchId: auth.branchId,
        });
        return sendJson(
          res,
          200,
          {
            success: true,
            verified: true,
            mfaSessionToken,
            claims: {
              mfaVerified: true,
              verifiedAt: new Date().toISOString(),
            },
          },
          req,
          url.pathname
        );
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // User Authentication Verification Endpoint
    if (req.method === "POST" && (url.pathname === "/api/auth/verify" || url.pathname === "/api/auth/login")) {
      try {
        const { username = "", password = "", mfaCode, challengeId } = await readJsonBody(req, 64 * 1024, { required: true });
        const cleanUser = String(username).trim().toLowerCase();
        if (!cleanUser || !password || typeof password !== "string") {
          return sendJson(res, 400, { success: false, error: "Username and password required" }, req);
        }

        const users = await fetchCollectionDocs(COLLECTIONS.users, 4000);
        const matched = users.find((u) => String(u.username || "").trim().toLowerCase() === cleanUser);

        if (!matched || !matched.active || !verifyPassword(password, matched.password)) {
          return sendJson(res, 401, { success: false, error: "Invalid username or password" }, req);
        }

        // Automatic legacy plaintext upgrade to cryptographic scrypt hash
        if (matched.password && !String(matched.password).startsWith("scrypt$")) {
          const upgradedHash = hashPassword(password);
          setDoc(doc(db, COLLECTIONS.users, matched.id), { password: upgradedHash }, { merge: true }).catch(() => {});
        }

        // Check if MFA is required on user account
        if (matched.mfaEnabled) {
          if (!challengeId || !mfaCode) {
            const newChallengeId = crypto.randomUUID();
            const generatedCode = String(crypto.randomInt(100000, 1000000));
            pruneAndStoreMfaChallenge(newChallengeId, {
              userId: matched.id,
              code: generatedCode,
              expiresAt: Date.now() + 5 * 60 * 1000,
              attempts: 0,
            });
            return sendJson(
              res,
              200,
              {
                success: true,
                mfaRequired: true,
                challengeId: newChallengeId,
                message: "MFA challenge required. Please verify code.",
              },
              req,
              url.pathname
            );
          }

          const challenge = mfaChallenges.get(String(challengeId));
          if (!challenge || Date.now() > challenge.expiresAt || challenge.userId !== matched.id) {
            return sendJson(res, 401, { success: false, error: "Invalid or expired MFA code" }, req);
          }
          if (!timingSafeCodeEquals(challenge.code, mfaCode)) {
            challenge.attempts = (challenge.attempts || 0) + 1;
            if (challenge.attempts >= MAX_MFA_ATTEMPTS) {
              mfaChallenges.delete(String(challengeId));
            }
            return sendJson(res, 401, { success: false, error: "Invalid or expired MFA code" }, req);
          }
          mfaChallenges.delete(String(challengeId));
        }

        const safeUser = sanitizeUserOutput(matched);
        const sessionToken = createSessionToken(safeUser);
        return sendJson(
          res,
          200,
          {
            success: true,
            message: "Authentication successful",
            token: sessionToken,
            sessionToken,
            claims: {
              role: safeUser.role,
              branchId: safeUser.branchId || "br_main",
              mfaVerified: Boolean(matched.mfaEnabled),
              authTime: new Date().toISOString(),
            },
            user: safeUser,
          },
          req,
          url.pathname
        );
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // Session Logout / Revocation
    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      const token = extractSessionToken(req);
      if (token) revokeSessionToken(token);
      return sendJson(res, 200, { success: true, message: "Signed out" }, req, url.pathname);
    }

    // User Management Endpoints (Strictly Authenticated & Role-Enforced)
    if (req.method === "GET" && url.pathname === "/api/users") {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      const q = url.searchParams.get("q") || url.searchParams.get("search") || "";
      const branchId = resolveAuthorizedBranch(auth, url.searchParams.get("branchId") || "");
      const role = url.searchParams.get("role") || "";
      try {
        const firestoreDocs = await fetchCollectionDocs(COLLECTIONS.users, 4000);
        const result = listUsers(firestoreDocs, { q, branchId, role }, auth.role);
        const sanitized = result.map((u) => sanitizeUserOutput(u));
        return sendJson(res, 200, { success: true, source: "firestore", count: sanitized.length, users: sanitized }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/users" || url.pathname === "/api/users/create")) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        const existingUsers = await fetchCollectionDocs(COLLECTIONS.users, 4000);
        let planLimits = customStaffPlanLimits;
        try {
          const metaSnap = await withTimeout(getDoc(doc(db, COLLECTIONS.meta, "app")), 2500, "Meta read timeout");
          if (metaSnap.exists() && metaSnap.data()?.customStaffPlanLimits) {
            planLimits = metaSnap.data().customStaffPlanLimits;
          }
        } catch {}

        const userInput = { ...(payload.user || payload) };
        if (auth.role === "admin") {
          userInput.branchId = auth.branchId;
        }
        const result = createUser(userInput, existingUsers, auth.role, planLimits);
        await withTimeout(setDoc(doc(db, COLLECTIONS.users, result._persistUser.id), cleanFirestoreDoc(result._persistUser)), 3000, "Firestore user save timeout");
        const { _persistUser, ...publicResult } = result;
        return sendJson(res, 201, publicResult, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if ((req.method === "PUT" && url.pathname.startsWith("/api/users/")) || (req.method === "POST" && url.pathname === "/api/users/update")) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        const urlId =
          url.pathname.startsWith("/api/users/") && url.pathname !== "/api/users/update"
            ? url.pathname.replace("/api/users/", "")
            : null;
        const id = String(payload.id || urlId || "").trim();
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid user identifier format." }, req);
        }
        const existingUsers = await fetchCollectionDocs(COLLECTIONS.users, 4000);
        const target = existingUsers.find((u) => u && u.id === id);
        if (target && auth.role === "admin" && target.branchId !== auth.branchId) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Admins can only manage users in their own branch." }, req);
        }
        const result = updateUser(id, payload.patch || payload, existingUsers, auth.role);
        await withTimeout(setDoc(doc(db, COLLECTIONS.users, result._persistUser.id), cleanFirestoreDoc(result._persistUser), { merge: true }), 3000, "Firestore user update timeout");
        const { _persistUser, ...publicResult } = result;
        return sendJson(res, 200, publicResult, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if ((req.method === "DELETE" && url.pathname.startsWith("/api/users/")) || (req.method === "POST" && url.pathname === "/api/users/delete")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 256 * 1024);
        const urlId =
          url.pathname.startsWith("/api/users/") && url.pathname !== "/api/users/delete"
            ? url.pathname.replace("/api/users/", "")
            : null;
        const id = String(payload.id || urlId || "").trim();
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid user identifier format." }, req);
        }
        if (id === auth.uid) {
          return sendJson(res, 400, { success: false, error: "Cannot delete your own active account." }, req);
        }
        const existingUsers = await fetchCollectionDocs(COLLECTIONS.users, 4000);
        const result = deleteUser(id, existingUsers, auth.role);
        await withTimeout(deleteDoc(doc(db, COLLECTIONS.users, id)), 3000, "Firestore user delete timeout");
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // INVOICES / BILLING ENDPOINTS (Authenticated, branch-scoped & server-computed totals)
    if (req.method === "GET" && url.pathname === "/api/invoices") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        let invoices = await fetchCollectionDocs(COLLECTIONS.invoices, 4000);
        const scopedBranch = resolveAuthorizedBranch(auth, url.searchParams.get("branchId") || "");
        if (scopedBranch) {
          invoices = invoices.filter((inv) => inv.branchId === scopedBranch);
        }
        invoices.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
        return sendJson(res, 200, { success: true, count: invoices.length, invoices }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/invoices" || url.pathname === "/api/invoices/create")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 4 * 1024 * 1024, { required: true });
        const invoiceData = payload.invoice || payload;
        const id = invoiceData.id ? String(invoiceData.id).trim() : `inv_${crypto.randomUUID()}`;
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid invoice identifier format." }, req);
        }
        const existing = await withTimeout(getDoc(doc(db, COLLECTIONS.invoices, id)), 2500, "Invoice check timeout");
        if (existing.exists()) {
          return sendJson(res, 409, { success: false, error: "Invoice ID already exists." }, req);
        }

        const rawItems = Array.isArray(invoiceData.items) ? invoiceData.items : [];
        if (rawItems.length === 0) {
          return sendJson(res, 400, { success: false, error: "At least one invoice item is required." }, req);
        }
        const discountType = invoiceData.discountType === "fixed" ? "fixed" : "percent";
        const discountValue = Number(invoiceData.discountValue) || 0;
        const calculated = calculateBillingTotals(rawItems, discountType, discountValue);

        const cleanInvoice = {
          id,
          number: String(invoiceData.number || `INV-${Date.now().toString().slice(-6)}`).trim(),
          patientName: String(invoiceData.patientName || "Walk-in Customer").trim(),
          patientPhone: String(invoiceData.patientPhone || "").trim(),
          doctorId: String(invoiceData.doctorId || "").trim(),
          doctorName: String(invoiceData.doctorName || "").trim(),
          branchId: resolveAuthorizedBranch(auth, invoiceData.branchId || "") || "br_main",
          items: calculated.items,
          subtotal: calculated.subtotal,
          discount: calculated.discount,
          discountType,
          discountValue: discountType === "percent" ? Math.min(100, Math.max(0, discountValue)) : Math.max(0, discountValue),
          taxAmount: calculated.taxAmount,
          total: calculated.total,
          date: invoiceData.date || new Date().toISOString(),
          createdBy: auth.username,
          paymentMethod: String(invoiceData.paymentMethod || "cash").trim(),
          hasNarcotic: Boolean(invoiceData.hasNarcotic),
        };

        await withTimeout(setDoc(doc(db, COLLECTIONS.invoices, id), cleanFirestoreDoc(cleanInvoice)), 3000, "Firestore invoice save timeout");
        return sendJson(res, 201, { success: true, invoice: cleanInvoice }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    if ((req.method === "DELETE" && url.pathname.startsWith("/api/invoices/")) || (req.method === "POST" && url.pathname === "/api/invoices/delete")) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 128 * 1024);
        const urlId =
          url.pathname.startsWith("/api/invoices/") && url.pathname !== "/api/invoices/delete"
            ? url.pathname.replace("/api/invoices/", "")
            : null;
        const id = String(payload.id || urlId || "").trim();
        if (!id || !isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid invoice identifier format." }, req);
        }
        const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.invoices, id)), 2500, "Invoice check timeout");
        if (snap.exists() && auth.role === "admin" && snap.data()?.branchId && snap.data().branchId !== auth.branchId) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Cross-branch invoice deletion prohibited." }, req);
        }
        await withTimeout(deleteDoc(doc(db, COLLECTIONS.invoices, id)), 3000, "Firestore invoice delete timeout");
        return sendJson(res, 200, { success: true, message: `Invoice ${id} deleted successfully` }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // PATIENTS ENDPOINTS (Authenticated & branch-scoped)
    if (req.method === "GET" && url.pathname === "/api/patients") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        let patients = await fetchCollectionDocs(COLLECTIONS.patients, 4000);
        const scopedBranch = resolveAuthorizedBranch(auth, url.searchParams.get("branchId") || "");
        if (scopedBranch) {
          patients = patients.filter((p) => p.branchId === scopedBranch);
        }
        return sendJson(res, 200, { success: true, count: patients.length, patients }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/patients" || url.pathname === "/api/patients/create")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 6 * 1024 * 1024, { required: true });
        const p = payload.patient || payload;
        const name = String(p.name || "").trim();
        const phone = String(p.phone || "").trim();
        if (!name || !phone) {
          return sendJson(res, 400, { success: false, error: "Patient name and phone are required" }, req);
        }
        const id = p.id ? String(p.id).trim() : `pat_${crypto.randomUUID()}`;
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid patient identifier format." }, req);
        }
        const existing = await withTimeout(getDoc(doc(db, COLLECTIONS.patients, id)), 2500, "Patient check timeout");
        if (existing.exists()) {
          return sendJson(res, 409, { success: false, error: "Patient ID already exists." }, req);
        }

        const cleanPatient = {
          id,
          name,
          phone,
          address: String(p.address || "").trim(),
          doctorName: String(p.doctorName || "").trim(),
          branchId: resolveAuthorizedBranch(auth, p.branchId || "") || "br_main",
          prescriptionUrl: sanitizePrescriptionUrl(p.prescriptionUrl),
          prescriptionName: String(p.prescriptionName || "").trim(),
          prescriptionNumber: String(p.prescriptionNumber || "").trim(),
          createdAt: p.createdAt || new Date().toISOString(),
        };

        await withTimeout(setDoc(doc(db, COLLECTIONS.patients, id), cleanFirestoreDoc(cleanPatient)), 3000, "Firestore patient save timeout");
        return sendJson(res, 201, { success: true, patient: cleanPatient }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    if ((req.method === "DELETE" && url.pathname.startsWith("/api/patients/")) || (req.method === "POST" && url.pathname === "/api/patients/delete")) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 128 * 1024);
        const urlId =
          url.pathname.startsWith("/api/patients/") && url.pathname !== "/api/patients/delete"
            ? url.pathname.replace("/api/patients/", "")
            : null;
        const id = String(payload.id || urlId || "").trim();
        if (!id || !isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid patient identifier format." }, req);
        }
        const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.patients, id)), 2500, "Patient check timeout");
        if (snap.exists() && auth.role === "admin" && snap.data()?.branchId && snap.data().branchId !== auth.branchId) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Cross-branch patient deletion prohibited." }, req);
        }
        await withTimeout(deleteDoc(doc(db, COLLECTIONS.patients, id)), 3000, "Firestore patient delete timeout");
        return sendJson(res, 200, { success: true, message: `Patient ${id} deleted successfully` }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // SUPPLIERS ENDPOINTS (Authenticated & branch-scoped)
    if (req.method === "GET" && url.pathname === "/api/suppliers") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        let suppliers = await fetchCollectionDocs(COLLECTIONS.suppliers, 3000);
        const scopedBranch = resolveAuthorizedBranch(auth, url.searchParams.get("branchId") || "");
        if (scopedBranch) {
          suppliers = suppliers.filter((s) => !s.branchId || s.branchId === scopedBranch);
        }
        return sendJson(res, 200, { success: true, count: suppliers.length, suppliers }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/suppliers" || url.pathname === "/api/suppliers/create")) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        const s = payload.supplier || payload;
        const name = String(s.name || "").trim();
        if (!name) return sendJson(res, 400, { success: false, error: "Supplier name is required" }, req);
        const id = s.id ? String(s.id).trim() : `sup_${crypto.randomUUID()}`;
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid supplier identifier format." }, req);
        }
        const existing = await withTimeout(getDoc(doc(db, COLLECTIONS.suppliers, id)), 2500, "Supplier check timeout");
        if (existing.exists()) {
          return sendJson(res, 409, { success: false, error: "Supplier ID already exists." }, req);
        }

        const cleanSupplier = {
          id,
          name,
          contact: String(s.contact || "").trim(),
          address: String(s.address || "").trim(),
          email: String(s.email || "").trim(),
          gstNumber: String(s.gstNumber || "").trim(),
          diNumber: String(s.diNumber || "").trim(),
          fixedDiscount: Math.min(100, Math.max(0, Number(s.fixedDiscount) || 0)),
          branchId: resolveAuthorizedBranch(auth, s.branchId || "") || "br_main",
        };

        await withTimeout(setDoc(doc(db, COLLECTIONS.suppliers, id), cleanFirestoreDoc(cleanSupplier)), 3000, "Firestore supplier save timeout");
        return sendJson(res, 201, { success: true, supplier: cleanSupplier }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    if ((req.method === "DELETE" && url.pathname.startsWith("/api/suppliers/")) || (req.method === "POST" && url.pathname === "/api/suppliers/delete")) {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 128 * 1024);
        const urlId =
          url.pathname.startsWith("/api/suppliers/") && url.pathname !== "/api/suppliers/delete"
            ? url.pathname.replace("/api/suppliers/", "")
            : null;
        const id = String(payload.id || urlId || "").trim();
        if (!id || !isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid supplier identifier format." }, req);
        }
        const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.suppliers, id)), 2500, "Supplier check timeout");
        if (snap.exists() && auth.role === "admin" && snap.data()?.branchId && snap.data().branchId !== auth.branchId) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Cross-branch supplier deletion prohibited." }, req);
        }
        await withTimeout(deleteDoc(doc(db, COLLECTIONS.suppliers, id)), 3000, "Firestore supplier delete timeout");
        return sendJson(res, 200, { success: true, message: `Supplier ${id} deleted successfully` }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    // BRANCHES ENDPOINTS (Developer only for mutations)
    if (req.method === "GET" && url.pathname === "/api/branches") {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        let branches = await fetchCollectionDocs(COLLECTIONS.branches, 3000);
        if (auth.role !== "developer" && auth.role !== "superadmin") {
          branches = branches.filter((b) => b.id === auth.branchId);
        }
        return sendJson(res, 200, { success: true, count: branches.length, branches }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/branches" || url.pathname === "/api/branches/create")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        if (!isBranchCreatorRole(auth.role)) {
          return sendJson(res, 403, { success: false, error: "Access Denied: Only Developer can add or create branches." }, req);
        }
        const existingBranches = await fetchCollectionDocs(COLLECTIONS.branches, 4000);
        const result = createBranch(payload.branch || payload, existingBranches, auth.role);
        await withTimeout(setDoc(doc(db, COLLECTIONS.branches, result.branch.id), cleanFirestoreDoc(result.branch)), 3000, "Firestore branch save timeout");
        return sendJson(res, 201, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if ((req.method === "PUT" || req.method === "PATCH") && url.pathname.startsWith("/api/branches")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 512 * 1024, { required: true });
        const pathParts = url.pathname.split("/").filter(Boolean);
        const urlId = pathParts[pathParts.length - 1];
        const id = String(payload.id || (urlId !== "branches" && urlId !== "update" ? urlId : "") || "").trim();
        if (!id || !isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid branch identifier format." }, req);
        }
        const existingBranches = await fetchCollectionDocs(COLLECTIONS.branches, 4000);
        const result = updateBranch(id, payload.patch || payload, existingBranches, auth.role);
        await withTimeout(setDoc(doc(db, COLLECTIONS.branches, id), cleanFirestoreDoc(result.branch), { merge: true }), 3000, "Firestore branch update timeout");
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if (req.method === "DELETE" && url.pathname.startsWith("/api/branches")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      const pathParts = url.pathname.split("/").filter(Boolean);
      const id = pathParts[pathParts.length - 1];
      if (!id || id === "branches" || !isValidDocumentId(id)) {
        return sendJson(res, 400, { success: false, error: "Invalid branch identifier format." }, req);
      }
      try {
        const [existingBranches, existingUsers] = await Promise.all([
          fetchCollectionDocs(COLLECTIONS.branches, 4000),
          fetchCollectionDocs(COLLECTIONS.users, 4000),
        ]);
        const result = deleteBranch(id, existingBranches, existingUsers, auth.role);
        await withTimeout(deleteDoc(doc(db, COLLECTIONS.branches, id)), 3000, "Firestore branch delete timeout");
        return sendJson(res, 200, result, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    // AUDIT LOG ENDPOINTS (Authenticated; user/timestamp stamped server-side)
    if (req.method === "GET" && url.pathname === "/api/audit") {
      const auth = requireRole(req, res, ["developer", "superadmin"]);
      if (!auth) return;
      try {
        const audit = await fetchCollectionDocs(COLLECTIONS.audit, 4000);
        audit.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
        return sendJson(res, 200, { success: true, count: audit.length, audit: audit.slice(0, 500) }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/audit" || url.pathname === "/api/audit/log")) {
      const auth = requireRole(req, res);
      if (!auth) return;
      try {
        const payload = await readJsonBody(req, 256 * 1024, { required: true });
        const entry = payload.entry || payload;
        const id = `a_${crypto.randomUUID()}`;
        const cleanLog = {
          id,
          user: auth.username,
          action: String(entry.action || "EVENT").trim().slice(0, 80),
          details: String(entry.details || "").trim().slice(0, 500),
          timestamp: new Date().toISOString(),
          branchId: resolveAuthorizedBranch(auth, entry.branchId || "") || auth.branchId || undefined,
        };
        await withTimeout(setDoc(doc(db, COLLECTIONS.audit, id), cleanFirestoreDoc(cleanLog)), 3000, "Firestore audit save timeout");
        return sendJson(res, 201, { success: true, entry: cleanLog }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    }

    if ((req.method === "DELETE" && url.pathname === "/api/audit") || (req.method === "POST" && url.pathname === "/api/audit/clear")) {
      const auth = requireRole(req, res, ["developer"]);
      if (!auth) return;
      try {
        const now = new Date().toISOString();
        await withTimeout(setDoc(doc(db, COLLECTIONS.meta, "app"), { auditClearedAt: now, updatedAt: now }, { merge: true }), 3000, "Firestore audit clear timeout");
        return sendJson(res, 200, { success: true, message: "Audit log cleared successfully", auditClearedAt: now }, req, url.pathname);
      } catch (err) {
        return sendError(res, 503, err, req);
      }
    }

    // SUPPORT, KNOWLEDGE BASE, DESKTOP PORTAL & GST FILING ENDPOINTS
    if (req.method === "GET" && url.pathname === "/api/support/kb") {
      return sendJson(
        res,
        200,
        {
          success: true,
          whatsapp: {
            number: WHATSAPP_SUPPORT_NUMBER,
            digits: WHATSAPP_SUPPORT_DIGITS,
            url: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`,
          },
          articles: SUPPORT_KNOWLEDGE_BASE,
        },
        req,
        url.pathname
      );
    }

    if (req.method === "POST" && url.pathname === "/api/support/chat") {
      try {
        const payload = await readJsonBody(req, 64 * 1024);
        const result = queryKnowledgeBase(String(payload.message || ""));
        return sendJson(
          res,
          200,
          {
            success: true,
            whatsappNumber: WHATSAPP_SUPPORT_NUMBER,
            whatsappUrl: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`,
            ...result,
          },
          req,
          url.pathname
        );
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    if (req.method === "GET" && url.pathname === "/api/support/desktop-releases") {
      const trustedOrigin = sanitizeTrustedOrigin(url.searchParams.get("origin") || "");
      const { _internalBlobs, ...publicReleases } = await getDesktopReleases(trustedOrigin);
      return sendJson(res, 200, { success: true, ...publicReleases }, req, url.pathname);
    }

    if (req.method === "GET" && url.pathname === "/api/support/download") {
      const platform = url.searchParams.get("platform") || "";
      const trustedOrigin = sanitizeTrustedOrigin(url.searchParams.get("origin") || "");
      const resolved = await resolveDirectInstaller(platform, trustedOrigin);
      if (!resolved.ready) {
        return sendJson(res, 404, { success: false, error: resolved.error, filename: resolved.filename }, req, url.pathname);
      }
      if (resolved.localPath && fs.existsSync(resolved.localPath)) {
        const stat = fs.statSync(resolved.localPath);
        res.writeHead(200, {
          "Content-Type": resolved.mime || "application/octet-stream",
          "Content-Length": stat.size,
          "Content-Disposition": `attachment; filename="${resolved.filename}"`,
          "Cache-Control": "no-store",
        });
        fs.createReadStream(resolved.localPath).pipe(res);
        return;
      }
      if (resolved.downloadUrl && /^https:\/\//i.test(resolved.downloadUrl)) {
        res.writeHead(302, { Location: resolved.downloadUrl, "Cache-Control": "no-store" });
        res.end();
        return;
      }
      return sendJson(res, 404, { success: false, error: "Installer binary unavailable." }, req, url.pathname);
    }

    if (req.method === "GET" && url.pathname === "/api/support/desktop-launcher") {
      const platform = url.searchParams.get("platform") || "windows";
      const trustedOrigin = sanitizeTrustedOrigin(url.searchParams.get("origin") || "");
      const file = buildDesktopLauncherFile(platform, trustedOrigin);
      res.writeHead(200, {
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
      });
      res.end(file.content);
      return;
    }

    if ((req.method === "GET" || req.method === "POST") && url.pathname === "/api/gst/summary") {
      const auth = requireRole(req, res, ["developer", "superadmin", "admin"]);
      if (!auth) return;
      try {
        const payload = req.method === "POST" ? await readJsonBody(req, 5 * 1024 * 1024) : {};
        const from = payload.from || url.searchParams.get("from") || "";
        const to = payload.to || url.searchParams.get("to") || "";
        const branchId = resolveAuthorizedBranch(auth, payload.branchId || url.searchParams.get("branchId") || "");

        let invoices = Array.isArray(payload.invoices) ? payload.invoices : null;
        let grns = Array.isArray(payload.grns) ? payload.grns : null;
        if (!invoices || !grns) {
          const [invDocs, grnDocs] = await Promise.all([
            fetchCollectionDocs(COLLECTIONS.invoices, 4000),
            fetchCollectionDocs(COLLECTIONS.grns, 4000),
          ]);
          if (!invoices) invoices = invDocs;
          if (!grns) grns = grnDocs;
        }
        const summary = computeGstFilingSummary({ invoices, grns, from, to, branchId });
        return sendJson(res, 200, { success: true, ...summary }, req, url.pathname);
      } catch (err) {
        return sendError(res, err?.statusCode || 400, err, req);
      }
    }

    return sendJson(res, 404, { success: false, error: `Route not found: ${req.method} ${url.pathname}` }, req, url.pathname);
  } catch (err) {
    return sendError(res, 500, err, req);
  }
});

const isDirectEntry =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  process.on("uncaughtException", (err) => {
    console.error(`[${new Date().toISOString()}] [Server UncaughtException]`, err);
  });

  process.on("unhandledRejection", (reason) => {
    console.error(`[${new Date().toISOString()}] [Server UnhandledRejection]`, reason);
  });

  server.listen(PORT, () => {
    console.log(`[GRN Parser Backend] Server running on http://localhost:${PORT}`);
    console.log(`[GRN Parser Backend] Health check: http://localhost:${PORT}/api/health`);
    console.log(`[GRN Parser Backend] Metrics: http://localhost:${PORT}/api/metrics`);
    console.log(`[GRN Parser Backend] Parse endpoint: http://localhost:${PORT}/api/parse-invoice`);
  });
}

export { server };
