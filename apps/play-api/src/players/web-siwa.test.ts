import { describe, expect, it } from "vitest";

import { packAppleSecret, verifyAppleToken } from "./apple";
import { base64url, sha256Hex } from "./ids";

describe("Apple multi-audience verification and secret packing", () => {
  it("accepts multiple Apple audiences (iOS App ID and Web Services ID)", async () => {
    const pair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "web-k1" };
    const enc = new TextEncoder();
    const rawNonce = "nonce-web-1";
    const nowSec = Math.floor(Date.UTC(2026, 11, 10) / 1000);
    const head = base64url(enc.encode(JSON.stringify({ alg: "RS256", kid: "web-k1" })));
    const pay = base64url(
      enc.encode(
        JSON.stringify({
          iss: "https://appleid.apple.com",
          aud: "com.conleychaos.play.web",
          sub: "apple-user-42",
          iat: nowSec - 10,
          exp: nowSec + 600,
          nonce: await sha256Hex(rawNonce),
        }),
      ),
    );
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, enc.encode(`${head}.${pay}`)));
    const token = `${head}.${pay}.${base64url(sig)}`;
    const fetcher = (async () => new Response(JSON.stringify({ keys: [jwk] }))) as typeof fetch;

    const claims = await verifyAppleToken(token, {
      clientId: ["com.conleychaos.play", "com.conleychaos.play.web"],
      nonce: rawNonce,
      nowSec,
      fetcher,
    });
    expect(claims).toMatchObject({ sub: "apple-user-42", aud: "com.conleychaos.play.web" });

    expect(packAppleSecret("rt-1", "com.conleychaos.play", "com.conleychaos.play")).toBe("rt-1");
    expect(packAppleSecret("rt-2", "com.conleychaos.play.web", "com.conleychaos.play")).toBe(
      JSON.stringify({ t: "rt-2", c: "com.conleychaos.play.web" }),
    );
  });
});
