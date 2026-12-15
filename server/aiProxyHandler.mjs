import { config, getSealedOpenRouterKey } from "./config.mjs";
import { openRouterCircuitBreaker, retryWithBackoff, sanitizeInput } from "./securityMiddleware.mjs";

export const ALLOWED_AI_MODELS = new Set([
  "google/gemini-2.5-flash",
  "openai/gpt-4o-mini",
]);

/**
 * Encapsulated server-side OpenRouter chat completion proxy.
 * Keys remain sealed inside server/config.mjs and are never accepted from or returned to clients.
 */
export async function proxyOpenRouterChat(rawPayload = {}, originReferer = "") {
  const payload = sanitizeInput(rawPayload || {});
  const requestedModel = typeof payload.model === "string" ? payload.model.trim() : "google/gemini-2.5-flash";
  const model = ALLOWED_AI_MODELS.has(requestedModel) ? requestedModel : "google/gemini-2.5-flash";
  const rawMessages = Array.isArray(payload.messages) ? payload.messages : [];
  const allowedRoles = new Set(["system", "user", "assistant"]);
  const messages = rawMessages
    .slice(0, 20)
    .filter((m) => m && typeof m === "object" && allowedRoles.has(String(m.role || "")) && m.content !== undefined);
  const max_tokens = Math.min(Math.max(Number(payload.max_tokens) || 4000, 1), 8192);
  const temperature = Math.min(Math.max(Number(payload.temperature) || 0.1, 0), 1);

  if (messages.length === 0) {
    const err = new Error("At least one valid message is required.");
    err.statusCode = 400;
    throw err;
  }

  const effectiveKey = getSealedOpenRouterKey();
  if (!effectiveKey) {
    const err = new Error("Server document parser service is not configured.");
    err.statusCode = 503;
    throw err;
  }

  const referer =
    originReferer ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://curatech-multi-branch.vercel.app");

  return openRouterCircuitBreaker.execute(async () => {
    return retryWithBackoff(async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 45000);
      try {
        const resp = await fetch(config.openRouter.endpoint, {
          method: "POST",
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${effectiveKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": referer,
            "X-Title": "CuraTech Pharma Document Proxy",
          },
          body: JSON.stringify({ model, messages, max_tokens, temperature }),
        });
        if (!resp.ok) {
          throw new Error(`Parser upstream service returned HTTP ${resp.status}`);
        }
        return await resp.json();
      } finally {
        clearTimeout(timeout);
      }
    }, 3, 500);
  });
}
