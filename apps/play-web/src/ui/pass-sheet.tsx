import { useEffect, useState } from "preact/hooks";

import { closePassPrompt, useApp } from "../store/app";

import { Button, Sheet } from "./common";

/**
 * Shown when a web player hits a Pounce Pass gate (`402 pass_required` or WS `pass_required`).
 * Kittens see a plain non-commercial message; teens and adults can sign in with Apple (to sync an
 * iOS Pounce Pass) or open Pounce on the App Store.
 */
export function WebPassSheet() {
  const { people, pass, signedIn } = useApp();
  const [storeUrl, setStoreUrl] = useState<string | null>(null);
  const kitten = people.band === "kitten";

  useEffect(() => {
    if (kitten) return;
    fetch("/v1/app", { cache: "no-store" })
      .then((r) => r.json())
      .then((b: { storeUrl?: string }) => setStoreUrl(b.storeUrl ?? null))
      .catch(() => undefined);
  }, [kitten]);

  if (kitten) {
    return (
      <Sheet title="Pounce" onClose={closePassPrompt}>
        <div class="sheet-actions">
          <p class="fine">Ask a grown-up to start this game. You can still join any table someone invites you to and play Sniff every day.</p>
          <Button wide variant="violet" onClick={closePassPrompt}>
            OK
          </Button>
        </div>
      </Sheet>
    );
  }

  const returnTo = encodeURIComponent(location.pathname.startsWith("/play") ? location.pathname : "/play/");
  return (
    <Sheet title="Pounce Pass" onClose={closePassPrompt}>
      <div class="sheet-actions">
        <p class="fine">
          Your 14-day free trial ended. Get Pounce Pass in Pounce on iPhone or iPad, then sign in here — or join any table someone invites you to for free.
        </p>
        {pass?.webSignIn && !signedIn ? (
          <Button wide variant="ok" onClick={() => location.assign(`/v1/auth/apple/web/start?return=${returnTo}`)}>
            Sign in with Apple
          </Button>
        ) : null}
        {storeUrl ? (
          <a class="btn wide" href={storeUrl} target="_blank" rel="noopener">
            Get Pounce on the App Store
          </a>
        ) : null}
        <Button wide variant="violet" onClick={closePassPrompt}>
          Not now
        </Button>
        <p class="fine">
          <a href="/terms" target="_blank" rel="noopener">
            Terms
          </a>
          {" · "}
          <a href="/privacy" target="_blank" rel="noopener">
            Privacy
          </a>
        </p>
      </div>
    </Sheet>
  );
}

/** Concise Pounce Pass status text for web Settings. */
export function passStatusText(pass: { status: string; plan: string | null; trialEndsAt: number | null; familyShared: boolean }): string {
  switch (pass.status) {
    case "grandfathered":
      return "Early player · Lifetime";
    case "active": {
      const plan = pass.plan === "lifetime" ? "Lifetime" : pass.plan === "yearly" ? "Yearly" : "Monthly";
      return pass.familyShared ? `${plan} · Family Sharing` : plan;
    }
    case "grace":
      return "Check billing in Apple Settings";
    case "trial": {
      const days = Math.max(1, Math.ceil(((pass.trialEndsAt ?? Date.now()) - Date.now()) / 86_400_000));
      return `Free trial · ${days} ${days === 1 ? "day" : "days"} left`;
    }
    case "not_started":
      return "14-day free trial";
    default:
      return "Trial ended";
  }
}
