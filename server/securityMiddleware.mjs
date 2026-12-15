/**
 * Security, Stability & Resilience Middleware Layer
 *
 * Implements:
 * 1. Differential Rate Limiting (Token Bucket / Sliding Window)
 * 2. Distributed Tracing & Request Tracking (X-Request-Id)
 * 3. Idempotent API Execution (Idempotency-Key caching)
 * 4. Circuit Breakers for Outbound Dependencies
 * 5. Input Sanitization (Prototype Pollution & Injection Prevention)
 * 6. Exponential Backoff with Full Jitter
 * 7. HTTP Response Compression (Gzip / Deflate)
 */

import crypto from "node:crypto";
import zlib from "node:zlib";

/* ── 1. Distributed Tracing & Request ID ───────────────────────────────── */
export function getOrCreateTraceId(req) {
  const existing = req.headers["x-request-id"] || req.headers["x-trace-id"] || req.headers["traceparent"];
  if (existing && typeof existing === "string") {
    const cleaned = existing.trim().replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 64);
    if (cleaned) return cleaned;
  }
  return crypto.randomUUID();
}

/* ── 2. Differential Rate Limiter ───────────────────────────────────────── */
class MemoryRateLimiter {
  constructor() {
    this.buckets = new Map(); // ip:category -> { count, resetAt }
    // Periodic garbage collection every 60s
    this.gcTimer = setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.buckets.entries()) {
        if (now > v.resetAt) this.buckets.delete(k);
      }
    }, 60000);
    if (this.gcTimer.unref) this.gcTimer.unref();
  }

  check(ip, category, limit, windowMs) {
    const now = Date.now();
    const key = `${ip}:${category}`;
    let bucket = this.buckets.get(key);

    if (!bucket || now > bucket.resetAt) {
      if (!bucket && this.buckets.size >= 10000) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) this.buckets.delete(oldestKey);
      }
      bucket = { count: 1, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
      return { allowed: true, remaining: limit - 1, resetInMs: windowMs };
    }

    if (bucket.count >= limit) {
      return { allowed: false, remaining: 0, resetInMs: Math.max(0, bucket.resetAt - now) };
    }

    bucket.count += 1;
    return { allowed: true, remaining: limit - bucket.count, resetInMs: Math.max(0, bucket.resetAt - now) };
  }
}

export const rateLimiter = new MemoryRateLimiter();

// Rate limits per category
export const RATE_LIMIT_TIERS = {
  auth: { limit: 15, windowMs: 60 * 1000 },       // 15 req/min for auth/login
  write: { limit: 120, windowMs: 60 * 1000 },     // 120 req/min for mutations
  read: { limit: 600, windowMs: 60 * 1000 },      // 600 req/min for reads/searches
  system: { limit: 30, windowMs: 60 * 1000 },     // 30 req/min for purge/backup
};

export function getClientIp(req) {
  const trustProxy = String(process.env.TRUST_PROXY || "").toLowerCase() === "true" || Boolean(process.env.VERCEL);
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) {
      const candidate = xff.split(",")[0].trim().slice(0, 64);
      if (/^[a-fA-F0-9:.\s]+$/.test(candidate)) return candidate;
    }
  }
  return String(req.socket?.remoteAddress || "127.0.0.1").slice(0, 64);
}

export function enforceRateLimit(req, res, category = "read") {
  const ip = getClientIp(req);

  const tier = RATE_LIMIT_TIERS[category] || RATE_LIMIT_TIERS.read;
  const result = rateLimiter.check(ip, category, tier.limit, tier.windowMs);

  res.setHeader("X-RateLimit-Limit", tier.limit);
  res.setHeader("X-RateLimit-Remaining", result.remaining);
  res.setHeader("X-RateLimit-Reset", Math.ceil(result.resetInMs / 1000));

  if (!result.allowed) {
    res.writeHead(429, {
      "Content-Type": "application/json",
      "Retry-After": Math.ceil(result.resetInMs / 1000),
    });
    res.end(
      JSON.stringify({
        success: false,
        error: "Too Many Requests",
        message: `Rate limit exceeded for ${category} operations. Please retry in ${Math.ceil(result.resetInMs / 1000)}s.`,
      })
    );
    return false;
  }
  return true;
}

/* ── 3. Idempotency Key Store ──────────────────────────────────────────── */
class IdempotencyManager {
  constructor(ttlMs = 120000, maxEntries = 1000) {
    this.cache = new Map(); // scopedKey -> { response, createdAt }
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    const gc = setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.cache.entries()) {
        if (now - v.createdAt > this.ttlMs) this.cache.delete(k);
      }
    }, 60000);
    if (gc.unref) gc.unref();
  }

  buildKey(rawKey, scope = {}) {
    if (!rawKey || typeof rawKey !== "string") return "";
    const clean = rawKey.trim().slice(0, 128);
    if (!clean) return "";
    const uid = scope.uid || "anon";
    const method = scope.method || "";
    const pathname = scope.pathname || "";
    return `${uid}:${method}:${pathname}:${clean}`;
  }

  get(key, scope = {}) {
    const scopedKey = this.buildKey(key, scope);
    if (!scopedKey) return null;
    const cached = this.cache.get(scopedKey);
    if (!cached) return null;
    if (Date.now() - cached.createdAt > this.ttlMs) {
      this.cache.delete(scopedKey);
      return null;
    }
    return cached.response;
  }

  set(key, statusCode, data, scope = {}) {
    const scopedKey = this.buildKey(key, scope);
    if (!scopedKey) return;
    if (!this.cache.has(scopedKey) && this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(scopedKey, {
      response: { statusCode, data },
      createdAt: Date.now(),
    });
  }
}

export const idempotencyManager = new IdempotencyManager();

/* ── 4. Circuit Breaker for External Dependencies ─────────────────────── */
export class CircuitBreaker {
  constructor(name, options = {}) {
    this.name = name;
    this.failureThreshold = options.failureThreshold || 5;
    this.resetTimeoutMs = options.resetTimeoutMs || 30000;
    this.state = "CLOSED"; // CLOSED | OPEN | HALF_OPEN
    this.failures = 0;
    this.lastStateChange = Date.now();
  }

  async execute(action, fallback = null) {
    const now = Date.now();

    if (this.state === "OPEN") {
      if (now - this.lastStateChange > this.resetTimeoutMs) {
        this.state = "HALF_OPEN";
        this.lastStateChange = now;
      } else {
        if (typeof fallback === "function") return fallback();
        throw new Error(`CircuitBreaker [${this.name}] is OPEN. Request rejected to protect upstream service.`);
      }
    }

    try {
      const result = await action();
      if (this.state === "HALF_OPEN") {
        this.state = "CLOSED";
        this.failures = 0;
        this.lastStateChange = Date.now();
      }
      return result;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= this.failureThreshold || this.state === "HALF_OPEN") {
        this.state = "OPEN";
        this.lastStateChange = Date.now();
      }
      throw err;
    }
  }

  getStatus() {
    return {
      name: this.name,
      state: this.state,
      failures: this.failures,
      lastStateChange: new Date(this.lastStateChange).toISOString(),
    };
  }
}

export const openRouterCircuitBreaker = new CircuitBreaker("OpenRouter-AI", {
  failureThreshold: 3,
  resetTimeoutMs: 20000,
});

/* ── 5. Input Sanitization & Payload Protection ────────────────────────── */
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sanitizeInput(val, depth = 0) {
  if (depth > 12) return null; // Avoid circular/deep payload recursion
  if (val === null || val === undefined) return val;

  if (typeof val === "string") {
    // Strip control characters & null bytes
    let s = val.replace(/\0/g, "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
    // Disarm script tags, inline event handlers, and javascript: URIs
    s = s
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
      .replace(/<\/?script[^>]*>/gi, "")
      .replace(/\bjavascript\s*:/gi, "");
    return s;
  }

  if (Array.isArray(val)) {
    return val.map((item) => sanitizeInput(item, depth + 1));
  }

  if (typeof val === "object") {
    const clean = {};
    for (const [k, v] of Object.entries(val)) {
      if (DANGEROUS_KEYS.has(k)) continue; // Protect against Prototype Pollution
      clean[k] = sanitizeInput(v, depth + 1);
    }
    return clean;
  }

  return val;
}

/* ── 6. Exponential Backoff with Jitter ────────────────────────────────── */
export async function retryWithBackoff(operation, maxRetries = 3, initialDelayMs = 200) {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      return await operation(attempt);
    } catch (err) {
      attempt++;
      if (attempt >= maxRetries) throw err;
      // Full jitter: random between 0 and 2^attempt * initialDelay
      const maxDelay = initialDelayMs * Math.pow(2, attempt);
      const jitterDelay = Math.floor(Math.random() * maxDelay);
      await new Promise((r) => setTimeout(r, jitterDelay));
    }
  }
}

export function readJsonBody(req, maxBytes = 1024 * 1024, options = {}) {
  const { required = false } = options;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (statusCode, message) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        req.destroy();
        fail(413, `Request payload exceeds maximum allowed size (${maxBytes} bytes).`);
        return;
      }
      chunks.push(buf);
    });

    req.on("error", (err) => {
      fail(400, err?.message || "Invalid request stream.");
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        if (required) {
          const err = new Error("Empty request body");
          err.statusCode = 400;
          reject(err);
          return;
        }
        resolve({});
        return;
      }
      try {
        resolve(sanitizeInput(JSON.parse(raw)));
      } catch {
        const err = new Error("Invalid JSON request body");
        err.statusCode = 400;
        reject(err);
      }
    });
  });
}

/* ── 7. HTTP Payload Compression Helper ───────────────────────────────── */
export function sendCompressedJson(req, res, statusCode, data, headers = {}) {
  const jsonStr = JSON.stringify(data);
  const acceptEncoding = String(req.headers["accept-encoding"] || "");

  for (const [k, v] of Object.entries(headers)) {
    res.setHeader(k, v);
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const existingVary = String(res.getHeader("Vary") || "");
  if (!existingVary.toLowerCase().includes("accept-encoding")) {
    res.setHeader("Vary", existingVary ? `${existingVary}, Accept-Encoding` : "Accept-Encoding");
  }

  // Only compress payloads larger than 1KB
  if (jsonStr.length > 1024) {
    if (acceptEncoding.includes("gzip")) {
      return zlib.gzip(Buffer.from(jsonStr), (err, compressed) => {
        if (err) {
          res.writeHead(statusCode);
          return res.end(jsonStr);
        }
        res.setHeader("Content-Encoding", "gzip");
        res.writeHead(statusCode);
        res.end(compressed);
      });
    } else if (acceptEncoding.includes("deflate")) {
      return zlib.deflate(Buffer.from(jsonStr), (err, compressed) => {
        if (err) {
          res.writeHead(statusCode);
          return res.end(jsonStr);
        }
        res.setHeader("Content-Encoding", "deflate");
        res.writeHead(statusCode);
        res.end(compressed);
      });
    }
  }

  res.writeHead(statusCode);
  res.end(jsonStr);
}

/* ── 8. Cryptographic Password Hashing & Timing-Safe Verification ───────── */
export function hashPassword(plainPassword) {
  if (!plainPassword) return "";
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(plainPassword, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(plainPassword, storedPassword) {
  if (!storedPassword || !plainPassword) return false;
  if (typeof storedPassword !== "string" || typeof plainPassword !== "string") return false;
  if (storedPassword.startsWith("scrypt$")) {
    const parts = storedPassword.split("$");
    if (parts.length !== 3) return false;
    const [, salt, expectedHash] = parts;
    if (!salt || !expectedHash || !/^[0-9a-f]+$/i.test(expectedHash) || expectedHash.length % 2 !== 0) {
      return false;
    }
    try {
      const actualBuf = crypto.scryptSync(plainPassword, salt, 64);
      const expectedBuf = Buffer.from(expectedHash, "hex");
      if (actualBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(actualBuf, expectedBuf);
    } catch {
      return false;
    }
  }
  if (storedPassword.startsWith("pbkdf2$")) {
    const parts = storedPassword.split("$");
    if (parts.length !== 4) return false;
    const [, iterRaw, salt, expectedHash] = parts;
    const iterations = Number(iterRaw);
    if (!Number.isInteger(iterations) || iterations < 10000 || !salt || !/^[0-9a-f]+$/i.test(expectedHash)) {
      return false;
    }
    try {
      const actualBuf = crypto.pbkdf2Sync(plainPassword, salt, iterations, 32, "sha256");
      const expectedBuf = Buffer.from(expectedHash, "hex");
      if (actualBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(actualBuf, expectedBuf);
    } catch {
      return false;
    }
  }
  // Constant-time fallback for existing legacy plaintext passwords
  const a = Buffer.from(plainPassword);
  const b = Buffer.from(storedPassword);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/* ── 9. Document Identifier Sanitization (Anti-Path Traversal) ─────────── */
export function isValidDocumentId(id) {
  if (typeof id !== "string") return false;
  const clean = id.trim();
  // Valid Firestore IDs: 1 to 128 characters, alphanumeric plus dash and underscore
  return /^[a-zA-Z0-9_-]{1,128}$/.test(clean);
}

/* ── 10. Cryptographic Session Token & RBAC Claims Engine ───────────────── */
function resolveSessionSecret() {
  const configured = (process.env.SESSION_SECRET || "").trim();
  if (configured.length >= 32) return configured;
  if (configured) {
    return crypto.createHash("sha256").update(configured).digest("hex");
  }
  if (process.env.NODE_ENV === "production") {
    console.warn("[Security] SESSION_SECRET is unset in production — using process-ephemeral secret. Configure a >=32-char SESSION_SECRET env var for persistent multi-instance sessions.");
  }
  return crypto.randomBytes(32).toString("hex");
}

const SESSION_SECRET = resolveSessionSecret();
const revokedSessionTokens = new Map(); // jti -> expMs

export function createSessionToken(user) {
  const now = Date.now();
  const payload = {
    jti: crypto.randomUUID(),
    uid: String(user.id || user.username || ""),
    username: String(user.username || ""),
    role: String(user.role || "staff").toLowerCase(),
    branchId: user.branchId || "br_main",
    iat: now,
    exp: now + 12 * 60 * 60 * 1000, // 12-hour validity
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  if (!body || !signature) return null;
  const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  try {
    const sigA = Buffer.from(signature);
    const sigB = Buffer.from(expectedSig);
    if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (
      !payload ||
      typeof payload !== "object" ||
      typeof payload.exp !== "number" ||
      !Number.isFinite(payload.exp) ||
      Date.now() > payload.exp ||
      typeof payload.uid !== "string" ||
      !payload.uid ||
      typeof payload.role !== "string"
    ) {
      return null;
    }
    if (payload.jti && revokedSessionTokens.has(payload.jti)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token) {
  const verified = verifySessionToken(token);
  if (!verified || !verified.jti) return false;
  const now = Date.now();
  for (const [k, exp] of revokedSessionTokens.entries()) {
    if (now > exp) revokedSessionTokens.delete(k);
  }
  revokedSessionTokens.set(verified.jti, verified.exp);
  return true;
}

export function extractSessionToken(req) {
  const authHeader = req.headers["authorization"] || "";
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  const sessionToken = req.headers["x-session-token"];
  if (typeof sessionToken === "string" && sessionToken.trim()) {
    return sessionToken.trim();
  }
  return "";
}

export function getCallerAuth(req) {
  const token = extractSessionToken(req);
  return token ? verifySessionToken(token) : null;
}

export function resolveAuthorizedBranch(auth, requestedBranchId = "") {
  const cleanReq = String(requestedBranchId || "").trim();
  if (!auth) return cleanReq;
  if (auth.role === "developer" || auth.role === "superadmin") {
    return cleanReq;
  }
  return auth.branchId || "br_main";
}

/* ── 11. Safe Error Formatter (Prevent Information Disclosure) ─────────── */
export function formatSafeError(err, traceId, statusCode = null, isProd = process.env.NODE_ENV === "production") {
  if (!err) return { success: false, error: "An unexpected error occurred", traceId };
  const effectiveStatus = Number(statusCode || err.statusCode || 500);
  if (effectiveStatus < 500) {
    return { success: false, error: err.message || "Bad Request", traceId };
  }
  if (isProd) {
    return {
      success: false,
      error: "Internal Server Error. Please contact system administrator.",
      traceId,
    };
  }
  return {
    success: false,
    error: err.message || "Internal Server Error",
    traceId,
  };
}

/* ── 12. CORS & Trusted Origin Validator ───────────────────────────────── */
export function getTrustedOrigins() {
  const list = [
    "https://curatech-multi-branch.vercel.app",
    "capacitor://localhost",
    "ionic://localhost",
    "http://localhost",
  ];
  if (process.env.VERCEL_URL) {
    list.push(`https://${String(process.env.VERCEL_URL).replace(/^https?:\/\//i, "")}`);
  }
  if (process.env.CURATECH_APP_URL) {
    try {
      list.push(new URL(process.env.CURATECH_APP_URL).origin);
    } catch {}
  }
  const extra = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const item of extra) {
    try {
      list.push(new URL(item).origin);
    } catch {}
  }
  return new Set(list);
}

export function isTrustedOriginUrl(candidateUrl) {
  try {
    const u = new URL(String(candidateUrl || ""));
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.origin)) {
      return true;
    }
    return getTrustedOrigins().has(u.origin);
  } catch {
    return false;
  }
}

export function getSafeCorsOrigin(req) {
  const origin = req?.headers?.["origin"];
  if (!origin || typeof origin !== "string") return null;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return origin;
  }
  if (getTrustedOrigins().has(origin)) {
    return origin;
  }
  return null;
}

export function applySecurityHeaders(res, req = null, traceId = null) {
  const origin = getSafeCorsOrigin(req);
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With, x-branch-id, Idempotency-Key, X-Idempotency-Key, X-Request-Id, x-session-token"
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Content-Encoding, X-Cache-Lookup"
  );
  res.setHeader("Vary", "Origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self';");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  if (traceId) {
    res.setHeader("X-Request-Id", traceId);
  }
}
