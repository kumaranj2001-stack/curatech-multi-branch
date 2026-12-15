/* ── Client-side input hardening, WebCrypto hashing & session helpers ──────
   Strips control characters, HTML-significant symbols, CSV formulas, and
   unsafe URLs before data reaches state, sinks, or Firestore.             */

const SESSION_TOKEN_KEY = "curatech_pharma_token_v3";

export function sanitizeText(input: unknown, maxLen = 200): string {
  if (typeof input !== "string") return "";
  return input
    .replace(/[\u0000-\u001F\u007F]/g, "") // control chars
    .replace(/[<>]/g, "") // html-significant
    .trim()
    .slice(0, maxLen);
}

export function sanitizeUsername(input: unknown): string {
  return sanitizeText(input, 40).replace(/\s+/g, "").toLowerCase();
}

export function sanitizePhone(input: unknown): string {
  return String(input ?? "")
    .replace(/[^\d+\-() ]/g, "")
    .trim()
    .slice(0, 20);
}

export function sanitizePassword(input: unknown): string {
  return String(input ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .slice(0, 128);
}

export function isPlausiblePhone(input: string): boolean {
  return input.replace(/\D/g, "").length >= 7;
}

export function maskSecret(secret: string, visible = 4): string {
  if (!secret) return "";
  if (secret.length <= visible) return "•".repeat(secret.length);
  return "•".repeat(Math.max(4, secret.length - visible)) + secret.slice(-visible);
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const trimmedStart = raw.replace(/^[\u0000-\u0020]+/, "");
  if (/^[=+\-@\t\r]/.test(trimmedStart) || /^[\t\r]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

export function sanitizeSafeUrl(
  rawUrl: unknown,
  options: { allowDataImage?: boolean; allowDataPdf?: boolean; allowHttps?: boolean } = {}
): string {
  const { allowDataImage = true, allowDataPdf = true, allowHttps = true } = options;
  const s = String(rawUrl ?? "").trim();
  if (!s) return "";
  if (allowDataImage && /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(s)) {
    return s;
  }
  if (allowDataPdf && /^data:application\/pdf;base64,[A-Za-z0-9+/=\r\n]+$/i.test(s)) {
    return s;
  }
  if (allowHttps) {
    try {
      const parsed = new URL(s);
      if (parsed.protocol === "https:") return parsed.toString();
    } catch {
      return "";
    }
  }
  return "";
}

export function sanitizeFilename(raw: unknown, fallback = "document"): string {
  const clean = String(raw ?? fallback)
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^[._-]+/, "")
    .slice(0, 80);
  return clean || fallback;
}

export function isLocalDevHost(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
}

export function setSessionAuthToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {}
}

export function getSessionAuthToken(): string {
  try {
    return sessionStorage.getItem(SESSION_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function getSessionAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getSessionAuthToken();
  return {
    ...extra,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function isPasswordHashed(stored: unknown): boolean {
  if (typeof stored !== "string") return false;
  return stored.startsWith("scrypt$") || stored.startsWith("pbkdf2$");
}

export async function hashPasswordClient(plainPassword: string): Promise<string> {
  if (!plainPassword) return "";
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("WebCrypto API unavailable for password hashing.");
  }
  const iterations = 100000;
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = toHex(saltBytes);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(plainPassword),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: new TextEncoder().encode(saltHex), iterations, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return `pbkdf2$${iterations}$${saltHex}$${toHex(new Uint8Array(derived))}`;
}

export async function verifyPasswordClient(plainPassword: string, storedPassword: string): Promise<boolean> {
  if (!plainPassword || typeof storedPassword !== "string" || !storedPassword) return false;
  if (storedPassword.startsWith("pbkdf2$")) {
    const parts = storedPassword.split("$");
    if (parts.length !== 4 || typeof crypto === "undefined" || !crypto.subtle) return false;
    const iterations = Number(parts[1]);
    const salt = parts[2];
    const expected = fromHex(parts[3]);
    if (!Number.isInteger(iterations) || iterations < 10000 || !salt || !expected) return false;
    try {
      const keyMaterial = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(plainPassword),
        "PBKDF2",
        false,
        ["deriveBits"]
      );
      const derived = new Uint8Array(
        await crypto.subtle.deriveBits(
          { name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations, hash: "SHA-256" },
          keyMaterial,
          expected.length * 8
        )
      );
      if (derived.length !== expected.length) return false;
      let diff = 0;
      for (let i = 0; i < derived.length; i++) diff |= derived[i] ^ expected[i];
      return diff === 0;
    } catch {
      return false;
    }
  }
  if (storedPassword.startsWith("scrypt$")) {
    // scrypt hashes must be verified by the server (/api/auth/login)
    return false;
  }
  // Legacy plaintext fallback (constant-length XOR loop)
  if (plainPassword.length !== storedPassword.length) return false;
  let diff = 0;
  for (let i = 0; i < plainPassword.length; i++) {
    diff |= plainPassword.charCodeAt(i) ^ storedPassword.charCodeAt(i);
  }
  return diff === 0;
}
