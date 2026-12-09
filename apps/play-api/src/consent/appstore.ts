/**
 * App Store Server Notifications V2 (consent design §1, D5; plan decisions
 * 28–30): re-exports the shared Apple JWS verifier (`src/apple/jws.ts`) and
 * keeps `readNotification`'s narrow return type for parent consent callers.
 */
import { APPLE_ROOTS, OID_SIGNING, OID_WWDR, parseCert, rawSignature, readAppStoreEvent, verifyChain, verifyJws, type Cert } from "../apple/jws";

export { APPLE_ROOTS, OID_SIGNING, OID_WWDR, parseCert, rawSignature, verifyChain, verifyJws, type Cert };

/**
 * A notification body (`{signedPayload}`): `rescind` with the app
 * transaction id for a verified `RESCIND_CONSENT` for this app, `ignored`
 * for any other verified notification, null when it doesn't verify.
 */
export async function readNotification(
  body: unknown,
  bundleId: string,
  roots: readonly string[],
  now: number,
): Promise<{ rescind: string } | { ignored: true } | null> {
  const event = await readAppStoreEvent(body, bundleId, roots, now);
  if (!event) return null;
  if ("rescind" in event) return event;
  return { ignored: true };
}
