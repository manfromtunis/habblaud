import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  parseVoteToken,
  isTokenExpired,
  extractHashToken,
  extractHashState,
  createSigninState,
  consumeSigninState,
  acceptReturnedToken,
  getStoredToken,
  saveStoredToken,
  removeStoredToken,
  signinUrl,
} from "./token";

function b64url(str: string): string {
  const b64 = (globalThis as unknown as { Buffer: { from(s: string, e: string): { toString(e: string): string } } }).Buffer.from(str, "utf-8").toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("token parsing and validation", () => {
  it("parses a valid token payload", () => {
    const payload = { product: "alpha", uid: "u123", exp: 1700000000 };
    const token = `${b64url(JSON.stringify(payload))}.${b64url("fakesig")}`;
    const parsed = parseVoteToken(token);
    expect(parsed).toEqual(payload);
  });

  it("rejects a string exp, like the service", () => {
    const payload = { product: "beta", uid: "u456", exp: "1700000000" };
    expect(parseVoteToken(`${b64url(JSON.stringify(payload))}.sig`)).toBeNull();
  });

  it("decodes a UTF-8 payload", () => {
    const payload = { product: "café", uid: "ü1", exp: 1700000000 };
    expect(parseVoteToken(`${b64url(JSON.stringify(payload))}.sig`)).toEqual(payload);
  });

  it("returns null for malformed tokens", () => {
    expect(parseVoteToken("")).toBeNull();
    expect(parseVoteToken("nodotshere")).toBeNull();
    expect(parseVoteToken("a.b.c")).toBeNull();
    expect(parseVoteToken(".")).toBeNull();
    expect(parseVoteToken("badbase64!!!.sig")).toBeNull();
    expect(parseVoteToken(`${b64url("not json")}.sig`)).toBeNull();
    expect(parseVoteToken(`${b64url(JSON.stringify([]))}.sig`)).toBeNull();
    expect(parseVoteToken(`${b64url(JSON.stringify({ product: "", uid: "u1", exp: 123 }))}.sig`)).toBeNull();
    expect(parseVoteToken(`${b64url(JSON.stringify({ product: "p", uid: 123, exp: 123 }))}.sig`)).toBeNull();
    expect(parseVoteToken(`${b64url(JSON.stringify({ product: "p", uid: "u1", exp: "invalid" }))}.sig`)).toBeNull();
  });

  it("detects expired tokens", () => {
    const now = 1000;
    expect(isTokenExpired(999, now)).toBe(true);
    expect(isTokenExpired(1000, now)).toBe(true);
    expect(isTokenExpired(1001, now)).toBe(false);

    expect(isTokenExpired({ product: "p", uid: "u", exp: 999 }, now)).toBe(true);
    expect(isTokenExpired({ product: "p", uid: "u", exp: 1001 }, now)).toBe(false);
  });

  it("extracts token from URL hash", () => {
    expect(extractHashToken("#suggest-token=my-secret-token")).toBe("my-secret-token");
    expect(extractHashToken("suggest-token=my-secret-token")).toBe("my-secret-token");
    expect(extractHashToken("#foo=bar&suggest-token=token123&baz=1")).toBe("token123");
    expect(extractHashToken("#other-hash")).toBeNull();
    expect(extractHashToken("")).toBeNull();
  });
});

describe("sessionStorage token helpers", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    // @ts-expect-error mock sessionStorage
    globalThis.sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
  });

  it("saves, retrieves, and removes tokens", () => {
    const payload = { product: "alpha", uid: "u1", exp: 2000000000 };
    const token = `${b64url(JSON.stringify(payload))}.sig`;
    saveStoredToken("alpha", token);

    expect(getStoredToken("alpha", 1000000000)).toBe(token);
    expect(getStoredToken("beta", 1000000000)).toBeNull();

    removeStoredToken("alpha");
    expect(getStoredToken("alpha", 1000000000)).toBeNull();
  });

  it("drops expired stored tokens on retrieval", () => {
    const payload = { product: "alpha", uid: "u1", exp: 1000 };
    const token = `${b64url(JSON.stringify(payload))}.sig`;
    saveStoredToken("alpha", token);

    expect(getStoredToken("alpha", 2000)).toBeNull();
    expect(store.has("suggest-token-alpha")).toBe(false);
  });
});

describe("signinUrl", () => {
  const back = "https://office.example.com/";
  it("adds the return address to an https link", () => {
    expect(signinUrl("https://app.example.com/vote", back)).toBe(
      "https://app.example.com/vote?return=https%3A%2F%2Foffice.example.com%2F"
    );
  });
  it("keeps existing query and fragment in place", () => {
    expect(signinUrl("https://app.example.com/v?a=1#x", back)).toBe(
      "https://app.example.com/v?a=1&return=https%3A%2F%2Foffice.example.com%2F#x"
    );
  });
  it("adds state when provided and keeps return", () => {
    expect(signinUrl("https://app.example.com/vote", back, "state123")).toBe(
      "https://app.example.com/vote?return=https%3A%2F%2Foffice.example.com%2F&state=state123"
    );
    expect(signinUrl("https://app.example.com/v?a=1#x", back, "state123")).toBe(
      "https://app.example.com/v?a=1&return=https%3A%2F%2Foffice.example.com%2F&state=state123#x"
    );
  });
  it("refuses anything but an https URL", () => {
    for (const bad of ["javascript:alert(1)", "http://app.example.com/v", "data:text/html,x", "//app.example.com", "", 42, null, undefined]) {
      expect(signinUrl(bad, back)).toBeNull();
    }
  });
});

describe("extractHashToken", () => {
  it("returns null for a malformed escape instead of throwing", () => {
    expect(extractHashToken("#suggest-token=%E0%A4%A")).toBeNull();
  });
});

describe("extractHashState", () => {
  it("extracts suggest-state alongside suggest-token", () => {
    expect(extractHashState("#suggest-token=tok&suggest-state=abc123")).toBe("abc123");
    expect(extractHashState("#suggest-state=abc123&suggest-token=tok")).toBe("abc123");
    expect(extractHashState("#suggest-token=tok")).toBeNull();
    expect(extractHashState("")).toBeNull();
    expect(extractHashState("#suggest-state=%E0%A4%A")).toBeNull();
  });
});

describe("sign-in CSRF state", () => {
  const store = new Map<string, string>();
  const realStorage = globalThis.sessionStorage;
  afterEach(() => {
    globalThis.sessionStorage = realStorage;
  });
  beforeEach(() => {
    store.clear();
    // @ts-expect-error mock sessionStorage
    globalThis.sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
  });

  it("creates a 32-char URL-safe state and accepts a matching return", () => {
    const state = createSigninState("alpha");
    expect(state).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(store.get("suggest-state-alpha")).toBe(state);

    const hash = `#suggest-token=${b64url(JSON.stringify({ product: "alpha", uid: "u1", exp: 2000000000 }))}.sig&suggest-state=${state}`;
    const token = extractHashToken(hash);
    const payload = token ? parseVoteToken(token) : null;
    expect(payload?.product).toBe("alpha");
    expect(consumeSigninState(payload!.product, extractHashState(hash))).toBe(true);
  });

  it("rejects missing state and deletes stored state", () => {
    createSigninState("alpha");
    expect(consumeSigninState("alpha", null)).toBe(false);
    expect(store.has("suggest-state-alpha")).toBe(false);
  });

  it("rejects empty state and deletes stored state", () => {
    createSigninState("alpha");
    expect(consumeSigninState("alpha", "")).toBe(false);
    expect(store.has("suggest-state-alpha")).toBe(false);
  });

  it("rejects wrong state and deletes stored state", () => {
    createSigninState("alpha");
    expect(consumeSigninState("alpha", "wrong-state")).toBe(false);
    expect(store.has("suggest-state-alpha")).toBe(false);
  });

  it("consumes state on first use so a second use rejects", () => {
    const state = createSigninState("alpha");
    expect(consumeSigninState("alpha", state)).toBe(true);
    expect(store.has("suggest-state-alpha")).toBe(false);
    expect(consumeSigninState("alpha", state)).toBe(false);
  });

  it("does not let a state for product A accept a token for product B", () => {
    const stateA = createSigninState("alpha");
    const tokenB = `${b64url(JSON.stringify({ product: "beta", uid: "u1", exp: 2000000000 }))}.sig`;
    const payloadB = parseVoteToken(tokenB);
    expect(payloadB?.product).toBe("beta");

    expect(consumeSigninState(payloadB!.product, stateA)).toBe(false);
    // product A's state remains isolated
    expect(consumeSigninState("alpha", stateA)).toBe(true);
  });

  it("rejects and never crashes when sessionStorage throws (private mode)", () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    // @ts-expect-error mock throwing sessionStorage
    globalThis.sessionStorage = throwingStorage;

    expect(createSigninState("alpha")).toBeNull();
    expect(consumeSigninState("alpha", "some-state")).toBe(false);
  });

  describe("acceptReturnedToken", () => {
    const tok = (product: string, exp = 2_000_000_000) =>
      `${b64url(JSON.stringify({ product, uid: "u1", exp }))}.${b64url("sig")}`;
    const hash = (token: string, state?: string | null) =>
      `#suggest-token=${encodeURIComponent(token)}` + (state ? `&suggest-state=${state}` : "");

    it("accepts a token with the matching state, once", () => {
      const state = createSigninState("alpha");
      const token = tok("alpha");
      expect(acceptReturnedToken(hash(token, state), 1000)).toEqual({ product: "alpha", token });
      expect(acceptReturnedToken(hash(token, state), 1000)).toBeNull();
    });

    it("rejects a token with no state, a wrong state, or another product's state", () => {
      createSigninState("alpha");
      expect(acceptReturnedToken(hash(tok("alpha")), 1000)).toBeNull();
      createSigninState("alpha");
      expect(acceptReturnedToken(hash(tok("alpha"), "x".repeat(32)), 1000)).toBeNull();
      createSigninState("alpha");
      const betaState = createSigninState("beta");
      expect(acceptReturnedToken(hash(tok("alpha"), betaState), 1000)).toBeNull();
    });

    it("rejects an expired token and a malformed one", () => {
      const state = createSigninState("alpha");
      expect(acceptReturnedToken(hash(tok("alpha", 500), state), 1000)).toBeNull();
      expect(store.has("suggest-state-alpha")).toBe(false);
      expect(acceptReturnedToken("#suggest-token=garbage&suggest-state=abc", 1000)).toBeNull();
    });
  });
});
