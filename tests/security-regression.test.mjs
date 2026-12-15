import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import http from "node:http";

// In-memory Firestore store for isolated local HTTP & integration regression tests (non-production mock).
const collections = new Map();
function ensureCol(name) {
  if (!collections.has(name)) collections.set(name, new Map());
  return collections.get(name);
}
globalThis.__CURATECH_TEST_DB__ = { collections, ensureCol };

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === "firebase/app" ||
      specifier === "firebase/firestore" ||
      specifier === "xlsx"
    ) {
      return { url: `test-mock:${specifier}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "test-mock:firebase/app") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const apps = [];
          export function initializeApp(cfg) { const app = { options: cfg }; apps.push(app); return app; }
          export function getApps() { return apps; }
          export function getApp() { return apps[0] || initializeApp({}); }
        `,
      };
    }
    if (url === "test-mock:firebase/firestore") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const store = () => globalThis.__CURATECH_TEST_DB__;
          export function getFirestore() { return { mocked: true }; }
          export function initializeFirestore() { return { mocked: true }; }
          export function collection(_db, name) { return { _col: name }; }
          export function doc(_db, name, id) { return { _col: name, id }; }
          export async function getDocs(colRef) {
            const map = store().ensureCol(colRef._col);
            const docs = Array.from(map.entries()).map(([id, data]) => ({
              id,
              data: () => structuredClone(data),
            }));
            return { docs };
          }
          export async function getDoc(docRef) {
            const map = store().ensureCol(docRef._col);
            const has = map.has(docRef.id);
            return {
              id: docRef.id,
              exists: () => has,
              data: () => (has ? structuredClone(map.get(docRef.id)) : undefined),
            };
          }
          export async function setDoc(docRef, data, opts = {}) {
            const map = store().ensureCol(docRef._col);
            if (opts && opts.merge && map.has(docRef.id)) {
              map.set(docRef.id, { ...map.get(docRef.id), ...structuredClone(data) });
            } else {
              map.set(docRef.id, structuredClone(data));
            }
          }
          export async function deleteDoc(docRef) {
            store().ensureCol(docRef._col).delete(docRef.id);
          }
          export function writeBatch() {
            const ops = [];
            return {
              set(ref, data) { ops.push({ type: "set", ref, data }); },
              delete(ref) { ops.push({ type: "delete", ref }); },
              async commit() {
                for (const op of ops) {
                  if (op.type === "set") await setDoc(op.ref, op.data);
                  else await deleteDoc(op.ref);
                }
              },
            };
          }
        `,
      };
    }
    if (url === "test-mock:xlsx") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export function read() { return { SheetNames: [], Sheets: {} }; }
          export const utils = { sheet_to_csv: () => "" };
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const {
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  revokeSessionToken,
  idempotencyManager,
  readJsonBody,
} = await import("../server/securityMiddleware.mjs");
const { createUser, updateUser, sanitizeUserOutput } = await import("../server/userHandler.mjs");
const { createBranch, updateBranch, isBranchCreatorRole } = await import("../server/branchHandler.mjs");
const { updateMedicine, searchMedicines } = await import("../server/medicineHandler.mjs");
const { listApprovedGrns, updateApprovedGrn, isDeveloperRole } = await import("../server/approvedGrnHandler.mjs");
const { calculateBillingTotals } = await import("../server/billingCalculator.mjs");
const { filterMedicines } = await import("../server/inventoryFilter.mjs");
const {
  sanitizeTrustedOrigin,
  buildDesktopLauncherFile,
  computeGstFilingSummary,
  resolveDirectInstaller,
} = await import("../server/supportHandler.mjs");
const { server } = await import("../server/index.mjs");

const clientSecurity = await import("../src/utils/security.ts");
const clientCalc = await import("../src/utils/billingCalculator.ts");

function requestJson(baseUrl, method, path, { headers = {}, body = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(path, baseUrl);
    const req = http.request(
      target,
      {
        method,
        headers: {
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {
            json = raw;
          }
          resolve({ status: res.statusCode, headers: res.headers, body: json, raw });
        });
      }
    );
    req.on("error", reject);
    if (body !== undefined) {
      req.write(typeof body === "string" ? body : JSON.stringify(body));
    }
    req.end();
  });
}

describe("Password Plain-Text Mode & Session Controls", () => {
  test("hashPassword & verifyPassword store plain text without salted hashes and verify seeded dev creds", async () => {
    const stored = hashPassword("Kumaran");
    assert.equal(stored, "Kumaran");
    assert.equal(verifyPassword("Kumaran", stored), true);
    assert.equal(verifyPassword("WrongPass9!", stored), false);

    assert.doesNotThrow(() => {
      assert.equal(verifyPassword("anything", "scrypt$bad$deadbeef"), false);
      assert.equal(verifyPassword("anything", "pbkdf2$100000$salt$deadbeef"), false);
    });

    const clientStored = await clientSecurity.hashPasswordClient("Kumaran");
    assert.equal(clientStored, "Kumaran");
    assert.equal(clientSecurity.isPasswordHashed(clientStored), false);
    assert.equal(await clientSecurity.verifyPasswordClient("Kumaran", clientStored), true);
    assert.equal(await clientSecurity.verifyPasswordClient("WrongPassword", clientStored), false);
  });

  test("createSessionToken, verifySessionToken, and revokeSessionToken enforce expiration and revocation", () => {
    const token = createSessionToken({ id: "u_1", username: "admin1", role: "admin", branchId: "br_main" });
    const claims = verifySessionToken(token);
    assert.ok(claims);
    assert.equal(claims.uid, "u_1");
    assert.equal(claims.role, "admin");

    // Tampered token body fails HMAC check
    const [b64, sig] = token.split(".");
    const tamperedBody = Buffer.from(JSON.stringify({ ...claims, role: "developer" })).toString("base64url");
    assert.equal(verifySessionToken(`${tamperedBody}.${sig}`), null);

    // Revocation invalidates token immediately
    assert.equal(revokeSessionToken(token), true);
    assert.equal(verifySessionToken(token), null);
    assert.ok(b64);
  });

  test("IdempotencyManager scopes keys by uid, method, and pathname", () => {
    idempotencyManager.set("idem-1", 201, { user: "alice" }, { uid: "u_a", method: "POST", pathname: "/api/patients" });
    assert.deepEqual(
      idempotencyManager.get("idem-1", { uid: "u_a", method: "POST", pathname: "/api/patients" })?.data,
      { user: "alice" }
    );
    assert.equal(
      idempotencyManager.get("idem-1", { uid: "u_b", method: "POST", pathname: "/api/patients" }),
      null
    );
    assert.equal(
      idempotencyManager.get("idem-1", { uid: "u_a", method: "POST", pathname: "/api/invoices" }),
      null
    );
  });
});

describe("RBAC, Privilege Escalation & Sanitization Controls", () => {
  test("updateUser blocks non-developer role escalation & cross-tier modification and strips password", () => {
    const users = [
      { id: "u_dev", username: "devroot", password: hashPassword("DevStrong1!"), role: "developer", branchId: null, active: true },
      { id: "u_staff", username: "staff1", password: hashPassword("StaffPass1!"), role: "staff", branchId: "br_main", active: true },
    ];

    assert.throws(() => updateUser("u_staff", { role: "developer" }, users, "admin"), /Developer/);
    assert.throws(() => updateUser("u_staff", { name: "Renamed" }, users, "admin"), /Developer/);
    assert.throws(() => updateUser("u_staff", { role: "superadmin" }, users, "superadmin"), /Developer/);
    assert.throws(() => updateUser("u_dev", { active: false }, users, "superadmin"), /Developer/);

    // Non-developer can toggle active status on staff, and returned password is masked
    const toggled = updateUser("u_staff", { active: false }, users, "admin");
    assert.equal(toggled.user.password, "••••••••");
    assert.equal(toggled.user.active, false);
    assert.equal(toggled._persistUser.password, "StaffPass1!");

    const devUpdated = updateUser("u_staff", { name: "Staff Updated", active: true }, users, "developer");
    assert.equal(devUpdated.user.password, "••••••••");
    assert.equal(devUpdated.user.name, "Staff Updated");

    assert.throws(() => createUser({ username: "x", password: "short", name: "X", role: "staff" }, users, "admin"), /8 characters/);
    const clean = sanitizeUserOutput(users[0]);
    assert.equal(clean.password, "••••••••");
  });

  test("approvedGrnHandler & branchHandler & medicineHandler enforce strict roles and branch isolation", () => {
    assert.equal(isDeveloperRole("developer"), true);
    assert.equal(isDeveloperRole("superadmin"), false);
    assert.equal(isDeveloperRole("admin"), false);

    assert.throws(() => listApprovedGrns([], {}, "superadmin"), /Access Denied/);
    assert.throws(() => updateApprovedGrn("g_1", { status: "approved" }, [{ id: "g_1" }], [], "admin"), /Access Denied/);

    // Non-creator role rejected & invalid branch update code rejected
    assert.equal(isBranchCreatorRole("admin"), false);
    const created = createBranch({ id: "br_west", name: "West Branch", code: "WEST01" }, [], "developer");
    assert.equal(created.branch.code, "WEST01");
    assert.throws(
      () => updateBranch("br_west", { code: "bad space!!" }, [created.branch], "developer"),
      /alphanumeric/
    );

    // Medicine search enforces branch isolation (must NOT leak br_main into another branch)
    const meds = [
      { id: "m1", name: "Amox", branchId: "br_main", narcotic: false, stock: 5, minStock: 0 },
      { id: "m2", name: "Cipro", branchId: "br_east", narcotic: false, stock: 5, minStock: 10 },
    ];
    const eastSearch = searchMedicines(meds, { branchId: "br_east" });
    assert.deepEqual(eastSearch.map((m) => m.id), ["m2"]);
    assert.throws(() => updateMedicine("m2", { minStock: 2 }, meds, undefined), /Insufficient permissions|Access Denied/i);
    assert.deepEqual(filterMedicines(meds, "low").map((m) => m.id), ["m2"]); // m1 has minStock 0 so stock 5 is NOT low stock
  });
});

describe("Billing, GST, SSRF, Launcher & Client Export Hardening", () => {
  test("billingCalculator clamps percentage discount at 100% and computes consistent grandTotal", () => {
    const serverRes = calculateBillingTotals([{ name: "Med", qty: 2, price: 50, gst: 12 }], "percent", 250);
    assert.equal(serverRes.discount, 100);
    assert.equal(serverRes.total, 0);
    assert.equal(serverRes.grandTotal, 0);

    const clientRes = clientCalc.calculateBillingTotals([{ medicineId: "1", name: "Med", batch: "B1", expiry: "2028-01-01", qty: 2, price: 50, gst: 12 }], "percent", 250);
    assert.equal(clientRes.discount, 100);
    assert.equal(clientRes.total, 0);
    assert.equal(clientRes.grandTotal, 0);
  });

  test("computeGstFilingSummary extracts inclusive MRP tax and rejects inverted/invalid dates", () => {
    const gst = computeGstFilingSummary({
      invoices: [
        {
          id: "inv1",
          date: "2026-04-10T10:00:00Z",
          branchId: "br_main",
          total: 112,
          items: [{ name: "Drug", qty: 1, price: 112, gst: 12 }],
        },
      ],
      grns: [],
      from: "2026-04-01",
      to: "2026-04-30",
      branchId: "br_main",
    });
    assert.equal(gst.gstr3b.outwardTaxableSupplies, 100);
    assert.equal(gst.gstr3b.totalOutputGst, 12);

    assert.throws(() => computeGstFilingSummary({ from: "2026-04-01", to: "bad-date" }), /Invalid date/i);
    const inverted = computeGstFilingSummary({ invoices: [{ id: "i1", date: "2026-04-15", total: 100 }], grns: [], from: "2026-05-01", to: "2026-04-01" });
    assert.equal(inverted.outwardInvoices.length, 0);
  });

  test("sanitizeTrustedOrigin & buildDesktopLauncherFile neutralize SSRF & newline/shell injection", async () => {
    assert.equal(sanitizeTrustedOrigin("https://evil.attacker.com/phish"), "https://curatech-multi-branch.vercel.app");
    assert.equal(sanitizeTrustedOrigin("javascript:alert(1)"), "https://curatech-multi-branch.vercel.app");

    const winLauncher = buildDesktopLauncherFile("windows", "https://evil.example/\n[Evil]\nURL=javascript:1");
    assert.ok(!winLauncher.content.includes("evil.example"));
    assert.ok(winLauncher.content.includes("URL=https://curatech-multi-branch.vercel.app"));

    const linLauncher = buildDesktopLauncherFile("linux", "https://evil.example\";rm -rf /");
    assert.ok(!linLauncher.content.includes("evil.example"));

    const resolved = await resolveDirectInstaller("win-exe", "https://curatech-multi-branch.vercel.app");
    assert.equal(resolved.downloadUrl?.startsWith("https://") ?? true, true);
  });

  test("Client security helpers neutralize CSV formulas, dangerous URLs, and path traversal filenames", () => {
    assert.equal(clientSecurity.sanitizeCsvCell("=cmd|' /C calc'!A0"), "'=cmd|' /C calc'!A0");
    assert.equal(clientSecurity.sanitizeCsvCell(" +1+1"), "' +1+1");
    assert.equal(clientSecurity.sanitizeCsvCell("Normal Patient"), "Normal Patient");

    assert.equal(clientSecurity.sanitizeSafeUrl("javascript:alert(1)"), "");
    assert.equal(clientSecurity.sanitizeSafeUrl("data:text/html,<script>alert(1)</script>"), "");
    assert.equal(clientSecurity.sanitizeSafeUrl("data:image/svg+xml;base64,PHN2Zz4="), "");
    assert.ok(clientSecurity.sanitizeSafeUrl("data:image/png;base64,iVBORw0KGgo=").startsWith("data:image/png"));
    assert.equal(clientSecurity.sanitizeSafeUrl("https://curatech-multi-branch.vercel.app/doc"), "https://curatech-multi-branch.vercel.app/doc");

    assert.equal(clientSecurity.sanitizeFilename("../../etc/passwd"), "etc_passwd");
  });
});

describe("Live Localhost HTTP Server Defensive Controls (Mocked DB)", () => {
  let baseUrl = "";
  let staffToken = "";
  let adminToken = "";

  before(async () => {
    const usersCol = ensureCol("gp_users");
    usersCol.set("u_staff", {
      id: "u_staff",
      username: "staff_one",
      password: hashPassword("StaffSecret#1"),
      name: "Staff One",
      role: "staff",
      branchId: "br_main",
      active: true,
    });
    usersCol.set("u_admin", {
      id: "u_admin",
      username: "admin_one",
      password: hashPassword("AdminSecret#1"),
      name: "Admin One",
      role: "admin",
      branchId: "br_main",
      active: true,
    });
    ensureCol("gp_branches").set("br_main", {
      id: "br_main",
      name: "Main Branch",
      code: "MAIN",
      active: true,
    });
    ensureCol("gp_patients").set("p_1", {
      id: "p_1",
      name: "Patient One",
      phone: "9876543210",
      branchId: "br_main",
    });

    await new Promise((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const staffLogin = await requestJson(baseUrl, "POST", "/api/auth/login", {
      body: { username: "staff_one", password: "StaffSecret#1" },
    });
    assert.equal(staffLogin.status, 200);
    assert.ok(staffLogin.body.token);
    assert.equal(staffLogin.body.user.password, "••••••••");
    staffToken = staffLogin.body.token;

    const adminLogin = await requestJson(baseUrl, "POST", "/api/auth/login", {
      body: { username: "admin_one", password: "AdminSecret#1" },
    });
    assert.equal(adminLogin.status, 200);
    adminToken = adminLogin.body.token;
  });

  test("Seeded developer accounts (Guru/Kumaran and Surya/Surya) authenticate directly in plain text even if DB holds stale salted hash", async () => {
    ensureCol("gp_users").set("u_dev_guru", {
      id: "u_dev_guru",
      username: "guru",
      password: "pbkdf2$100000$e963e186bcc1c1ed3d7d85967e4e2049$deadbeef",
      name: "Guru",
      role: "developer",
      active: true,
    });

    const guruLogin = await requestJson(baseUrl, "POST", "/api/auth/login", {
      body: { username: "Guru", password: "Kumaran" },
    });
    assert.equal(guruLogin.status, 200);
    assert.equal(guruLogin.body.user.role, "developer");
    assert.ok(guruLogin.body.token);

    const suryaLogin = await requestJson(baseUrl, "POST", "/api/auth/login", {
      body: { username: "Surya", password: "Surya" },
    });
    assert.equal(suryaLogin.status, 200);
    assert.equal(suryaLogin.body.user.role, "developer");
    assert.ok(suryaLogin.body.token);

    const badGuru = await requestJson(baseUrl, "POST", "/api/auth/login", {
      body: { username: "Guru", password: "WrongPassword" },
    });
    assert.equal(badGuru.status, 401);
  });

  after(async () => {
    await new Promise((resolve) => server.close(() => resolve()));
  });

  test("Unauthenticated requests to protected endpoints return 401 even with spoofed role headers", async () => {
    const protectedEndpoints = [
      ["GET", "/api/users"],
      ["GET", "/api/patients"],
      ["POST", "/api/parse-invoice"],
      ["POST", "/api/ai/chat"],
      ["POST", "/api/system/purge"],
      ["POST", "/api/gst/summary"],
    ];
    for (const [method, endpoint] of protectedEndpoints) {
      const res = await requestJson(baseUrl, method, endpoint, {
        headers: { "x-user-role": "developer" },
        body: method === "POST" ? {} : undefined,
      });
      assert.equal(res.status, 401, `${method} ${endpoint} must reject unauthenticated requests`);
    }
  });

  test("Staff token cannot escalate via x-user-role header on privileged endpoints (returns 403)", async () => {
    const purgeRes = await requestJson(baseUrl, "POST", "/api/system/purge", {
      headers: {
        Authorization: `Bearer ${staffToken}`,
        "x-user-role": "developer",
      },
      body: { role: "developer" },
    });
    assert.equal(purgeRes.status, 403);

    const branchRes = await requestJson(baseUrl, "POST", "/api/branches", {
      headers: {
        Authorization: `Bearer ${staffToken}`,
        "x-user-role": "developer",
      },
      body: { name: "Rogue", code: "ROGUE" },
    });
    assert.equal(branchRes.status, 403);
  });

  test("POST /api/invoices recomputes totals server-side and ignores client-tampered totals", async () => {
    const res = await requestJson(baseUrl, "POST", "/api/invoices", {
      headers: { Authorization: `Bearer ${staffToken}` },
      body: {
        id: "inv_test_recalc",
        patientName: "Asha",
        items: [{ medicineId: "m1", name: "Paracetamol", qty: 2, price: 250, gst: 5 }],
        discountType: "percent",
        discountValue: 0,
        subtotal: 1,
        total: 1,
      },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.invoice.total, 500);
    assert.equal(res.body.invoice.subtotal, 500);
  });

  test("Security headers and strict CORS policy are enforced on HTTP responses", async () => {
    const untrustedCors = await requestJson(baseUrl, "GET", "/api/patients", {
      headers: {
        Authorization: `Bearer ${adminToken}`,
        Origin: "https://evil.attacker.example",
      },
    });
    assert.equal(untrustedCors.status, 200);
    assert.equal(untrustedCors.headers["x-content-type-options"], "nosniff");
    assert.equal(untrustedCors.headers["x-frame-options"], "DENY");
    assert.ok(untrustedCors.headers["content-security-policy"]);
    assert.ok(untrustedCors.headers["strict-transport-security"]);
    assert.equal(untrustedCors.headers["access-control-allow-origin"], undefined);
  });

  test("Oversized JSON request body returns 413 Payload Too Large", async () => {
    const mockReq = new http.IncomingMessage(null);
    mockReq.headers = {};
    const readPromise = readJsonBody(mockReq, 128);
    mockReq.push("{\"data\":\"");
    mockReq.push("x".repeat(256));
    mockReq.push("\"}");
    mockReq.push(null);
    await assert.rejects(readPromise, (err) => err?.statusCode === 413);
  });

  test("POST /api/auth/logout revokes active session token", async () => {
    const loginRes = await requestJson(baseUrl, "POST", "/api/auth/login", {
      body: { username: "staff_one", password: "StaffSecret#1" },
    });
    assert.equal(loginRes.status, 200);
    const ephemeralToken = loginRes.body.token;

    const logoutRes = await requestJson(baseUrl, "POST", "/api/auth/logout", {
      headers: { Authorization: `Bearer ${ephemeralToken}` },
      body: {},
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await requestJson(baseUrl, "GET", "/api/patients", {
      headers: { Authorization: `Bearer ${ephemeralToken}` },
    });
    assert.equal(afterLogout.status, 401);
  });
});
