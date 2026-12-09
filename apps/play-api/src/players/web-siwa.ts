/**
 * Zero-third-party-script Web Sign in with Apple (design §6.4):
 * 1. `GET /v1/auth/apple/web/start` sets an HMAC-signed short-lived cookie and redirects the
 *    browser to Apple's authorize endpoint with NO `scope` (so Apple asks for no email or name).
 * 2. `POST /v1/auth/apple/web/callback` receives Apple's `form_post`, verifies CSRF state and
 *    cookie signature, stores a 60-second single-use handoff in `LINKS`, clears the cookie, and
 *    redirects `303` to `/play/#siwa=<token>`.
 * 3. `POST /v1/auth/apple/web/finish` (authenticated with browser device token) consumes the
 *    single-use handoff and runs `signIn` so the raw Apple tokens never touch browser JS.
 */
import { webSiwaClientId, type Env } from "../env";
import { LINKS_NAME } from "../links/links";

import { signIn, type Result } from "./accounts";
import { base64url, sha256Hex } from "./ids";

import type { AppleProof } from "./apple";

const APPLE_AUTH_URL = "https://appleid.apple.com/auth/authorize";
const COOKIE_NAME = "pounce_siwa";
const STATE_TTL_MS = 10 * 60_000;
const HANDOFF_TTL_MS = 60_000;
const TOKEN_BYTES = 24;
const HANDOFF_RE = /^[A-Za-z0-9_-]{16,64}$/;
const encoder = new TextEncoder();

const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));

async function hmacSign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return base64url(new Uint8Array(sig));
}

async function hmacVerify(secret: string, data: string, sig: string): Promise<boolean> {
  const expected = await hmacSign(secret, data);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

type CookieState = { state: string; nonce: string; exp: number; ret: string };

function safeReturnPath(raw: string | null): string {
  if (!raw || !raw.startsWith("/play")) return "/play/";
  if (raw.startsWith("//") || raw.includes("\r") || raw.includes("\n")) return "/play/";
  return raw;
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function cookieAttrs(isHttps: boolean, maxAge: number): string {
  // Cross-site POST from appleid.apple.com requires SameSite=None; Secure on HTTPS.
  const sameSite = isHttps ? "SameSite=None; Secure" : "SameSite=Lax";
  return `Path=/v1/auth/apple/web; HttpOnly; ${sameSite}; Max-Age=${maxAge}`;
}

/** `GET /v1/auth/apple/web/start`: redirects the browser to Apple's authorize page. */
export async function startWebSiwa(request: Request, env: Env, now: number): Promise<Response> {
  const clientId = webSiwaClientId(env);
  const secret = env.TOKEN_SECRET;
  if (!clientId || !secret) return new Response(null, { status: 404 });

  const url = new URL(request.url);
  const ret = safeReturnPath(url.searchParams.get("return"));
  const state = randomToken();
  const nonce = randomToken();
  const payload = base64url(encoder.encode(JSON.stringify({ state, nonce, exp: now + STATE_TTL_MS, ret } satisfies CookieState)));
  const sig = await hmacSign(secret, payload);
  const cookieVal = `${payload}.${sig}`;
  const isHttps = url.protocol === "https:";
  const redirectUri = `${url.origin}/v1/auth/apple/web/callback`;

  const authUrl = new URL(APPLE_AUTH_URL);
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code id_token");
  authUrl.searchParams.set("response_mode", "form_post");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("nonce", await sha256Hex(nonce));
  // Deliberately NO `scope`: Apple asks for no email and no name.

  return new Response(null, {
    status: 302,
    headers: {
      location: authUrl.toString(),
      "set-cookie": `${COOKIE_NAME}=${cookieVal}; ${cookieAttrs(isHttps, Math.floor(STATE_TTL_MS / 1000))}`,
      "cache-control": "no-store",
    },
  });
}

function redirectError(origin: string, ret: string, err: string, isHttps: boolean): Response {
  return new Response(null, {
    status: 303,
    headers: {
      location: `${origin}${ret}#siwa_error=${encodeURIComponent(err)}`,
      "set-cookie": `${COOKIE_NAME}=; ${cookieAttrs(isHttps, 0)}`,
      "cache-control": "no-store",
    },
  });
}

/** `POST /v1/auth/apple/web/callback`: receives Apple's `form_post` and hands off a 60s token. */
export async function callbackWebSiwa(request: Request, env: Env, now: number): Promise<Response> {
  const clientId = webSiwaClientId(env);
  const secret = env.TOKEN_SECRET;
  if (!clientId || !secret) return new Response(null, { status: 404 });

  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const rawCookie = readCookie(request.headers.get("cookie"), COOKIE_NAME);
  if (!rawCookie) return redirectError(url.origin, "/play/", "expired", isHttps);

  const dot = rawCookie.indexOf(".");
  if (dot === -1) return redirectError(url.origin, "/play/", "bad_state", isHttps);
  const payload = rawCookie.slice(0, dot);
  const sig = rawCookie.slice(dot + 1);
  if (!(await hmacVerify(secret, payload, sig))) return redirectError(url.origin, "/play/", "bad_state", isHttps);

  let saved: CookieState;
  try {
    const bin = atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    saved = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as CookieState;
  } catch {
    return redirectError(url.origin, "/play/", "bad_state", isHttps);
  }
  const ret = safeReturnPath(saved.ret);
  if (saved.exp <= now) return redirectError(url.origin, ret, "expired", isHttps);

  const formText = await request.text();
  const form = new URLSearchParams(formText);
  if (form.get("error")) return redirectError(url.origin, ret, form.get("error") === "user_cancelled_authorize" ? "cancelled" : "failed", isHttps);

  const state = form.get("state");
  const idToken = form.get("id_token");
  const code = form.get("code");
  if (!state || state !== saved.state || !idToken) return redirectError(url.origin, ret, "bad_state", isHttps);

  const proof: AppleProof = {
    identityToken: idToken,
    nonce: saved.nonce,
    ...(code ? { authorizationCode: code } : {}),
  };
  const handoff = randomToken();
  await env.LINKS.get(env.LINKS.idFromName(LINKS_NAME)).put(`siwa:${handoff}`, {
    kind: "siwa",
    playerId: "",
    pounceId: JSON.stringify(proof),
    expires: now + HANDOFF_TTL_MS,
  });

  return new Response(null, {
    status: 303,
    headers: {
      location: `${url.origin}${ret}#siwa=${handoff}`,
      "set-cookie": `${COOKIE_NAME}=; ${cookieAttrs(isHttps, 0)}`,
      "cache-control": "no-store",
    },
  });
}

/**
 * `POST /v1/auth/apple/web/finish` (authenticated): consumes the 60s single-use handoff token
 * and completes `signIn` for `{ person: { id, key }, token }`.
 */
export async function finishWebSiwa(
  env: Env,
  deviceId: string,
  body: unknown,
  now: number,
  fetcher: typeof fetch,
): Promise<Result<{ playerId: string; outcome: "upgraded" | "merged" | "same"; account: boolean; profile: { name: string; cat: number } }>> {
  if (!webSiwaClientId(env)) return { status: 404, error: "not_found" };
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { status: 400, error: "bad_request" };
  const { token, person } = body as { token?: unknown; person?: unknown };
  if (typeof token !== "string" || !HANDOFF_RE.test(token)) return { status: 400, error: "bad_request" };
  const row = await env.LINKS.get(env.LINKS.idFromName(LINKS_NAME)).take(`siwa:${token}`, now);
  if (!row || row.kind !== "siwa") return { status: 401, error: "bad_proof" };
  let proof: AppleProof;
  try {
    proof = JSON.parse(row.pounceId) as AppleProof;
  } catch {
    return { status: 401, error: "bad_proof" };
  }
  return signIn(env, deviceId, "apple", { person, proof }, now, fetcher);
}
