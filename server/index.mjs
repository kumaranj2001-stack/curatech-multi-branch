import http from "node:http";
import os from "node:os";
import fs from "node:fs";
import crypto from "node:crypto";
import { parseInvoiceDocument } from "./intelligentParser.mjs";
import { calculateBillingTotals } from "./billingCalculator.mjs";
import { filterMedicines } from "./inventoryFilter.mjs";
import { validateMedicinePayload, createMedicine, createMedicineBatch, updateMedicine, deleteMedicine, updateMedicineMinStock, isAuthorizedForMinStock, searchMedicines, getInMemoryMedicines, clearInMemoryMedicines } from "./medicineHandler.mjs";
import { listApprovedGrns, updateApprovedGrn, deleteApprovedGrn, isDeveloperRole } from "./approvedGrnHandler.mjs";
import { listDoctors, createDoctor, updateDoctor, deleteDoctor } from "./doctorHandler.mjs";
import { listUsers, createUser, updateUser, deleteUser, validateUserPayload, sanitizeUserOutput } from "./userHandler.mjs";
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
} from "./supportHandler.mjs";
import { db, COLLECTIONS, firebaseConfig } from "./firebase.mjs";
import { collection, doc, getDoc, getDocs, setDoc, deleteDoc, writeBatch } from "firebase/firestore";
import {
  getOrCreateTraceId,
  enforceRateLimit,
  rateLimiter,
  idempotencyManager,
  sanitizeInput,
  sendCompressedJson,
  hashPassword,
  verifyPassword,
  isValidDocumentId,
  createSessionToken,
  verifySessionToken,
  getCallerAuth,
  formatSafeError,
  getSafeCorsOrigin,
} from "./securityMiddleware.mjs";
import { getSafeIntegrationStatus } from "./config.mjs";
import { proxyOpenRouterChat } from "./aiProxyHandler.mjs";

const PORT = process.env.PORT || 3001;

function setCorsHeaders(res, traceId = null, req = null) {
  const origin = req ? getSafeCorsOrigin(req) : "*";
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With, x-user-role, x-branch-id, Idempotency-Key, X-Idempotency-Key, X-Request-Id, x-session-token, x-dev-key"
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Content-Encoding, X-Cache-Lookup"
  );
  res.setHeader("Vary", "Origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; object-src 'none';");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  if (traceId) {
    res.setHeader("X-Request-Id", traceId);
  }
}

function sendJson(res, statusCode, data, req = null) {
  const effectiveReq = req || res.req || null;
  const traceId = res.getHeader("X-Request-Id") || (effectiveReq ? getOrCreateTraceId(effectiveReq) : null);
  setCorsHeaders(res, traceId, effectiveReq);

  // Automatic Idempotency Key caching for successful mutating operations
  if (effectiveReq && statusCode >= 200 && statusCode < 400 && (effectiveReq.method === "POST" || effectiveReq.method === "PUT")) {
    const idempKey = effectiveReq.headers["idempotency-key"] || effectiveReq.headers["x-idempotency-key"];
    if (idempKey) {
      idempotencyManager.set(idempKey, statusCode, data);
    }
  }

  if (effectiveReq) {
    return sendCompressedJson(effectiveReq, res, statusCode, data, {
      "X-Request-Id": traceId || "",
    });
  }

  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function sendError(res, statusCode, err, req = null) {
  const effectiveReq = req || res.req || null;
  const traceId = res.getHeader("X-Request-Id") || (effectiveReq ? getOrCreateTraceId(effectiveReq) : crypto.randomUUID());
  if (statusCode >= 500) {
    console.error(`[Internal Error trace:${traceId.slice(0, 8)}]`, err);
  }
  const safePayload = formatSafeError(err, traceId);
  return sendJson(res, statusCode, safePayload, effectiveReq);
}

let currentStaffPlan = 5;
let customStaffPlanLimits = { superadmin: 1, admin: 2, staff: 5 };

// In-memory MFA challenge cache (challengeId -> { userId, code, expiresAt })
const mfaChallenges = new Map();

const server = http.createServer(async (req, res) => {
  res.req = req;
  const traceId = getOrCreateTraceId(req);
  res.setHeader("X-Request-Id", traceId);
  setCorsHeaders(res, traceId);

  const startTime = Date.now();
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  // Structured request logging with trace ID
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
  } else {
    rateCategory = "read";
  }

  // Exempt health checks so load balancers & monitoring probes are never throttled
  if (url.pathname !== "/api/health" && url.pathname !== "/") {
    if (!enforceRateLimit(req, res, rateCategory)) {
      return;
    }
  }

  // Idempotent execution: if Idempotency-Key is provided on mutating request, return cached response
  const idempotencyKey = req.headers["idempotency-key"] || req.headers["x-idempotency-key"];
  if (idempotencyKey && (req.method === "POST" || req.method === "PUT")) {
    const cached = idempotencyManager.get(idempotencyKey);
    if (cached) {
      res.setHeader("X-Cache-Lookup", "HIT-IDEMPOTENT");
      return sendJson(res, cached.statusCode, cached.data, req);
    }
  }

  // Minimal health check with Firebase status
  if (req.method === "GET" && (url.pathname === "/api/health" || url.pathname === "/")) {
    return sendJson(res, 200, {
      status: "ok",
      service: "CuraTech Pharmacy Backend",
      version: "1.0.0",
      traceId,
      integrations: getSafeIntegrationStatus(),
      firebase: {
        projectId: firebaseConfig.projectId,
        authDomain: firebaseConfig.authDomain,
        storageBucket: firebaseConfig.storageBucket,
        status: "connected",
      },
      timestamp: new Date().toISOString(),
    }, req);
  }

  // Minimal uptime metrics endpoint
  if (req.method === "GET" && url.pathname === "/api/metrics") {
    return sendJson(res, 200, {
      success: true,
      timestamp: new Date().toISOString(),
      traceId,
      uptimeSeconds: Math.round(process.uptime()),
      integrations: getSafeIntegrationStatus(),
    }, req);
  }

  // Live Firebase connection status
  if (req.method === "GET" && url.pathname === "/api/firebase/status") {
    try {
      const metaSnap = await getDoc(doc(db, COLLECTIONS.meta, "app"));
      return sendJson(res, 200, {
        success: true,
        projectId: firebaseConfig.projectId,
        connected: true,
        metaExists: metaSnap.exists(),
        data: metaSnap.exists() ? metaSnap.data() : null,
      }, req);
    } catch (err) {
      return sendJson(res, 500, {
        success: false,
        projectId: firebaseConfig.projectId,
        connected: false,
        error: err.message,
      }, req);
    }
  }

  // Parse invoice endpoint
  if (req.method === "POST" && url.pathname === "/api/parse-invoice") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      // Safeguard against gigantic payloads (> 30MB)
      if (body.length > 30 * 1024 * 1024) {
        req.destroy();
      }
    });

    req.on("end", async () => {
      try {
        if (!body) {
          return sendJson(res, 400, { success: false, error: "Empty request body" });
        }

        const payload = JSON.parse(body);
        const {
          fileData,
          fileName,
          mimeType,
          existingMedicines = [],
          existingSuppliers = [],
        } = payload;

        if (!fileData) {
          return sendJson(res, 400, { success: false, error: "Missing fileData (base64 string expected)" });
        }

        const cleanBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
        const fileBuffer = Buffer.from(cleanBase64, "base64");

        const result = await parseInvoiceDocument({
          fileBuffer,
          fileName: fileName || "invoice.pdf",
          mimeType: mimeType || "application/pdf",
          existingMedicines,
          existingSuppliers,
        });

        return sendJson(res, 200, result, req);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    });
    return;
  }

  // Secure AI Chat & Completion Proxy Endpoint (keys stay sealed inside server/config.mjs)
  if (req.method === "POST" && url.pathname === "/api/ai/chat") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 5 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" }, req);
        const payload = JSON.parse(body);
        const result = await proxyOpenRouterChat(payload);
        return sendJson(res, 200, { success: true, ...result }, req);
      } catch (err) {
        return sendError(res, err?.statusCode || 500, err, req);
      }
    });
    return;
  }

  // Staff plan API endpoints (Fully Customizable Account Plan)
  if (req.method === "GET" && url.pathname === "/api/staff-plan") {
    return sendJson(res, 200, {
      success: true,
      staffPlan: currentStaffPlan,
      customStaffPlanLimits,
      options: [
        { tier: 5, label: "Fully Customizable", limits: customStaffPlanLimits },
      ],
    });
  }

  if (req.method === "POST" && url.pathname === "/api/staff-plan") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) req.destroy();
    });

    req.on("end", () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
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
        }

        return sendJson(res, 200, {
          success: true,
          message: "Staff plan updated successfully",
          staffPlan: currentStaffPlan,
          customStaffPlanLimits,
        });
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message || "Failed to update staff plan" });
      }
    });
    return;
  }

  // Billing calculation endpoint (unit price * qty, MRP includes GST, total = subtotal - discount)
  if (req.method === "POST" && (url.pathname === "/api/billing/calculate" || url.pathname === "/api/invoices/calculate")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) req.destroy();
    });

    req.on("end", () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const { items = [], discountType = "percent", discountValue = 0 } = payload;

        const result = calculateBillingTotals(items, discountType, discountValue);

        return sendJson(res, 200, {
          success: true,
          ...result,
        });
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message || "Failed to calculate bill totals" });
      }
    });
    return;
  }

  // Inventory filter endpoints (support Narcotic Drugs & controlled substances filter)
  if (req.method === "GET" && (url.pathname === "/api/inventory/narcotic" || (url.pathname === "/api/inventory" && url.searchParams.get("filter") === "narcotic"))) {
    return sendJson(res, 200, {
      success: true,
      filter: "narcotic",
      label: "Narcotic Drugs",
      description: "Medicines categorized as narcotic or controlled substances",
      medicines: [],
    });
  }

  if (req.method === "POST" && (url.pathname === "/api/inventory/narcotic" || url.pathname === "/api/inventory/filter")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const { filter = "narcotic", medicines = [] } = payload;

        const filtered = filterMedicines(medicines, filter);

        return sendJson(res, 200, {
          success: true,
          filter,
          count: filtered.length,
          medicines: filtered,
        });
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message || "Failed to filter inventory" });
      }
    });
    return;
  }

  // Inventory Medicine Validation Endpoint
  if (req.method === "POST" && (url.pathname === "/api/inventory/medicine/validate" || url.pathname === "/api/medicines/validate")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const medicineData = payload.medicine || payload;
        const validation = validateMedicinePayload(medicineData, {
          requirePurchaseDetails: payload.requirePurchaseDetails ?? true,
        });

        if (!validation.isValid) {
          return sendJson(res, 400, {
            success: false,
            isValid: false,
            errors: validation.errors,
            error: validation.message,
          });
        }

        return sendJson(res, 200, {
          success: true,
          isValid: true,
          cleanData: validation.cleanData,
        });
      } catch (err) {
        return sendJson(res, 400, { success: false, error: err.message });
      }
    });
    return;
  }

  // Inventory Medicine List & Search Endpoint
  if (req.method === "GET" && (url.pathname === "/api/inventory/medicines" || url.pathname === "/api/medicines" || url.pathname === "/api/inventory/search")) {
    const q = url.searchParams.get("q") || url.searchParams.get("search") || "";
    const branchId = url.searchParams.get("branchId") || "";
    try {
      let firestoreDocs = [];
      try {
        const snap = await Promise.race([
          getDocs(collection(db, COLLECTIONS.medicines)),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Firestore fetch timeout")), 1200))
        ]);
        firestoreDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      } catch (dbErr) {
        console.warn("[Firestore medicine fetch warning]", dbErr.message);
      }

      const memDocs = getInMemoryMedicines ? getInMemoryMedicines() : [];
      const combined = [...firestoreDocs];
      const existingIds = new Set(combined.map((m) => m.id));
      memDocs.forEach((m) => {
        if (!existingIds.has(m.id)) combined.push(m);
      });

      const result = searchMedicines(combined, { q, branchId });
      return sendJson(res, 200, {
        success: true,
        source: firestoreDocs.length ? "firestore" : "local",
        count: result.length,
        medicines: result,
      });
    } catch (err) {
      return sendJson(res, 200, {
        success: true,
        source: "local",
        count: 0,
        medicines: [],
        warning: err.message,
      });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/inventory/search") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        let { medicines = [], q = "", search = "", branchId = "" } = payload;
        if (!medicines || medicines.length === 0) {
          try {
            const snap = await Promise.race([
              getDocs(collection(db, COLLECTIONS.medicines)),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Firestore fetch timeout")), 1200))
            ]);
            medicines = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          } catch {}
        }
        const memDocs = getInMemoryMedicines ? getInMemoryMedicines() : [];
        const combined = [...medicines];
        const existingIds = new Set(combined.map((m) => m.id));
        memDocs.forEach((m) => {
          if (!existingIds.has(m.id)) combined.push(m);
        });

        const result = searchMedicines(combined, { q: q || search, branchId });
        return sendJson(res, 200, {
          success: true,
          count: result.length,
          medicines: result,
        });
      } catch (err) {
        return sendJson(res, 400, { success: false, error: err.message });
      }
    });
    return;
  }

  // Inventory Medicine Creation Endpoint
  if (req.method === "POST" && (url.pathname === "/api/inventory/medicine" || url.pathname === "/api/medicines")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const { medicine, medicines = [], requirePurchaseDetails = true } = payload;
        const medicineData = medicine || payload;

        const result = createMedicine(medicineData, medicines, { requirePurchaseDetails });

        // Persist without blocking the response on a slow database.
        // The in-memory store is already updated, so a following list/search sees the medicine.
        void (async () => {
          try {
            const docData = {};
            for (const [k, v] of Object.entries(result.medicine)) {
              if (v !== undefined) docData[k] = v;
            }
            await Promise.race([
              setDoc(doc(db, COLLECTIONS.medicines, result.medicine.id), docData),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Firestore save timeout")), 2500))
            ]);
          } catch (dbErr) {
            console.warn("[Firebase medicine save warning]", dbErr.message);
          }
        })();

        return sendJson(res, 201, { success: true, medicine: result.medicine });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, {
          success: false,
          error: err.message,
          errors: err.errors || [err.message],
        });
      }
    });
    return;
  }

  // Inventory Medicine Batch Creation Endpoint
  if (req.method === "POST" && (url.pathname === "/api/inventory/medicines/batch" || url.pathname === "/api/inventory/medicine/batch")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 20 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const items = payload.items || payload.medicines || (Array.isArray(payload) ? payload : []);
        const { medicines = [], requirePurchaseDetails = true, supplier = "" } = payload;

        const result = createMedicineBatch(items, medicines, { requirePurchaseDetails, supplier });

        // Save batch to Firestore non-blocking with writeBatch
        void (async () => {
          try {
            const batch = writeBatch(db);
            for (const med of result.created) {
              const docData = {};
              for (const [k, v] of Object.entries(med)) {
                if (v !== undefined) docData[k] = v;
              }
              batch.set(doc(db, COLLECTIONS.medicines, med.id), docData);
            }
            await Promise.race([
              batch.commit(),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Firestore batch commit timeout")), 2500))
            ]);
          } catch (dbErr) {
            console.warn("[Firebase batch medicine save warning]", dbErr.message);
          }
        })();

        return sendJson(res, 201, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, {
          success: false,
          error: err.message,
          errors: err.errors || [err.message],
        });
      }
    });
    return;
  }

  // Inventory Medicine Update Endpoint
  if ((req.method === "PUT" && (url.pathname.startsWith("/api/inventory/medicine/") || url.pathname.startsWith("/api/medicines/"))) ||
      (req.method === "POST" && (url.pathname === "/api/inventory/medicine/update" || url.pathname === "/api/medicines/update"))) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const pathParts = url.pathname.split("/");
        const urlId = (url.pathname.includes("/update")) ? null : pathParts[pathParts.length - 1];
        const id = payload.id || urlId;
        const role = payload.role || req.headers["x-user-role"] || "";
        const { patch, medicines = [] } = payload;
        const result = updateMedicine(id, patch || payload, medicines, role);

        // Update in Firestore gp_medicines non-blocking
        (async () => {
          try {
            const docData = {};
            for (const [k, v] of Object.entries(result.medicine)) {
              if (v !== undefined) docData[k] = v;
            }
            await Promise.race([
              setDoc(doc(db, COLLECTIONS.medicines, result.medicine.id), docData, { merge: true }),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Firestore update timeout")), 1200))
            ]);
          } catch (dbErr) {
            console.warn("[Firebase medicine update warning]", dbErr.message);
          }
        })().catch(() => {});

        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { success: false, error: err.message });
      }
    });
    return;
  }

  // Inventory Medicine Min-Stock Patch Endpoint
  if ((req.method === "PATCH" || req.method === "POST" || req.method === "PUT") &&
      (url.pathname.includes("/min-stock") && (url.pathname.startsWith("/api/inventory/medicine/") || url.pathname.startsWith("/api/medicines/")))) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const pathParts = url.pathname.split("/").filter(Boolean);
        // e.g. ["api", "inventory", "medicine", "m_123", "min-stock"] -> id is index 3
        const id = payload.id || pathParts[pathParts.length - 2];
        const role = payload.role || req.headers["x-user-role"] || "";
        const minStock = payload.minStock;
        const medicines = payload.medicines || [];

        const result = updateMedicineMinStock(id, minStock, role, medicines);

        // Update in Firestore gp_medicines non-blocking
        (async () => {
          try {
            await Promise.race([
              setDoc(doc(db, COLLECTIONS.medicines, id), { minStock: result.medicine.minStock }, { merge: true }),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Firestore minStock timeout")), 1200))
            ]);
          } catch (dbErr) {
            console.warn("[Firebase minStock update warning]", dbErr.message);
          }
        })().catch(() => {});

        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { success: false, error: err.message });
      }
    });
    return;
  }

  // Inventory Control Feature Settings
  if (req.method === "GET" && url.pathname === "/api/inventory/settings") {
    try {
      const metaSnap = await getDoc(doc(db, COLLECTIONS.meta, "app"));
      const flags = metaSnap.exists() ? metaSnap.data()?.featureFlags || {} : {};
      return sendJson(res, 200, {
        success: true,
        flags: { minStockFeature: flags.minStockFeature !== false },
      });
    } catch (err) {
      return sendJson(res, 200, {
        success: true,
        flags: { minStockFeature: true },
        warning: err.message,
      });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/inventory/settings") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const role = payload.role || req.headers["x-user-role"] || "";
        if (!isAuthorizedForMinStock(role)) {
          return sendJson(res, 403, {
            success: false,
            error: "Access Denied: Only Developer and Admin roles can modify Minimum Stock settings.",
          });
        }

        const minStockFeature = Boolean(payload.minStockFeature);
        try {
          await setDoc(doc(db, COLLECTIONS.meta, "app"), { featureFlags: { minStockFeature } }, { merge: true });
        } catch (dbErr) {
          console.warn("[Firebase flags update warning]", dbErr.message);
        }

        return sendJson(res, 200, {
          success: true,
          message: "Inventory control settings updated successfully",
          minStockFeature,
        });
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message });
      }
    });
    return;
  }

  // Inventory Medicine Delete Endpoint
  if ((req.method === "DELETE" && (url.pathname.startsWith("/api/inventory/medicine/") || url.pathname.startsWith("/api/medicines/"))) ||
      (req.method === "POST" && (url.pathname === "/api/inventory/medicine/delete" || url.pathname === "/api/medicines/delete"))) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const pathParts = url.pathname.split("/");
        const urlId = (url.pathname.includes("/delete")) ? null : pathParts[pathParts.length - 1];
        const id = payload.id || urlId;
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid resource identifier format." }, req);
        }
        const { medicines = [] } = payload;
        const result = deleteMedicine(id, medicines);

        // Delete from Firestore gp_medicines
        try {
          await deleteDoc(doc(db, COLLECTIONS.medicines, id));
        } catch (dbErr) {
          console.warn("[Firebase medicine delete warning]", dbErr.message);
        }

        return sendJson(res, 200, result, req);
      } catch (err) {
        return sendError(res, err.statusCode || 400, err, req);
      }
    });
    return;
  }

  // System Data Purge Endpoint (Developer / Super Admin)
  if (req.method === "POST" && (url.pathname === "/api/system/purge" || url.pathname === "/api/data/purge")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const auth = getCallerAuth(req);
        const role = (auth && auth.role) || payload.role || req.headers["x-user-role"] || "";
        if (role !== "developer") {
          return sendJson(res, 403, { success: false, error: "Access Denied: Only Developer can purge system data." }, req);
        }

        const now = new Date().toISOString();
        clearInMemoryMedicines();
        try {
          await setDoc(doc(db, COLLECTIONS.meta, "app"), {
            auditClearedAt: now,
            invoicesClearedAt: now,
            medicinesClearedAt: now,
            grnsClearedAt: now,
            returnsClearedAt: now,
            counters: { invoice: 1000, grn: 500 },
            updatedAt: now,
          }, { merge: true });
        } catch (dbErr) {
          console.warn("[Firebase purge meta update warning]", dbErr.message);
        }

        return sendJson(res, 200, {
          success: true,
          message: "All old invoices, inventory tablets, audit logs, and report records purged successfully.",
          purgedAt: now,
        }, req);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    });
    return;
  }

  // Approved GRN Management Endpoints (Developer role only)
  if (req.method === "GET" && url.pathname === "/api/grn/approved") {
    const auth = getCallerAuth(req);
    const role = (auth && auth.role) || req.headers["x-user-role"] || url.searchParams.get("role") || "";
    if (!isDeveloperRole(role)) {
      return sendJson(res, 403, {
        success: false,
        error: "Access Denied: Only Developer role can view or manage approved GRN entries.",
      }, req);
    }

    return sendJson(res, 200, {
      success: true,
      message: "Developer authorized for approved GRN management",
      role,
    }, req);
  }

  if (req.method === "POST" && (url.pathname === "/api/grn/approved/list" || url.pathname === "/api/grn/approved/filter")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" }, req);
        const payload = JSON.parse(body);
        const auth = getCallerAuth(req);
        const role = (auth && auth.role) || payload.role || req.headers["x-user-role"] || "";
        const { grns = [], search = "", startDate, endDate } = payload;

        const filtered = listApprovedGrns(grns, { search, startDate, endDate }, role);

        return sendJson(res, 200, {
          success: true,
          count: filtered.length,
          grns: filtered,
        }, req);
      } catch (err) {
        const statusCode = err.message?.includes("Access Denied") ? 403 : 500;
        return sendError(res, statusCode, err, req);
      }
    });
    return;
  }

  if ((req.method === "PUT" && url.pathname.startsWith("/api/grn/approved/")) || (req.method === "POST" && url.pathname === "/api/grn/approved/update")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" }, req);
        const payload = JSON.parse(body);
        const urlId = url.pathname.startsWith("/api/grn/approved/") && url.pathname !== "/api/grn/approved/update"
          ? url.pathname.replace("/api/grn/approved/", "")
          : null;
        const grnId = payload.grnId || urlId;
        if (!isValidDocumentId(grnId)) {
          return sendJson(res, 400, { success: false, error: "Invalid GRN identifier format." }, req);
        }
        const auth = getCallerAuth(req);
        const role = (auth && auth.role) || payload.role || req.headers["x-user-role"] || "";
        const { patchData, grns = [], medicines = [], adjustStock = true } = payload;

        const result = updateApprovedGrn(grnId, patchData || payload, grns, medicines, role, adjustStock);
        return sendJson(res, 200, result, req);
      } catch (err) {
        const statusCode = err.message?.includes("Access Denied") ? 403 : 400;
        return sendError(res, statusCode, err, req);
      }
    });
    return;
  }

  if ((req.method === "DELETE" && url.pathname.startsWith("/api/grn/approved/")) || (req.method === "POST" && url.pathname === "/api/grn/approved/delete")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const urlId = url.pathname.startsWith("/api/grn/approved/") && url.pathname !== "/api/grn/approved/delete"
          ? url.pathname.replace("/api/grn/approved/", "")
          : null;
        const grnId = payload.grnId || urlId;
        if (!isValidDocumentId(grnId)) {
          return sendJson(res, 400, { success: false, error: "Invalid GRN identifier format." }, req);
        }
        const auth = getCallerAuth(req);
        const role = (auth && auth.role) || payload.role || req.headers["x-user-role"] || url.searchParams.get("role") || "";
        const { grns = [], medicines = [], reverseStock = true } = payload;

        const result = deleteApprovedGrn(grnId, grns, medicines, role, reverseStock);
        return sendJson(res, 200, result, req);
      } catch (err) {
        const statusCode = err.message?.includes("Access Denied") ? 403 : 400;
        return sendError(res, statusCode, err, req);
      }
    });
    return;
  }

  // Doctor Management Endpoints
  if (req.method === "GET" && url.pathname === "/api/doctors") {
    const q = url.searchParams.get("q") || url.searchParams.get("search") || "";
    try {
      const snap = await getDocs(collection(db, COLLECTIONS.doctors));
      const firestoreDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const result = listDoctors(firestoreDocs, { q });
      return sendJson(res, 200, {
        success: true,
        source: "firestore",
        count: result.length,
        query: q,
        doctors: result,
      });
    } catch (err) {
      return sendJson(res, 200, {
        success: true,
        source: "local",
        count: 0,
        query: q,
        doctors: [],
        warning: err.message,
      });
    }
  }

  if (req.method === "POST" && (url.pathname === "/api/doctors/list" || url.pathname === "/api/doctors/filter")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        let { doctors = [], q = "", search = "" } = payload;
        if (!doctors || doctors.length === 0) {
          try {
            const snap = await getDocs(collection(db, COLLECTIONS.doctors));
            doctors = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          } catch {
            // fallback
          }
        }
        const result = listDoctors(doctors, { q: q || search });
        return sendJson(res, 200, {
          success: true,
          count: result.length,
          doctors: result,
        });
      } catch (err) {
        return sendJson(res, 400, { success: false, error: err.message });
      }
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/doctors") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const { doctor, doctors = [] } = payload;
        const result = createDoctor(doctor || payload, doctors);

        // Store to Firestore gp_doctors
        try {
          const docData = {};
          for (const [k, v] of Object.entries(result.doctor)) {
            if (v !== undefined) docData[k] = v;
          }
          await setDoc(doc(db, COLLECTIONS.doctors, result.doctor.id), docData);
        } catch (dbErr) {
          console.warn("[Firebase doctor save warning]", dbErr.message);
        }

        return sendJson(res, 201, result);
      } catch (err) {
        return sendJson(res, 400, { success: false, error: err.message });
      }
    });
    return;
  }

  if ((req.method === "PUT" && url.pathname.startsWith("/api/doctors/")) || (req.method === "POST" && url.pathname === "/api/doctors/update")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const urlId = url.pathname.startsWith("/api/doctors/") && url.pathname !== "/api/doctors/update"
          ? url.pathname.replace("/api/doctors/", "")
          : null;
        const id = payload.id || urlId;
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid doctor identifier format." }, req);
        }
        const { patch, doctors = [] } = payload;
        const result = updateDoctor(id, patch || payload, doctors);

        // Update in Firestore gp_doctors
        try {
          const docData = {};
          for (const [k, v] of Object.entries(result.doctor)) {
            if (v !== undefined) docData[k] = v;
          }
          await setDoc(doc(db, COLLECTIONS.doctors, result.doctor.id), docData, { merge: true });
        } catch (dbErr) {
          console.warn("[Firebase doctor update warning]", dbErr.message);
        }

        return sendJson(res, 200, result, req);
      } catch (err) {
        return sendError(res, 400, err, req);
      }
    });
    return;
  }

  if ((req.method === "DELETE" && url.pathname.startsWith("/api/doctors/")) || (req.method === "POST" && url.pathname === "/api/doctors/delete")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const urlId = url.pathname.startsWith("/api/doctors/") && url.pathname !== "/api/doctors/delete"
          ? url.pathname.replace("/api/doctors/", "")
          : null;
        const id = payload.id || urlId;
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid doctor identifier format." }, req);
        }
        const { doctors = [] } = payload;
        const result = deleteDoctor(id, doctors);

        // Delete from Firestore gp_doctors
        try {
          await deleteDoc(doc(db, COLLECTIONS.doctors, id));
        } catch (dbErr) {
          console.warn("[Firebase doctor delete warning]", dbErr.message);
        }

        return sendJson(res, 200, result, req);
      } catch (err) {
        return sendError(res, 400, err, req);
      }
    });
    return;
  }

  // Multi-Factor Authentication: Challenge Generation Endpoint
  if (req.method === "POST" && url.pathname === "/api/auth/mfa/challenge") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" }, req);
        const { userId = "", username = "" } = sanitizeInput(JSON.parse(body));
        if (!userId && !username) {
          return sendJson(res, 400, { success: false, error: "userId or username required" }, req);
        }
        const challengeId = crypto.randomUUID();
        const code = String(Math.floor(100000 + Math.random() * 900000));
        mfaChallenges.set(challengeId, {
          userId: userId || username,
          code,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
        return sendJson(res, 200, {
          success: true,
          challengeId,
          expiresInSeconds: 300,
          message: "MFA 6-digit challenge code generated successfully",
        }, req);
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message }, req);
      }
    });
    return;
  }

  // Multi-Factor Authentication: Verification Endpoint
  if (req.method === "POST" && url.pathname === "/api/auth/mfa/verify") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" }, req);
        const { challengeId, code } = sanitizeInput(JSON.parse(body));
        if (!challengeId || !code) {
          return sendJson(res, 400, { success: false, error: "challengeId and code are required" }, req);
        }
        const entry = mfaChallenges.get(challengeId);
        if (!entry || Date.now() > entry.expiresAt) {
          return sendJson(res, 400, { success: false, error: "MFA challenge expired or invalid" }, req);
        }
        if (entry.code !== String(code).trim()) {
          return sendJson(res, 401, { success: false, error: "Invalid verification code" }, req);
        }
        mfaChallenges.delete(challengeId);
        const mfaSessionToken = `mfa_sec_${crypto.randomUUID()}`;
        return sendJson(res, 200, {
          success: true,
          verified: true,
          mfaSessionToken,
          claims: {
            mfaVerified: true,
            verifiedAt: new Date().toISOString(),
          },
        }, req);
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message }, req);
      }
    });
    return;
  }

  // User Authentication Verification Endpoint
  if (req.method === "POST" && (url.pathname === "/api/auth/verify" || url.pathname === "/api/auth/login")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" }, req);
        const { username = "", password = "", mfaCode, challengeId } = sanitizeInput(JSON.parse(body));
        const cleanUser = String(username).trim().toLowerCase();
        if (!cleanUser || !password) {
          return sendJson(res, 400, { success: false, error: "Username and password required" }, req);
        }
        const snap = await getDocs(collection(db, COLLECTIONS.users));
        const matched = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .find((u) => String(u.username).trim().toLowerCase() === cleanUser);

        if (!matched) {
          return sendJson(res, 401, { success: false, error: "User not found" }, req);
        }
        if (!matched.active) {
          return sendJson(res, 403, { success: false, error: "Account is deactivated. Contact admin." }, req);
        }
        if (!verifyPassword(password, matched.password)) {
          return sendJson(res, 401, { success: false, error: "Incorrect password" }, req);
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
            const generatedCode = String(Math.floor(100000 + Math.random() * 900000));
            mfaChallenges.set(newChallengeId, {
              userId: matched.id,
              code: generatedCode,
              expiresAt: Date.now() + 5 * 60 * 1000,
            });
            return sendJson(res, 200, {
              success: true,
              mfaRequired: true,
              challengeId: newChallengeId,
              userId: matched.id,
              message: "MFA challenge required. Please verify code.",
            }, req);
          }

          const challenge = mfaChallenges.get(challengeId);
          if (!challenge || Date.now() > challenge.expiresAt || challenge.code !== String(mfaCode).trim()) {
            return sendJson(res, 401, { success: false, error: "Invalid or expired MFA code" }, req);
          }
          mfaChallenges.delete(challengeId);
        }

        const safeUser = sanitizeUserOutput(matched);
        const sessionToken = createSessionToken(safeUser);
        return sendJson(res, 200, {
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
        }, req);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    });
    return;
  }

  // User Management Endpoints
  if (req.method === "GET" && url.pathname === "/api/users") {
    const q = url.searchParams.get("q") || url.searchParams.get("search") || "";
    const branchId = url.searchParams.get("branchId") || "";
    const role = url.searchParams.get("role") || "";
    const callerRole = req.headers["x-user-role"] || url.searchParams.get("callerRole") || "";
    try {
      const snap = await getDocs(collection(db, COLLECTIONS.users));
      const firestoreDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const result = listUsers(firestoreDocs, { q, branchId, role }, callerRole);
      const sanitized = result.map((u) => sanitizeUserOutput(u));
      return sendJson(res, 200, {
        success: true,
        source: "firestore",
        count: sanitized.length,
        users: sanitized,
      });
    } catch (err) {
      return sendJson(res, 200, {
        success: true,
        source: "local",
        count: 0,
        users: [],
        warning: err.message,
      });
    }
  }

  if (req.method === "POST" && (url.pathname === "/api/users" || url.pathname === "/api/users/create")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        let existingUsers = payload.users || [];
        const auth = getCallerAuth(req);
        const callerRole = (auth && auth.role) || payload.callerRole || req.headers["x-user-role"] || url.searchParams.get("role") || "";
        const planLimits = payload.planLimits || null;
        if (!existingUsers || existingUsers.length === 0) {
          try {
            const snap = await getDocs(collection(db, COLLECTIONS.users));
            existingUsers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          } catch {}
        }

        const result = createUser(payload.user || payload, existingUsers, callerRole, planLimits);

        // Store to Firestore gp_users
        try {
          const docData = {};
          for (const [k, v] of Object.entries(result.user)) {
            if (v !== undefined) docData[k] = v;
          }
          await setDoc(doc(db, COLLECTIONS.users, result.user.id), docData);
        } catch (dbErr) {
          console.warn("[Firebase user save warning]", dbErr.message);
        }

        return sendJson(res, 201, result, req);
      } catch (err) {
        return sendError(res, err.statusCode || 400, err, req);
      }
    });
    return;
  }

  if ((req.method === "PUT" && url.pathname.startsWith("/api/users/")) || (req.method === "POST" && url.pathname === "/api/users/update")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" }, req);
        const payload = JSON.parse(body);
        const urlId = url.pathname.startsWith("/api/users/") && url.pathname !== "/api/users/update"
          ? url.pathname.replace("/api/users/", "")
          : null;
        const id = payload.id || urlId;
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid user identifier format." }, req);
        }
        const auth = getCallerAuth(req);
        const callerRole = (auth && auth.role) || payload.role || req.headers["x-user-role"] || url.searchParams.get("role") || "";
        let existingUsers = payload.users || [];
        if (!existingUsers || existingUsers.length === 0) {
          try {
            const snap = await getDocs(collection(db, COLLECTIONS.users));
            existingUsers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          } catch {}
        }

        const result = updateUser(id, payload.patch || payload, existingUsers, callerRole);

        // Update in Firestore gp_users
        try {
          const docData = {};
          for (const [k, v] of Object.entries(result.user)) {
            if (v !== undefined) docData[k] = v;
          }
          await setDoc(doc(db, COLLECTIONS.users, result.user.id), docData, { merge: true });
        } catch (dbErr) {
          console.warn("[Firebase user update warning]", dbErr.message);
        }

        return sendJson(res, 200, result, req);
      } catch (err) {
        return sendError(res, err.statusCode || 400, err, req);
      }
    });
    return;
  }

  if ((req.method === "DELETE" && url.pathname.startsWith("/api/users/")) || (req.method === "POST" && url.pathname === "/api/users/delete")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });

    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const urlId = url.pathname.startsWith("/api/users/") && url.pathname !== "/api/users/delete"
          ? url.pathname.replace("/api/users/", "")
          : null;
        const id = payload.id || urlId;
        if (!isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid user identifier format." }, req);
        }
        const auth = getCallerAuth(req);
        const callerRole = (auth && auth.role) || payload.role || req.headers["x-user-role"] || url.searchParams.get("role") || "";
        let existingUsers = payload.users || [];
        if (!existingUsers || existingUsers.length === 0) {
          try {
            const snap = await getDocs(collection(db, COLLECTIONS.users));
            existingUsers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          } catch {}
        }

        const result = deleteUser(id, existingUsers, callerRole);

        // Delete from Firestore gp_users
        try {
          await deleteDoc(doc(db, COLLECTIONS.users, id));
        } catch (dbErr) {
          console.warn("[Firebase user delete warning]", dbErr.message);
        }

        return sendJson(res, 200, result, req);
      } catch (err) {
        return sendError(res, err.statusCode || 400, err, req);
      }
    });
    return;
  }

  // ── INVOICES / BILLING ENDPOINTS (Stores to Firestore gp_invoices) ──
  if (req.method === "GET" && url.pathname === "/api/invoices") {
    try {
      const snap = await getDocs(collection(db, COLLECTIONS.invoices));
      const branchId = url.searchParams.get("branchId");
      let invoices = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (branchId) {
        invoices = invoices.filter((inv) => !inv.branchId || inv.branchId === branchId);
      }
      invoices.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
      return sendJson(res, 200, { success: true, count: invoices.length, invoices });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  if (req.method === "POST" && (url.pathname === "/api/invoices" || url.pathname === "/api/invoices/create")) {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) req.destroy();
    });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const invoiceData = payload.invoice || payload;
        const id = invoiceData.id || `inv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const cleanInvoice = {
          id,
          number: invoiceData.number || String(Date.now()).slice(-6),
          patientName: invoiceData.patientName || "Walk-in Customer",
          patientPhone: invoiceData.patientPhone || "",
          doctorId: invoiceData.doctorId || "",
          doctorName: invoiceData.doctorName || "",
          branchId: invoiceData.branchId || undefined,
          items: Array.isArray(invoiceData.items) ? invoiceData.items : [],
          subtotal: Number(invoiceData.subtotal) || 0,
          discount: Number(invoiceData.discount) || 0,
          discountType: invoiceData.discountType || "percent",
          discountValue: Number(invoiceData.discountValue) || 0,
          taxAmount: Number(invoiceData.taxAmount) || 0,
          total: Number(invoiceData.total) || 0,
          date: invoiceData.date || new Date().toISOString(),
          createdBy: invoiceData.createdBy || "Staff",
          paymentMethod: invoiceData.paymentMethod || "cash",
          hasNarcotic: Boolean(invoiceData.hasNarcotic),
        };

        const docData = {};
        for (const [k, v] of Object.entries(cleanInvoice)) {
          if (v !== undefined) docData[k] = v;
        }

        await setDoc(doc(db, COLLECTIONS.invoices, id), docData);
        return sendJson(res, 201, { success: true, invoice: cleanInvoice });
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message });
      }
    });
    return;
  }

  if ((req.method === "DELETE" && url.pathname.startsWith("/api/invoices/")) || (req.method === "POST" && url.pathname === "/api/invoices/delete")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const urlId = url.pathname.startsWith("/api/invoices/") && url.pathname !== "/api/invoices/delete"
          ? url.pathname.replace("/api/invoices/", "")
          : null;
        const id = payload.id || urlId;
        if (!id || !isValidDocumentId(id)) return sendJson(res, 400, { success: false, error: "Invalid invoice identifier format." }, req);
        await deleteDoc(doc(db, COLLECTIONS.invoices, id));
        return sendJson(res, 200, { success: true, message: `Invoice ${id} deleted successfully` }, req);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    });
    return;
  }

  // ── PATIENTS ENDPOINTS (Stores to Firestore gp_patients) ──
  if (req.method === "GET" && url.pathname === "/api/patients") {
    try {
      const snap = await getDocs(collection(db, COLLECTIONS.patients));
      const branchId = url.searchParams.get("branchId");
      let patients = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (branchId) {
        patients = patients.filter((p) => !p.branchId || p.branchId === branchId);
      }
      return sendJson(res, 200, { success: true, count: patients.length, patients });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  if (req.method === "POST" && (url.pathname === "/api/patients" || url.pathname === "/api/patients/create")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const p = payload.patient || payload;
        const name = String(p.name || "").trim();
        const phone = String(p.phone || "").trim();
        if (!name || !phone) return sendJson(res, 400, { success: false, error: "Patient name and phone are required" });
        const id = p.id || `pat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const cleanPatient = {
          id,
          name,
          phone,
          address: p.address || "",
          doctorName: p.doctorName || "",
          branchId: p.branchId || undefined,
          prescriptionUrl: p.prescriptionUrl || "",
          prescriptionName: p.prescriptionName || "",
          prescriptionNumber: p.prescriptionNumber || "",
          createdAt: p.createdAt || new Date().toISOString(),
        };

        const docData = {};
        for (const [k, v] of Object.entries(cleanPatient)) {
          if (v !== undefined) docData[k] = v;
        }

        await setDoc(doc(db, COLLECTIONS.patients, id), docData);
        return sendJson(res, 201, { success: true, patient: cleanPatient });
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message });
      }
    });
    return;
  }

  if ((req.method === "DELETE" && url.pathname.startsWith("/api/patients/")) || (req.method === "POST" && url.pathname === "/api/patients/delete")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const urlId = url.pathname.startsWith("/api/patients/") && url.pathname !== "/api/patients/delete"
          ? url.pathname.replace("/api/patients/", "")
          : null;
        const id = payload.id || urlId;
        if (!id || !isValidDocumentId(id)) return sendJson(res, 400, { success: false, error: "Invalid patient identifier format." }, req);
        await deleteDoc(doc(db, COLLECTIONS.patients, id));
        return sendJson(res, 200, { success: true, message: `Patient ${id} deleted successfully` }, req);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    });
    return;
  }

  // ── SUPPLIERS ENDPOINTS (Stores to Firestore gp_suppliers) ──
  if (req.method === "GET" && url.pathname === "/api/suppliers") {
    try {
      const snap = await getDocs(collection(db, COLLECTIONS.suppliers));
      const suppliers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      return sendJson(res, 200, { success: true, count: suppliers.length, suppliers }, req);
    } catch (err) {
      return sendError(res, 500, err, req);
    }
  }

  if (req.method === "POST" && (url.pathname === "/api/suppliers" || url.pathname === "/api/suppliers/create")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" }, req);
        const payload = JSON.parse(body);
        const s = payload.supplier || payload;
        const name = String(s.name || "").trim();
        if (!name) return sendJson(res, 400, { success: false, error: "Supplier name is required" }, req);
        const id = s.id || `sup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const cleanSupplier = {
          id,
          name,
          contact: s.contact || "",
          address: s.address || "",
          email: s.email || "",
          gstNumber: s.gstNumber || "",
          diNumber: s.diNumber || "",
          fixedDiscount: Number(s.fixedDiscount) || 0,
          branchId: s.branchId || undefined,
        };

        const docData = {};
        for (const [k, v] of Object.entries(cleanSupplier)) {
          if (v !== undefined) docData[k] = v;
        }

        await setDoc(doc(db, COLLECTIONS.suppliers, id), docData);
        return sendJson(res, 201, { success: true, supplier: cleanSupplier }, req);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    });
    return;
  }

  if ((req.method === "DELETE" && url.pathname.startsWith("/api/suppliers/")) || (req.method === "POST" && url.pathname === "/api/suppliers/delete")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const urlId = url.pathname.startsWith("/api/suppliers/") && url.pathname !== "/api/suppliers/delete"
          ? url.pathname.replace("/api/suppliers/", "")
          : null;
        const id = payload.id || urlId;
        if (!id || !isValidDocumentId(id)) return sendJson(res, 400, { success: false, error: "Invalid supplier identifier format." }, req);
        await deleteDoc(doc(db, COLLECTIONS.suppliers, id));
        return sendJson(res, 200, { success: true, message: `Supplier ${id} deleted successfully` }, req);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    });
    return;
  }

  // ── BRANCHES ENDPOINTS (Stores to Firestore gp_branches) ──
  // Branch creation is strictly restricted to Developer role only.
  // Super Admin, Admin, and Staff are completely blocked from adding branches.
  if (req.method === "GET" && url.pathname === "/api/branches") {
    try {
      const snap = await getDocs(collection(db, COLLECTIONS.branches));
      const branches = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      return sendJson(res, 200, { success: true, count: branches.length, branches });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  if (req.method === "POST" && (url.pathname === "/api/branches" || url.pathname === "/api/branches/create")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const role = payload.role || req.headers["x-user-role"] || url.searchParams.get("role") || "";

        // Query existing branches from Firestore to check uniqueness
        let existingBranches = [];
        try {
          const snap = await getDocs(collection(db, COLLECTIONS.branches));
          existingBranches = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (dbErr) {
          console.warn("[Branches query warning]", dbErr.message);
        }

        const b = payload.branch || payload;
        const result = createBranch(b, existingBranches, role);

        const docData = {};
        for (const [k, v] of Object.entries(result.branch)) {
          if (v !== undefined) docData[k] = v;
        }

        await setDoc(doc(db, COLLECTIONS.branches, result.branch.id), docData);
        return sendJson(res, 201, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { success: false, error: err.message });
      }
    });
    return;
  }

  if ((req.method === "PUT" || req.method === "PATCH") && url.pathname.startsWith("/api/branches")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const pathParts = url.pathname.split("/").filter(Boolean);
        const urlId = pathParts[pathParts.length - 1];
        const id = payload.id || (urlId !== "branches" && urlId !== "update" ? urlId : null);
        if (!id || !isValidDocumentId(id)) {
          return sendJson(res, 400, { success: false, error: "Invalid branch identifier format." }, req);
        }

        const auth = getCallerAuth(req);
        const role = (auth && auth.role) || payload.role || req.headers["x-user-role"] || url.searchParams.get("role") || "";
        let existingBranches = [];
        try {
          const snap = await getDocs(collection(db, COLLECTIONS.branches));
          existingBranches = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (dbErr) {
          console.warn("[Branches query warning]", dbErr.message);
        }

        const result = updateBranch(id, payload.patch || payload, existingBranches, role);
        const docData = {};
        for (const [k, v] of Object.entries(result.branch)) {
          if (v !== undefined) docData[k] = v;
        }
        await setDoc(doc(db, COLLECTIONS.branches, id), docData, { merge: true });
        return sendJson(res, 200, result, req);
      } catch (err) {
        return sendError(res, err.statusCode || 400, err, req);
      }
    });
    return;
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/api/branches")) {
    const pathParts = url.pathname.split("/").filter(Boolean);
    const id = pathParts[pathParts.length - 1];
    if (!id || id === "branches" || !isValidDocumentId(id)) {
      return sendJson(res, 400, { success: false, error: "Invalid branch identifier format." }, req);
    }

    const auth = getCallerAuth(req);
    const role = (auth && auth.role) || req.headers["x-user-role"] || url.searchParams.get("role") || "";

    try {
      let existingBranches = [];
      let existingUsers = [];
      try {
        const [bSnap, uSnap] = await Promise.all([
          getDocs(collection(db, COLLECTIONS.branches)),
          getDocs(collection(db, COLLECTIONS.users)),
        ]);
        existingBranches = bSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        existingUsers = uSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      } catch (dbErr) {
        console.warn("[Branches query warning]", dbErr.message);
      }

      const result = deleteBranch(id, existingBranches, existingUsers, role);
      await deleteDoc(doc(db, COLLECTIONS.branches, id));
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { success: false, error: err.message });
    }
  }

  // ── AUDIT LOG ENDPOINTS (Stores to Firestore gp_audit) ──
  if (req.method === "GET" && url.pathname === "/api/audit") {
    try {
      const snap = await getDocs(collection(db, COLLECTIONS.audit));
      let audit = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      audit.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
      return sendJson(res, 200, { success: true, count: audit.length, audit: audit.slice(0, 500) });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  if (req.method === "POST" && (url.pathname === "/api/audit" || url.pathname === "/api/audit/log")) {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        if (!body) return sendJson(res, 400, { success: false, error: "Empty request body" });
        const payload = JSON.parse(body);
        const entry = payload.entry || payload;
        const id = entry.id || `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const cleanLog = {
          id,
          user: entry.user || "System",
          action: entry.action || "EVENT",
          details: entry.details || "",
          timestamp: entry.timestamp || new Date().toISOString(),
          branchId: entry.branchId || undefined,
        };

        const docData = {};
        for (const [k, v] of Object.entries(cleanLog)) {
          if (v !== undefined) docData[k] = v;
        }

        await setDoc(doc(db, COLLECTIONS.audit, id), docData);
        return sendJson(res, 201, { success: true, entry: cleanLog });
      } catch (err) {
        return sendJson(res, 500, { success: false, error: err.message });
      }
    });
    return;
  }

  // Clear Audit Log (Developer only)
  if ((req.method === "DELETE" && url.pathname === "/api/audit") || (req.method === "POST" && url.pathname === "/api/audit/clear")) {
    const callerRole = req.headers["x-user-role"] || url.searchParams.get("role") || "";
    if (String(callerRole).trim().toLowerCase() !== "developer") {
      return sendJson(res, 403, { success: false, error: "Access Denied: Only Developer can clear audit logs." });
    }

    try {
      const now = new Date().toISOString();
      await setDoc(doc(db, COLLECTIONS.meta, "app"), { auditClearedAt: now, updatedAt: now }, { merge: true });
      return sendJson(res, 200, { success: true, message: "Audit log cleared successfully", auditClearedAt: now });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  // ── SUPPORT, KNOWLEDGE BASE, DESKTOP PORTAL & GST FILING ENDPOINTS ──
  if (req.method === "GET" && url.pathname === "/api/support/kb") {
    return sendJson(res, 200, {
      success: true,
      whatsapp: {
        number: WHATSAPP_SUPPORT_NUMBER,
        digits: WHATSAPP_SUPPORT_DIGITS,
        url: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`,
      },
      articles: SUPPORT_KNOWLEDGE_BASE,
    }, req);
  }

  if (req.method === "POST" && url.pathname === "/api/support/chat") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const message = sanitizeInput(String(payload.message || ""));
        const result = queryKnowledgeBase(message);
        return sendJson(res, 200, {
          success: true,
          whatsappNumber: WHATSAPP_SUPPORT_NUMBER,
          whatsappUrl: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`,
          ...result,
        }, req);
      } catch (err) {
        return sendError(res, 400, err, req);
      }
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/support/desktop-releases") {
    const reqProto = req.headers["x-forwarded-proto"] || "http";
    const reqHost = req.headers.host || `localhost:${PORT}`;
    const origin = url.searchParams.get("origin") || `${reqProto}://${reqHost}`;
    const { _internalBlobs, ...publicReleases } = await getDesktopReleases(origin);
    return sendJson(res, 200, { success: true, ...publicReleases }, req);
  }

  if (req.method === "GET" && url.pathname === "/api/support/download") {
    const platform = url.searchParams.get("platform") || "";
    const reqProto = req.headers["x-forwarded-proto"] || "http";
    const reqHost = req.headers.host || `localhost:${PORT}`;
    const origin = url.searchParams.get("origin") || `${reqProto}://${reqHost}`;
    const resolved = await resolveDirectInstaller(platform, origin);
    if (!resolved.ready) {
      return sendJson(res, 404, { success: false, error: resolved.error, filename: resolved.filename }, req);
    }
    if (resolved.localPath && fs.existsSync(resolved.localPath)) {
      const stat = fs.statSync(resolved.localPath);
      setCorsHeaders(res, traceId, req);
      res.writeHead(200, {
        "Content-Type": resolved.mime || "application/octet-stream",
        "Content-Length": stat.size,
        "Content-Disposition": `attachment; filename="${resolved.filename}"`,
        "Cache-Control": "no-store",
      });
      fs.createReadStream(resolved.localPath).pipe(res);
      return;
    }
    if (resolved.downloadUrl && /^https?:\/\//i.test(resolved.downloadUrl)) {
      setCorsHeaders(res, traceId, req);
      res.writeHead(302, { Location: resolved.downloadUrl, "Cache-Control": "no-store" });
      res.end();
      return;
    }
    return sendJson(res, 404, { success: false, error: "Installer binary unavailable." }, req);
  }

  if (req.method === "GET" && url.pathname === "/api/support/desktop-launcher") {
    const platform = url.searchParams.get("platform") || "windows";
    const reqProto = req.headers["x-forwarded-proto"] || "http";
    const reqHost = req.headers.host || `localhost:${PORT}`;
    const origin = url.searchParams.get("origin") || `${reqProto}://${reqHost}`;
    const file = buildDesktopLauncherFile(platform, origin);
    setCorsHeaders(res, traceId, req);
    res.writeHead(200, {
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "no-store",
    });
    res.end(file.content);
    return;
  }

  if ((req.method === "GET" || req.method === "POST") && url.pathname === "/api/gst/summary") {
    if (req.method === "GET") {
      try {
        const [invSnap, grnSnap] = await Promise.all([
          getDocs(collection(db, COLLECTIONS.invoices)),
          getDocs(collection(db, COLLECTIONS.grns)),
        ]);
        const invoices = invSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const grns = grnSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const from = url.searchParams.get("from") || "";
        const to = url.searchParams.get("to") || "";
        const branchId = url.searchParams.get("branchId") || "";
        const summary = computeGstFilingSummary({ invoices, grns, from, to, branchId });
        return sendJson(res, 200, { success: true, ...summary }, req);
      } catch (err) {
        return sendError(res, 500, err, req);
      }
    }

    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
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
          from: payload.from || "",
          to: payload.to || "",
          branchId: payload.branchId || "",
        });
        return sendJson(res, 200, { success: true, ...summary }, req);
      } catch (err) {
        return sendError(res, 400, err, req);
      }
    });
    return;
  }

  // Not found
  sendJson(res, 404, { success: false, error: `Route not found: ${req.method} ${url.pathname}` });
});

// Process stability handlers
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
