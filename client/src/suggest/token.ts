import type { VoteTokenPayload } from "./types";

export function base64UrlDecode(input: string): string {
  let base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = base64.length % 4;
  if (pad) {
    base64 += "=".repeat(4 - pad);
  }
  if (typeof atob === "function") {
    // atob gives one char per byte: decode the bytes as UTF-8
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  const buf = (globalThis as unknown as { Buffer?: { from(s: string, enc: string): { toString(enc: string): string } } }).Buffer;
  if (buf) {
    return buf.from(base64, "base64").toString("utf-8");
  }
  return "";
}

export function parseVoteToken(token: string): VoteTokenPayload | null {
  if (typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  try {
    const jsonStr = base64UrlDecode(parts[0]);
    const payload = JSON.parse(jsonStr) as unknown;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;

    const record = payload as Record<string, unknown>;
    const product = record.product;
    const uid = record.uid;
    const exp = record.exp;

    if (typeof product !== "string" || !product.trim()) return null;
    if (typeof uid !== "string") return null;
    // the service accepts only a JSON number here
    if (typeof exp !== "number" || !Number.isFinite(exp)) return null;

    return { product: product.trim(), uid, exp };
  } catch {
    return null;
  }
}

export function isTokenExpired(
  payloadOrExp: VoteTokenPayload | number,
  nowSec: number = Date.now() / 1000
): boolean {
  const exp = typeof payloadOrExp === "number" ? payloadOrExp : payloadOrExp.exp;
  return exp <= nowSec;
}

function extractHashParam(hash: string, key: string): string | null {
  if (!hash) return null;
  const cleaned = hash.startsWith("#") ? hash.slice(1) : hash;
  const prefix = `${key}=`;
  for (const p of cleaned.split("&")) {
    if (p.startsWith(prefix)) {
      try {
        return decodeURIComponent(p.slice(prefix.length));
      } catch {
        return null; // malformed escape
      }
    }
  }
  return null;
}

export function extractHashToken(hash: string): string | null {
  return extractHashParam(hash, "suggest-token");
}

export function extractHashState(hash: string): string | null {
  return extractHashParam(hash, "suggest-state");
}

const STORAGE_PREFIX = "suggest-token-";
const STATE_STORAGE_PREFIX = "suggest-state-";
const STATE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function generateState(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => STATE_ALPHABET[b & 63]).join("");
}

/** Creates and stores a one-time CSRF state for a product's sign-in redirect; null if storage is unavailable. */
export function createSigninState(product: string): string | null {
  if (!product) return null;
  try {
    if (typeof sessionStorage === "undefined") return null;
    const state = generateState();
    sessionStorage.setItem(`${STATE_STORAGE_PREFIX}${product}`, state);
    return state;
  } catch {
    return null;
  }
}

/** Verifies the returned state against the stored one for product, deleting the stored state either way. */
export function consumeSigninState(product: string, state: string | null): boolean {
  if (!product) return false;
  const key = `${STATE_STORAGE_PREFIX}${product}`;
  try {
    if (typeof sessionStorage === "undefined") return false;
    const expected = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    return !!expected && state === expected;
  } catch {
    return false;
  }
}

/** The token from a sign-in return fragment, accepted only with the matching one-time state; null otherwise. */
export function acceptReturnedToken(
  hash: string,
  nowSec: number = Date.now() / 1000
): { product: string; token: string } | null {
  const token = extractHashToken(hash);
  const payload = token ? parseVoteToken(token) : null;
  if (!token || !payload) return null;
  if (!consumeSigninState(payload.product, extractHashState(hash))) return null;
  if (isTokenExpired(payload, nowSec)) return null;
  return { product: payload.product, token };
}

export function getStoredToken(product: string, nowSec: number = Date.now() / 1000): string | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${product}`);
    if (!raw) return null;
    const payload = parseVoteToken(raw);
    if (!payload || payload.product !== product || isTokenExpired(payload, nowSec)) {
      sessionStorage.removeItem(`${STORAGE_PREFIX}${product}`);
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

export function saveStoredToken(product: string, token: string): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(`${STORAGE_PREFIX}${product}`, token);
  } catch {
    // sessionStorage might be restricted or full
  }
}

export function removeStoredToken(product: string): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.removeItem(`${STORAGE_PREFIX}${product}`);
  } catch {
    // ignore
  }
}

/** The product's sign-in link with returnTo (and optional state) as query parameters; null unless voteUrl is an https URL. */
export function signinUrl(voteUrl: unknown, returnTo: string, state?: string | null): string | null {
  if (typeof voteUrl !== "string") return null;
  let url: URL;
  try {
    url = new URL(voteUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  url.searchParams.set("return", returnTo);
  if (state) url.searchParams.set("state", state);
  return url.toString();
}
