/**
 * Central Server Configuration & Secrets Abstraction Layer
 * Keeps API keys and sensitive credentials securely encapsulated on the server.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Automatically load .env if available
function loadEnv() {
  const envPath = path.resolve(__dirname, "..", ".env");
  if (fs.existsSync(envPath)) {
    try {
      if (typeof process.loadEnvFile === "function") {
        process.loadEnvFile(envPath);
      } else {
        const content = fs.readFileSync(envPath, "utf8");
        for (const line of content.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const idx = trimmed.indexOf("=");
          if (idx !== -1) {
            const key = trimmed.slice(0, idx).trim();
            const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
            if (!process.env[key]) {
              process.env[key] = val;
            }
          }
        }
      }
    } catch (e) {
      console.warn("[Config] Notice: .env file auto-load skipped:", e.message);
    }
  }
}

loadEnv();

// Redact sensitive secrets in all logs or diagnostic endpoints
export function maskSecret(secret = "") {
  if (!secret || secret.length < 8) return "••••••••";
  return `${secret.slice(0, 4)}••••••••${secret.slice(-4)}`;
}

// Safely resolve Store ID from env or Vercel Blob RW token without ever exposing raw credentials
function resolveBlobStoreId() {
  const explicit = (process.env.BLOB_STORE_ID || "").trim().replace(/^["']|["']$/g, "");
  if (explicit) return explicit;
  const tok = (process.env.BLOB_READ_WRITE_TOKEN || "").trim().replace(/^["']|["']$/g, "");
  const match = tok.match(/^vercel_blob_rw_([A-Za-z0-9]+)_/);
  return match ? `store_${match[1]}` : "";
}

function resolveOpenRouterKey() {
  return (process.env.OPENROUTER_API_KEY || "").trim().replace(/^["']|["']$/g, "");
}

function resolveFirebaseSecrets() {
  return {
    apiKey: (process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || "").trim(),
    authDomain: (process.env.FIREBASE_AUTH_DOMAIN || process.env.VITE_FIREBASE_AUTH_DOMAIN || "").trim(),
    projectId: (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "").trim(),
    storageBucket: (process.env.FIREBASE_STORAGE_BUCKET || process.env.VITE_FIREBASE_STORAGE_BUCKET || "").trim(),
    messagingSenderId: (process.env.FIREBASE_MESSAGING_SENDER_ID || process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "").trim(),
    appId: (process.env.FIREBASE_APP_ID || process.env.VITE_FIREBASE_APP_ID || "").trim(),
  };
}

const resolvedBlobStoreId = resolveBlobStoreId();
const resolvedBlobToken = (process.env.BLOB_READ_WRITE_TOKEN || "").trim().replace(/^["']|["']$/g, "");
const resolvedOpenRouterKey = resolveOpenRouterKey();
const resolvedFirebase = resolveFirebaseSecrets();

// Keep OpenRouter & Vercel Blob raw secrets sealed inside server-only closures (excluded from JSON.stringify / Object.keys)
const _sealedSecrets = new WeakMap();

export function getSealedVercelBlobCredentials() {
  return _sealedSecrets.get(config.vercelBlob) || { storeId: "", token: "" };
}

export function getSealedOpenRouterKey() {
  return _sealedSecrets.get(config.openRouter)?.apiKey || "";
}

export function getSealedFirebaseConfig() {
  return resolvedFirebase;
}

export function getSafeIntegrationStatus() {
  return {
    openRouterConfigured: config.openRouter.isConfigured,
    vercelBlobConfigured: config.vercelBlob.isConfigured,
    firebaseConfigured: Boolean(resolvedFirebase.apiKey && resolvedFirebase.projectId),
  };
}

export const config = Object.freeze({
  port: parseInt(process.env.PORT || "3001", 10),
  openRouter: Object.freeze({
    isConfigured: Boolean(resolvedOpenRouterKey),
    maskedKey: resolvedOpenRouterKey ? maskSecret(resolvedOpenRouterKey) : "",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
  }),
  vercelBlob: Object.freeze({
    maskedStoreId: resolvedBlobStoreId ? maskSecret(resolvedBlobStoreId) : "",
    maskedToken: resolvedBlobToken ? maskSecret(resolvedBlobToken) : "",
    isConfigured: Boolean(resolvedBlobToken && resolvedBlobStoreId),
    apiEndpoint: "https://blob.vercel-storage.com",
  }),
  firebase: Object.freeze(resolvedFirebase),
});

_sealedSecrets.set(config.vercelBlob, Object.freeze({
  storeId: resolvedBlobStoreId,
  token: resolvedBlobToken,
}));

_sealedSecrets.set(config.openRouter, Object.freeze({
  apiKey: resolvedOpenRouterKey,
}));
