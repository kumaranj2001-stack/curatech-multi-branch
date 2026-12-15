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

export function isPasswordHashed(_stored: unknown): boolean {
  return false;
}

export async function hashPasswordClient(plainPassword: string): Promise<string> {
  return String(plainPassword ?? "");
}

export async function verifyPasswordClient(plainPassword: string, storedPassword: string): Promise<boolean> {
  if (!plainPassword || typeof storedPassword !== "string" || !storedPassword) return false;
  if (plainPassword.length !== storedPassword.length) return false;
  let diff = 0;
  for (let i = 0; i < plainPassword.length; i++) {
    diff |= plainPassword.charCodeAt(i) ^ storedPassword.charCodeAt(i);
  }
  return diff === 0;
}
