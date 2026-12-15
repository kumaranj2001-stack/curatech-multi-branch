import { db, COLLECTIONS } from "../../server/firebase.mjs";
import { collection, getDocs } from "firebase/firestore";
import { mergeWithSeededUsers, sanitizeUserOutput } from "../../server/userHandler.mjs";
import {
  applySecurityHeaders,
  createSessionToken,
  enforceRateLimit,
  extractSessionToken,
  formatSafeError,
  getOrCreateTraceId,
  revokeSessionToken,
  sanitizeInput,
  verifyPassword,
} from "../../server/securityMiddleware.mjs";

export default async function handler(req, res) {
  const traceId = getOrCreateTraceId(req);
  applySecurityHeaders(res, req, traceId);
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (!enforceRateLimit(req, res, "auth")) {
    return;
  }

  const action = String(Array.isArray(req.query?.action) ? req.query.action[0] : req.query?.action || "").toLowerCase();

  if (req.method === "POST" && action === "logout") {
    const token = extractSessionToken(req);
    if (token) revokeSessionToken(token);
    return res.status(200).json({ success: true, message: "Signed out" });
  }

  if (req.method === "POST" && (action === "login" || action === "verify")) {
    try {
      const rawPayload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const { username = "", password = "" } = sanitizeInput(rawPayload);
      const cleanUser = String(username).trim().toLowerCase();
      if (!cleanUser || !password || typeof password !== "string") {
        return res.status(400).json({ success: false, error: "Username and password required", traceId });
      }

      let firestoreUsers = [];
      try {
        const snap = await getDocs(collection(db, COLLECTIONS.users));
        firestoreUsers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      } catch {
        // Fall back cleanly to seeded developer accounts if Firestore read fails
      }
      const users = mergeWithSeededUsers(firestoreUsers);
      const matched = users.find((u) => String(u.username || "").trim().toLowerCase() === cleanUser);

      if (!matched || !matched.active || !verifyPassword(password, matched.password)) {
        return res.status(401).json({ success: false, error: "Invalid username or password", traceId });
      }

      const safeUser = sanitizeUserOutput(matched);
      const sessionToken = createSessionToken(safeUser);
      return res.status(200).json({
        success: true,
        message: "Authentication successful",
        token: sessionToken,
        sessionToken,
        claims: {
          role: safeUser.role,
          branchId: safeUser.branchId || "br_main",
          authTime: new Date().toISOString(),
        },
        user: safeUser,
      });
    } catch (err) {
      return res.status(500).json(formatSafeError(err, traceId, 500));
    }
  }

  return res.status(404).json({ success: false, error: `Unknown auth action "${action}".`, traceId });
}
