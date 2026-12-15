import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function grnIntelligentParserPlugin(): Plugin {
  return {
    name: "vite-plugin-grn-intelligent-parser",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url || "/", "http://localhost");
        if (!url.pathname.startsWith("/api/")) {
          return next();
        }

        const sec = await import("./server/securityMiddleware.mjs");
        const traceId = sec.getOrCreateTraceId(req);
        sec.applySecurityHeaders(res, req, traceId);

        const jsonReply = (statusCode: number, data: unknown) => {
          res.statusCode = statusCode;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(data));
        };

        const requireAuth = (allowedRoles?: string[]) => {
          const auth = sec.getCallerAuth(req);
          if (!auth) {
            jsonReply(401, { success: false, error: "Authentication required.", traceId });
            return null;
          }
          if (allowedRoles && !allowedRoles.includes(auth.role)) {
            jsonReply(403, { success: false, error: "Access Denied: Insufficient permissions.", traceId });
            return null;
          }
          return auth;
        };

        if (req.method === "OPTIONS") {
          res.statusCode = 204;
          res.end();
          return;
        }

        try {
          if (url.pathname === "/api/health" && req.method === "GET") {
            return jsonReply(200, {
              status: "ok",
              service: "CuraTech Pharmacy Backend (Dev Middleware)",
              timestamp: new Date().toISOString(),
            });
          }

          if (url.pathname === "/api/metrics" && req.method === "GET") {
            const auth = requireAuth(["developer", "superadmin", "admin"]);
            if (!auth) return;
            const { getSafeIntegrationStatus } = await import("./server/config.mjs");
            return jsonReply(200, {
              status: "ok",
              uptimeSeconds: Math.round(process.uptime()),
              integrations: getSafeIntegrationStatus(),
              timestamp: new Date().toISOString(),
            });
          }

          if ((url.pathname === "/api/auth/login" || url.pathname === "/api/auth/verify") && req.method === "POST") {
            const payload = await sec.readJsonBody(req, 64 * 1024, { required: true });
            const cleanUser = String(payload.username || "").trim().toLowerCase();
            const password = String(payload.password || "");
            if (!cleanUser || !password) {
              return jsonReply(400, { success: false, error: "Username and password required" });
            }
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { collection, getDocs } = await import("firebase/firestore");
            const { mergeWithSeededUsers, sanitizeUserOutput } = await import("./server/userHandler.mjs");
            let firestoreUsers: Array<Record<string, unknown>> = [];
            try {
              const snap = await getDocs(collection(db, COLLECTIONS.users));
              firestoreUsers = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>);
            } catch {
              // Fall back to seeded developer accounts
            }
            const users = mergeWithSeededUsers(firestoreUsers) as Array<Record<string, unknown>>;
            const matched = users.find((u) => String(u.username || "").trim().toLowerCase() === cleanUser);

            if (!matched || !matched.active || !sec.verifyPassword(password, String(matched.password || ""))) {
              return jsonReply(401, { success: false, error: "Invalid username or password" });
            }
            const safeUser = sanitizeUserOutput(matched);
            const sessionToken = sec.createSessionToken(safeUser);
            return jsonReply(200, {
              success: true,
              message: "Authentication successful",
              token: sessionToken,
              sessionToken,
              user: safeUser,
            });
          }

          if (url.pathname === "/api/auth/logout" && req.method === "POST") {
            const token = sec.extractSessionToken(req);
            if (token) sec.revokeSessionToken(token);
            return jsonReply(200, { success: true, message: "Signed out" });
          }

          if (url.pathname === "/api/ai/chat" && req.method === "POST") {
            const auth = requireAuth();
            if (!auth) return;
            const payload = await sec.readJsonBody(req, 2 * 1024 * 1024, { required: true });
            const { proxyOpenRouterChat } = await import("./server/aiProxyHandler.mjs");
            const result = await proxyOpenRouterChat(payload);
            return jsonReply(200, { success: true, ...result });
          }

          if (url.pathname === "/api/parse-invoice" && req.method === "POST") {
            const auth = requireAuth();
            if (!auth) return;
            const payload = await sec.readJsonBody(req, 28 * 1024 * 1024, { required: true });
            const {
              fileData,
              fileName = "invoice.pdf",
              mimeType = "application/pdf",
              existingMedicines = [],
              existingSuppliers = [],
            } = payload;
            if (!fileData || typeof fileData !== "string") {
              return jsonReply(400, { success: false, error: "Missing fileData (base64 string required)" });
            }
            const cleanBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
            if (!/^[A-Za-z0-9+/=\r\n]+$/.test(cleanBase64)) {
              return jsonReply(400, { success: false, error: "Invalid base64 payload." });
            }
            const fileBuffer = Buffer.from(cleanBase64, "base64");
            const { parseInvoiceDocument } = await import("./server/intelligentParser.mjs");
            const result = await parseInvoiceDocument({
              fileBuffer,
              fileName,
              mimeType,
              existingMedicines,
              existingSuppliers,
            });
            return jsonReply(200, result);
          }

          if ((url.pathname === "/api/inventory/narcotic" || url.pathname === "/api/inventory/filter") && (req.method === "GET" || req.method === "POST")) {
            const auth = requireAuth();
            if (!auth) return;
            const payload = req.method === "POST" ? await sec.readJsonBody(req, 5 * 1024 * 1024) : {};
            const filter = req.method === "GET" ? "narcotic" : payload.filter || "narcotic";
            const scopedBranch = sec.resolveAuthorizedBranch(auth, payload.branchId || url.searchParams.get("branchId") || "");
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { getDocs, collection } = await import("firebase/firestore");
            const { filterMedicines } = await import("./server/inventoryFilter.mjs");
            const { getInMemoryMedicines } = await import("./server/medicineHandler.mjs");
            let meds: Record<string, unknown>[] = [];
            try {
              const snap = await getDocs(collection(db, COLLECTIONS.medicines));
              meds = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            } catch {
              meds = Array.isArray(payload.medicines) ? payload.medicines : getInMemoryMedicines();
            }
            const scoped = scopedBranch ? meds.filter((m) => m && m.branchId === scopedBranch) : meds;
            const filtered = filterMedicines(scoped, filter);
            return jsonReply(200, { success: true, filter, count: filtered.length, medicines: filtered });
          }

          if ((url.pathname === "/api/inventory/medicine/validate" || url.pathname === "/api/medicines/validate") && req.method === "POST") {
            const auth = requireAuth();
            if (!auth) return;
            const payload = await sec.readJsonBody(req, 512 * 1024, { required: true });
            const { validateMedicinePayload } = await import("./server/medicineHandler.mjs");
            const validation = validateMedicinePayload(payload.medicine || payload, {
              requirePurchaseDetails: payload.requirePurchaseDetails ?? true,
            });
            if (!validation.isValid) {
              return jsonReply(400, { success: false, isValid: false, errors: validation.errors, error: validation.message });
            }
            return jsonReply(200, { success: true, isValid: true, cleanData: validation.cleanData });
          }

          if ((url.pathname === "/api/inventory/medicines" || url.pathname === "/api/medicines" || url.pathname === "/api/inventory/search") && (req.method === "GET" || req.method === "POST")) {
            const auth = requireAuth();
            if (!auth) return;
            const payload = req.method === "POST" ? await sec.readJsonBody(req, 2 * 1024 * 1024) : {};
            const q = payload.q || payload.search || url.searchParams.get("q") || url.searchParams.get("search") || "";
            const branchId = sec.resolveAuthorizedBranch(auth, payload.branchId || url.searchParams.get("branchId") || "");
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { searchMedicines, getInMemoryMedicines } = await import("./server/medicineHandler.mjs");
            const { getDocs, collection } = await import("firebase/firestore");
            let firestoreDocs: Record<string, unknown>[] = [];
            try {
              const snap = await getDocs(collection(db, COLLECTIONS.medicines));
              firestoreDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            } catch {}
            const combined = [...firestoreDocs];
            const existingIds = new Set(combined.map((m) => m.id));
            getInMemoryMedicines().forEach((m: Record<string, unknown>) => {
              if (!existingIds.has(m.id)) combined.push(m);
            });
            const result = searchMedicines(combined, { q, branchId });
            return jsonReply(200, { success: true, source: firestoreDocs.length ? "firestore" : "local", count: result.length, medicines: result });
          }

          if ((url.pathname === "/api/inventory/medicine" || url.pathname === "/api/medicines") && req.method === "POST") {
            const auth = requireAuth();
            if (!auth) return;
            const payload = await sec.readJsonBody(req, 1024 * 1024, { required: true });
            const { createMedicine, getInMemoryMedicines } = await import("./server/medicineHandler.mjs");
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { doc, setDoc } = await import("firebase/firestore");
            const medData = { ...(payload.medicine || payload) };
            medData.branchId = sec.resolveAuthorizedBranch(auth, medData.branchId || "") || "br_main";
            const result = createMedicine(medData, getInMemoryMedicines(), { requirePurchaseDetails: payload.requirePurchaseDetails ?? true });
            await setDoc(doc(db, COLLECTIONS.medicines, result.medicine.id), Object.fromEntries(Object.entries(result.medicine).filter(([, v]) => v !== undefined))).catch(() => {});
            return jsonReply(201, { success: true, medicine: result.medicine });
          }

          if ((url.pathname === "/api/inventory/medicines/batch" || url.pathname === "/api/inventory/medicine/batch") && req.method === "POST") {
            const auth = requireAuth(["developer", "superadmin", "admin"]);
            if (!auth) return;
            const payload = await sec.readJsonBody(req, 10 * 1024 * 1024, { required: true });
            const { createMedicineBatch, getInMemoryMedicines } = await import("./server/medicineHandler.mjs");
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { doc, writeBatch } = await import("firebase/firestore");
            const rawItems = payload.items || payload.medicines || (Array.isArray(payload) ? payload : []);
            const items = (Array.isArray(rawItems) ? rawItems : []).map((it: Record<string, unknown>) => ({
              ...it,
              branchId: sec.resolveAuthorizedBranch(auth, String(it?.branchId || "")) || "br_main",
            }));
            const result = createMedicineBatch(items, getInMemoryMedicines(), {
              requirePurchaseDetails: payload.requirePurchaseDetails ?? true,
              supplier: payload.supplier || "",
            });
            for (let i = 0; i < result.created.length; i += 450) {
              const batch = writeBatch(db);
              for (const med of result.created.slice(i, i + 450)) {
                batch.set(doc(db, COLLECTIONS.medicines, med.id), Object.fromEntries(Object.entries(med).filter(([, v]) => v !== undefined)));
              }
              await batch.commit().catch(() => {});
            }
            return jsonReply(201, result);
          }

          if (
            (req.method === "PATCH" || req.method === "POST" || req.method === "PUT") &&
            url.pathname.includes("/min-stock") &&
            (url.pathname.startsWith("/api/inventory/medicine/") || url.pathname.startsWith("/api/medicines/"))
          ) {
            const auth = requireAuth(["developer", "superadmin", "admin"]);
            if (!auth) return;
            const payload = await sec.readJsonBody(req, 512 * 1024, { required: true });
            const pathParts = url.pathname.split("/").filter(Boolean);
            const id = String(payload.id || pathParts[pathParts.length - 2] || "").trim();
            if (!sec.isValidDocumentId(id)) {
              return jsonReply(400, { success: false, error: "Invalid medicine identifier format." });
            }
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { collection, doc, getDocs, setDoc } = await import("firebase/firestore");
            const { updateMedicineMinStock, getInMemoryMedicines } = await import("./server/medicineHandler.mjs");
            let meds = getInMemoryMedicines();
            try {
              const snap = await getDocs(collection(db, COLLECTIONS.medicines));
              meds = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            } catch {}
            const result = updateMedicineMinStock(id, payload.minStock, auth.role, meds);
            await setDoc(doc(db, COLLECTIONS.medicines, id), { minStock: result.medicine.minStock }, { merge: true }).catch(() => {});
            return jsonReply(200, result);
          }

          if (url.pathname === "/api/inventory/settings" && req.method === "GET") {
            const auth = requireAuth();
            if (!auth) return;
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { doc, getDoc } = await import("firebase/firestore");
            const metaSnap = await getDoc(doc(db, COLLECTIONS.meta, "app")).catch(() => null);
            const flags = metaSnap && metaSnap.exists() ? metaSnap.data()?.featureFlags || {} : {};
            return jsonReply(200, { success: true, flags: { minStockFeature: flags.minStockFeature !== false } });
          }

          if (url.pathname === "/api/inventory/settings" && req.method === "POST") {
            const auth = requireAuth(["developer", "superadmin", "admin"]);
            if (!auth) return;
            const payload = await sec.readJsonBody(req, 64 * 1024, { required: true });
            const { isAuthorizedForMinStock } = await import("./server/medicineHandler.mjs");
            if (!isAuthorizedForMinStock(auth.role)) {
              return jsonReply(403, { success: false, error: "Access Denied: Only Developer and Admin roles can modify Minimum Stock settings." });
            }
            const minStockFeature = Boolean(payload.minStockFeature);
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { doc, setDoc } = await import("firebase/firestore");
            await setDoc(doc(db, COLLECTIONS.meta, "app"), { featureFlags: { minStockFeature } }, { merge: true }).catch(() => {});
            return jsonReply(200, { success: true, message: "Inventory control settings updated successfully", minStockFeature });
          }

          if ((url.pathname === "/api/system/purge" || url.pathname === "/api/data/purge") && req.method === "POST") {
            const auth = requireAuth(["developer"]);
            if (!auth) return;
            const { clearInMemoryMedicines } = await import("./server/medicineHandler.mjs");
            clearInMemoryMedicines();
            const now = new Date().toISOString();
            const { db, COLLECTIONS } = await import("./server/firebase.mjs");
            const { doc, setDoc } = await import("firebase/firestore");
            await setDoc(doc(db, COLLECTIONS.meta, "app"), {
              auditClearedAt: now,
              invoicesClearedAt: now,
              medicinesClearedAt: now,
              grnsClearedAt: now,
              returnsClearedAt: now,
              counters: { invoice: 1000, grn: 500 },
              updatedAt: now,
            }, { merge: true }).catch(() => {});
            return jsonReply(200, { success: true, message: "System records purged successfully.", purgedAt: now });
          }

          if (url.pathname === "/api/support/kb" && req.method === "GET") {
            const { WHATSAPP_SUPPORT_NUMBER, WHATSAPP_SUPPORT_DIGITS, SUPPORT_KNOWLEDGE_BASE } = await import("./server/supportHandler.mjs");
            return jsonReply(200, {
              success: true,
              whatsapp: { number: WHATSAPP_SUPPORT_NUMBER, digits: WHATSAPP_SUPPORT_DIGITS, url: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}` },
              articles: SUPPORT_KNOWLEDGE_BASE,
            });
          }

          if (url.pathname === "/api/support/chat" && req.method === "POST") {
            const payload = await sec.readJsonBody(req, 64 * 1024);
            const { queryKnowledgeBase, WHATSAPP_SUPPORT_NUMBER, WHATSAPP_SUPPORT_DIGITS } = await import("./server/supportHandler.mjs");
            const result = queryKnowledgeBase(String(payload.message || ""));
            return jsonReply(200, {
              success: true,
              whatsappNumber: WHATSAPP_SUPPORT_NUMBER,
              whatsappUrl: `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`,
              ...result,
            });
          }

          if (url.pathname === "/api/support/desktop-releases" && req.method === "GET") {
            const { getDesktopReleases, sanitizeTrustedOrigin } = await import("./server/supportHandler.mjs");
            const origin = sanitizeTrustedOrigin(url.searchParams.get("origin") || "");
            const { _internalBlobs, ...publicReleases } = await getDesktopReleases(origin);
            return jsonReply(200, { success: true, ...publicReleases });
          }

          if (url.pathname === "/api/support/download" && req.method === "GET") {
            const { resolveDirectInstaller, sanitizeTrustedOrigin } = await import("./server/supportHandler.mjs");
            const fsMod = await import("node:fs");
            const platform = url.searchParams.get("platform") || "";
            const origin = sanitizeTrustedOrigin(url.searchParams.get("origin") || "");
            const resolved = await resolveDirectInstaller(platform, origin);
            if (!resolved.ready) {
              return jsonReply(404, { success: false, error: resolved.error, filename: resolved.filename });
            }
            if (resolved.localPath && fsMod.existsSync(resolved.localPath)) {
              const stat = fsMod.statSync(resolved.localPath);
              res.writeHead(200, {
                "Content-Type": resolved.mime || "application/octet-stream",
                "Content-Length": stat.size,
                "Content-Disposition": `attachment; filename="${resolved.filename}"`,
                "Cache-Control": "no-store",
              });
              fsMod.createReadStream(resolved.localPath).pipe(res);
              return;
            }
            if (resolved.downloadUrl && /^https:\/\//i.test(resolved.downloadUrl)) {
              res.writeHead(302, { Location: resolved.downloadUrl, "Cache-Control": "no-store" });
              res.end();
              return;
            }
            return jsonReply(404, { success: false, error: "Installer binary unavailable." });
          }

          if (url.pathname === "/api/support/desktop-launcher" && req.method === "GET") {
            const { buildDesktopLauncherFile, sanitizeTrustedOrigin } = await import("./server/supportHandler.mjs");
            const platform = url.searchParams.get("platform") || "windows";
            const origin = sanitizeTrustedOrigin(url.searchParams.get("origin") || "");
            const file = buildDesktopLauncherFile(platform, origin);
            res.setHeader("Content-Type", file.contentType);
            res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
            res.setHeader("Cache-Control", "no-store");
            res.end(file.content);
            return;
          }

          if (url.pathname === "/api/gst/summary" && (req.method === "GET" || req.method === "POST")) {
            const auth = requireAuth(["developer", "superadmin", "admin"]);
            if (!auth) return;
            const payload = req.method === "POST" ? await sec.readJsonBody(req, 5 * 1024 * 1024) : {};
            const { computeGstFilingSummary } = await import("./server/supportHandler.mjs");
            let invoices = Array.isArray(payload.invoices) ? payload.invoices : null;
            let grns = Array.isArray(payload.grns) ? payload.grns : null;
            if (!invoices || !grns) {
              try {
                const { db, COLLECTIONS } = await import("./server/firebase.mjs");
                const { collection, getDocs } = await import("firebase/firestore");
                const [invSnap, grnSnap] = await Promise.all([
                  getDocs(collection(db, COLLECTIONS.invoices)),
                  getDocs(collection(db, COLLECTIONS.grns)),
                ]);
                if (!invoices) invoices = invSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
                if (!grns) grns = grnSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
              } catch {
                invoices = invoices || [];
                grns = grns || [];
              }
            }
            const summary = computeGstFilingSummary({
              invoices,
              grns,
              from: payload.from || url.searchParams.get("from") || "",
              to: payload.to || url.searchParams.get("to") || "",
              branchId: sec.resolveAuthorizedBranch(auth, payload.branchId || url.searchParams.get("branchId") || ""),
            });
            return jsonReply(200, { success: true, ...summary });
          }

          // Fallback to standalone API server or 404
          next();
        } catch (err) {
          const status = err && typeof err === "object" && "statusCode" in err ? Number(err.statusCode) || 500 : 500;
          return jsonReply(status, sec.formatSafeError(err, traceId, status));
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  envPrefix: "VITE_",
  plugins: [react(), tailwindcss(), viteSingleFile(), grnIntelligentParserPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
