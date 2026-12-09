# Pounce Pass: Monetization Design

**Status:** Ready for review
**Date:** 2026-12-07 (updated 2026-12-08 after builder check)
**Target release:** Pounce 1.5 (iOS, iPadOS, server, web)

---

## 1. Intent and why

Pounce is live on iPhone, iPad, Apple TV, and the web with five multiplayer games (Cat Tower, Tuna Tiles, Birdwatch, Toy Tumble, Purrtrait) and the Daily Dish (four daily puzzles). JD wants to begin spending money on paid advertising (starting with Apple Search Ads) and needs real monetization in place first so ad spend has a path to pay for itself. **(JD)**

The product and ethical bar is non-negotiable: **no tricky tactics.** No third-party ads, no tracking SDKs, no virtual coins or energy timers, no streak-repair penalties, no hidden auto-renewing credit-card traps, and no paywalls on invited guests or kids under 13. Players should be able to try every game before paying, because a family might fall in love with Purrtrait or Birdwatch even if Cat Tower isn't their favorite. **(JD)**

---

## 2. Goals, non-goals, anti-goals

### Goals
- **Full-access 14-day free trial, no credit card upfront.** New players get all five games (including solo Practice vs. House Cat), TV hosting, and all four Daily Dish puzzles for 14 days, starting only when they first host a table, start a new-game Pounce/Invite, or play a gated Daily Dish puzzle (not on download, not on Sniff, and not when joining someone else's invite). **(JD)**
- **Guests always play free.** Anyone who joins a table via invite link, room code, or TV QR code plays the whole game for free on iPhone, iPad, or the web. **(JD)**
- **Fair free tier after the trial.** When the 14-day trial ends, joining any invite, finishing any table already in progress, nudging an existing shared table, and playing today's **Sniff** puzzle stay free forever. Everything else — starting new tables (any of the five games, Practice vs. House Cat, new-game Pounces/Invites, TV hosting) and playing Nine Lives, Cat Nap, Box Fort, or the Daily Dish family board — requires **Pounce Pass**. **(JD)**
- **Clear household pricing with Apple Family Sharing.**
  - Monthly: **\$3.99 / month**
  - Yearly: **\$39.99 / year**
  - Lifetime: **\$79.99 once**
  - Apple Family Sharing enabled on all three so one pass covers up to 6 people in the family. **(JD)**
- **Grandfather existing players.** Everyone who installed Pounce before Pounce 1.5 goes live keeps full access for life, for free, even across reinstalls. **(JD)**
- **Tester / giveaway promo codes.** JD can hand out free codes to testers, friends, and reviewers using Apple's native Offer Codes (for both subscriptions and Lifetime) without risking an App Store Guideline 3.1.1 rejection. **(JD)**
- **Web Sign in with Apple included in v1.** iOS pass holders can sign in with Apple on `play.conleychaos.com/play` to host tables and play the full Daily Dish in a browser too. **(JD)**
- **Teens (13–17) allowed to request purchases; full US state-law compliance.** Teens can view `PassSheet` and initiate purchases through Apple's native **Ask to Buy** (`.pending`), and 1.5 implements the required Texas / Utah / Louisiana `SignificantChangeGate` flow for existing users upgrading to 1.5. Children under 13 (`kitten`) never see commercial UI, prices, or code-redemption UI. **(JD)**
- **Funnel visibility for ads.** First-party D1 funnel (`docs/funnel.md`) tracks trial starts, pass sheet views, and purchases (separated between production and sandbox) with zero third-party SDKs.

### Non-goals (v1) **(call)**
- Web checkout (Stripe / Paddle / web subscriptions) or Android billing. Web guests play free; iOS pass holders signed in with Apple can host on the web; expired web-only hosts without an iOS pass are prompted to get Pounce Pass in the iOS app and sign in.
- In-app purchases on Apple TV (`PounceTV`). Apple TV stays zero-sign-in and accountless; passes are checked on the phones seated at the TV table.
- Cosmetic packs, tip jars, per-game a la carte unlocks, or StoreKit introductory billing trials (since the 14-day trial requires no payment method).
- Custom server-side coupon codes typed inside the app (explicitly rejected by Apple under Guideline 3.1.1).

### Anti-goals
- Any dark pattern: credit-card-required trials, countdown timers, fake discounts, "are you sure you want to lose your streak?" guilting, or recurring modals during the first 11 days of a trial. **(JD)**
- Paywalling an invited friend or family member who scanned a TV QR code or tapped an invite link. **(JD)**
- Locking someone out of finishing a table that is already in progress, or breaking a Pounce link that was sent before expiry.
- Showing any purchase prompt, price, or external link to a child under 13 (`ageBand === "kitten"`).
- Adding RevenueCat, Meta SDK, Firebase, or any other third-party SDK or external tracking script that breaks Pounce's *"No ads. No tracking. No third-party SDKs."* promise.

---

## 3. Approaches considered

1. **Approach 1: Native StoreKit 2 + server-verified pass + Web Sign in with Apple (Picked by JD).**
   - iOS uses native StoreKit 2 (`Product`, `Transaction.currentEntitlements`, `Transaction.updates`, `AppTransaction.shared`, `.offerCodeRedemption`).
   - `apps/play-api` reuses the existing Apple Root CA - G3 JWS verifier (`apps/play-api/src/consent/appstore.ts`) and `POST /v1/appstore/notifications` webhook to verify transactions and sync status across devices, TVs, and web.
   - `apps/play-web` adds zero-third-party-script Sign in with Apple (OAuth `form_post` redirect via `play-api`) so iOS pass holders can host on the web too.
   - Trade-off: Touches server, iOS, and web, and doesn't collect payment from Android/web-only users in v1, but preserves zero third-party SDKs, prevents reinstall trial resets, works across TV and web, and feeds conversion metrics directly into D1.
2. **Approach 2: iOS client-only StoreKit 2 (Rejected).**
   - Simpler backend, but deleting/reinstalling resets the 14-day trial, TV/web hosting cannot honor or enforce the pass, and the first-party D1 funnel cannot measure trial-to-paid conversion for ad spend.
3. **Approach 3: StoreKit 2 + Stripe web checkout from Day 1 (Rejected for v1).**
   - Monetizes Android/web-only hosts immediately, but adds sales tax, billing support, and App Review external-purchase complexity before iOS paid ads are even validated. Can be layered on later cleanly because the server's pass entitlement model is provider-agnostic.

---

## 4. Products, pricing, and promo codes

### 4.1 App Store Connect products **(JD + call on IDs)**

Bundle ID: `com.conleychaos.play`. Subscription Group: `Pounce Pass`.

| Product ID | Type | Price (US) | Apple Family Sharing |
| --- | --- | --- | --- |
| `com.conleychaos.play.pass.monthly` | Auto-Renewable Subscription (1 month) | \$3.99 / mo | **On** |
| `com.conleychaos.play.pass.yearly` | Auto-Renewable Subscription (1 year) | \$39.99 / yr | **On** |
| `com.conleychaos.play.pass.lifetime` | Non-Consumable | \$79.99 once | **On** |

Notes:
- **Apple Family Sharing is one-way** in App Store Connect (cannot be turned off once enabled). Confirm it is enabled on all three products before first submission.
- **App Store Small Business Program:** Confirm Conley Chaos LLC is enrolled before launch so Apple's commission is **15%** (not 30%) from day one on both subscriptions and Lifetime.
- **No StoreKit introductory offer** is configured on Monthly/Yearly in v1, because the 14-day free trial is card-free and handled by Pounce itself. **(call)**

### 4.2 Promo codes for testers and giveaways

Apple rejects custom in-app coupon text boxes under Guideline 3.1.1. Instead, Pounce uses **Apple Offer Codes**, which Apple supports for **both auto-renewable subscriptions and non-consumable (Lifetime) IAPs**:
- In App Store Connect, JD creates **custom Offer Codes** (e.g., `TESTER2026`) or **one-time codes** for a free Lifetime unlock (`com.conleychaos.play.pass.lifetime`, \$0.00) or free subscription periods on Monthly/Yearly.
- Testers redeem codes either by:
  1. Tapping a direct Apple link (`https://apps.apple.com/redeem?ctx=offercodes&id=6829560061&code=...`), or
  2. Tapping **Redeem code** in Pounce's Settings or Pass sheet, which opens Apple's native system sheet (`.offerCodeRedemption(isPresented:)`).
- StoreKit delivers the redeemed entitlement through `Transaction.updates` and `Transaction.currentEntitlements` identically to a paid purchase, including Apple Family Sharing.
- On **TestFlight**, all three products are also automatically free in StoreKit's sandbox environment.

---

## 5. Access rules and state machine

### 5.1 Pass states

Every device (and every signed-in `Player` account) resolves to one effective state:

| State | Meaning | Can host tables & play full Daily Dish? |
| --- | --- | --- |
| `grandfathered` | Installed Pounce before 1.5 went live (verified by server creation time before `PASS_CUTOFF_AT` or Production Apple `AppTransaction`). | **Yes (forever)** |
| `active` | Has a verified, non-revoked Lifetime transaction or non-expired Monthly/Yearly subscription (direct or Family Shared). | **Yes** |
| `grace` | Subscription is in Apple's billing grace period (`expiresAt` passed, Apple billing retry active). | **Yes** (Settings shows a calm notice to check Apple billing) |
| `trial` | `trialStartedAt` is set and `now < trialStartedAt + 14 days`. | **Yes** |
| `not_started` | New player who has not yet taken a gated action (e.g. only joined friends' tables as a guest or played Sniff). | **Yes** (the first gated action starts their 14-day trial and succeeds immediately) |
| `expired` | `trialStartedAt` is more than 14 days ago and no `active`, `grace`, or `grandfathered` entitlement applies. | **No** (free tier only) |

Resolution precedence when combining device state + signed-in account state (or merging a guest into a signed-in account):
`grandfathered` > `active` (Lifetime > Yearly > Monthly, latest `expiresAt`) > `grace` > `trial` (earliest `trialStartedAt` wins across devices of the same account so signing into a second device doesn't reset a trial) > `not_started` > `expired`. **(call)**

### 5.2 Trial start trigger (14 days = `1_209_600_000` ms)

A player's 14-day trial starts automatically — with zero prompt and no card — on the **first** gated action they initiate:
1. Creating a table from a phone or browser (`POST /v1/rooms` without `screen: true`, including Practice vs. House Cat),
2. Sending a new-game Pounce or Home Invite (`POST /v1/pounces` where `target` is `"new"` or `"pick"`),
3. Starting a TV-created table (`{ t: "start" }`) when no seated player already holds `grandfathered`, `active`, `grace`, or an already-started `trial` (starts **the host's** trial only — never a seated guest's),
4. Starting a gated Daily Dish run (`POST /v1/daily/{game}/start` where `game` is `nine-lives`, `cat-nap`, or `box-fort`).

**Never starts a trial:** downloading the app, joining someone else's table as a guest (by link, code, or TV QR), playing **Sniff**, or nudging an existing shared table. **(call)**

### 5.3 What is gated vs. always free

When `PASS` is `"on"`, the client is `1.5+` (or web), and the caller's resolved state is `expired`:

| Action | Allowed when `expired`? | Server behavior when blocked |
| --- | --- | --- |
| Join any table by link, code, or TV QR (iOS or web) | **Always allowed** | — |
| Play moves & finish any in-progress table | **Always allowed** | — |
| Answer an existing Pounce link (`answerPounce`) | **Always allowed** (honors links sent before expiry) | — |
| Nudge / Pounce an existing shared table (`POST /v1/pounces` with `target: { table }`) | **Always allowed** | — |
| Play today's **Sniff** (`POST /v1/daily/sniff/start`, moves, hint, giveup) | **Always allowed** | — |
| Read own Daily Dish stats (`GET /v1/daily/stats`) | **Always allowed** | — |
| TV creates a lobby room (`POST /v1/rooms` with `screen: true`) | **Always allowed** | — |
| Create a new table from phone/web (`POST /v1/rooms`, non-screen — includes Practice vs. House Cat) | **Blocked** | HTTP `402` `{ "error": "pass_required", "trialEndedAt": <ms> }` |
| Send a new-game Pounce or Home Invite (`POST /v1/pounces` with `target: "new"` or `"pick"`) | **Blocked** | HTTP `402` `{ "error": "pass_required", "trialEndedAt": <ms> }` |
| Start a TV-created table (`{ t: "start" }`) | Allowed if: (a) the **host** is `grandfathered` / `active` / `grace` / `trial` / `not_started` (if `not_started`, starts the host's trial), **OR** (b) any **other seated human player** is `grandfathered` / `active` / `grace` / already-active `trial`. **A seated guest's `not_started` state NEVER unlocks an expired host's table and NEVER burns the guest's trial.** Otherwise **Blocked**. | WS `{ "t": "error", "code": "pass_required" }` |
| Play Again (`{ t: "rematch" }`) | Allowed if: (a) the **requester** is `grandfathered` / `active` / `grace` / `trial` / `not_started` (if `not_started`, starts the requester's trial), **OR** (b) the **room's current host** (or on a TV table, any seated human player) is `grandfathered` / `active` / `grace` / already-active `trial`. Otherwise **Blocked**. | WS `{ "t": "error", "code": "pass_required" }` |
| Start **Nine Lives**, **Cat Nap**, or **Box Fort** (`POST /v1/daily/{game}/start`) | **Blocked** | HTTP `402` `{ "error": "pass_required", "trialEndedAt": <ms> }` |
| Daily Dish family board (`GET /v1/daily/board`, `/board/ws`, TV board link) | **Partial / gated (call):** `GET /v1/daily/board` returns HTTP `200` with `locked: true`, the caller's own Sniff run/result (so the Dish screen renders cleanly), and empty family rows for other players & other puzzles; `GET /v1/daily/board/ws` (phone) and `POST /v1/screens/link` with `board: true` return `402` `{ "error": "pass_required" }` (plus header `X-Pounce-Error: pass_required`). | See left |

**Pass-and-play on one phone:** All people seated on the same phone share that device's pass state (`DeviceIndex`).

### 5.4 Grandfathering existing players (1.0–1.4, including 1.4 installs during App Review)

Three safeguards guarantee no pre-1.5 player is ever wrongly gated or receives an unhandled `402`:
1. **Version shield on `402`:** The server **never** returns `402` / `pass_required` to an iOS/tvOS app whose `X-Pounce-App` version is `< 1.5` (including 1.0–1.4). Those apps have no `PassSheet` and can never break. **(call)**
2. **Server-side device/player record:**
   - Every new `DeviceIndex` minted by `POST /v1/devices` records `created_at` (epoch ms) in its SQLite `meta` table.
   - Any existing `DeviceIndex` that already has rows (`people`, `tables`, `age_band`, `apns_token`, `account`) and **no `created_at`**, or whose `created_at < PASS_CUTOFF_MS`, is permanently `grandfathered = true`.
   - `PASS_CUTOFF_AT` is updated to the exact UTC timestamp when 1.5 goes live on the App Store (in the release-live PR alongside `APP_LATEST = "1.5"`), so anyone who downloads 1.4 *during* App Review is also grandfathered. **(call)**
3. **Cryptographic Apple `AppTransaction` check (Production only):**
   - On iOS, `AppTransaction.shared` returns a signed Apple JWS (`jwsRepresentation`) containing `originalPurchaseDate`, `originalAppVersion` (the `CFBundleVersion` of the first version that Apple ID downloaded), and `environment`.
   - When `environment === "Production"` and either `originalPurchaseDate < PASS_CUTOFF_MS` or `originalAppVersion < PASS_CUTOFF_BUILD` (the first 1.5 App Store build number), `POST /v1/pass/sync` marks the device and signed-in account `grandfathered = true`.
   - **Never grandfather from a `"Sandbox"` `AppTransaction`**, because Sandbox always reports synthetic `originalAppVersion: "1.0"` — App Review's sandbox tester must get the normal new-user trial/purchase experience! **(call)**

### 5.5 Minors (`kitten` under 13, `teen` 13–17) and US state laws **(JD + call)**

Pounce uses `AgeBand` (`kitten` <13, `teen` 13–17, `adult` 18+) from `DeclaredAgeRange` (`apps/play-ios/PounceKit/Sources/PounceKit/Account/Age.swift`).

- **`AgeLimits.offersPass`:** `true` for `.teen` and `.adult`; `false` for `.kitten` and `nil` (matches `signInOffered`, `uploadsPushToken`, `typedNames`, `sharesLinks` in `Age.swift`).
- **Kittens (`ageBand === "kitten"` or unknown):**
  - Never see `PassSheet`, `Pounce Pass` in Settings, the late-trial Home bar, prices, Buy, Restore, or Redeem Code.
  - Never send `pass_sheet_shown` to the funnel.
  - StoreKit 2 still silently syncs `Transaction.currentEntitlements` on launch so an adult's Apple Family Sharing pass unlocks the kitten's device automatically.
  - If a kitten's trial expires without Family Sharing, Sniff and joining family tables stay free; tapping a gated game/puzzle shows a plain non-commercial card: *"Ask a grown-up to start this game."* (No prices, no buy button, no links.)
  - `/privacy/kitten-notice` is unchanged: children under 13 cannot initiate purchases and no new personal information is collected from them.
- **Teens (`ageBand === "teen"`):**
  - Can view `PassSheet`, Settings `Pounce Pass`, and tap Buy/Continue.
  - On-device purchases use Apple's native **Ask to Buy** (StoreKit 2 returns `.pending`, and `PassSheet` shows a calm *"Ask sent — Pounce unlocks as soon as a parent approves."* state; `Transaction.updates` unlocks automatically when approved).
  - Also receive silent Apple Family Sharing if a parent already bought Pounce Pass.
  - **No nagging:** Teens never receive purchase push notifications. The late-trial Home line (Days 12–14) is a single factual status line, dismissible for the day.
- **US state app-store age laws (TX SB 2420 / UT SB 142 / LA Act 481 — `SignificantChangeGate`):**
  - Adding In-App Purchases and collecting `Purchase History` is a statutory "significant change" for existing users upgrading from pre-1.5 to 1.5.
  - Add **`PassSignificantChange`** (`changeId = "pounce-pass-2026-12"`) in `apps/play-ios/Pounce/App/SignificantChangeGate.swift`, following the exact pattern of `SignificantChangeGate` (`accounts-2026-11`) and `KittenPushChange` (`kitten-push-2026-11`):
    - **New installs of 1.5:** Agreed at download (`SignificantChange.action` returns `.none`).
    - **Existing users upgrading from pre-1.5** in a regulated state (`AgeRangeService.shared.requiredRegulatoryFeatures`):
      - **Existing adults:** Apple's one-time `showSignificantUpdateAcknowledgment` notice.
      - **Existing minors (`teen` and `kitten`):** `PermissionKit` `AskCenter` parent approval (`SignificantAppUpdateTopic` with its own stored `questionKey` so its listener stays independent of `accounts-2026-11` and `kitten-push-2026-11`).
      - Update description: *"Pounce now offers Pounce Pass, an optional family pass and subscription to host games and play all four Daily Dish puzzles. Existing players keep free lifetime access."*
      - While approval is owed or pending (`model.passHeldForApproval`), `PassSheet`, purchase UI, and `POST /v1/pass/sync` (outside silent grandfathering) stay held — and play itself never waits (existing pre-1.5 users are grandfathered anyway).

---

## 6. Server architecture (`apps/play-api`)

### 6.1 Feature flags (`wrangler.jsonc`)

- `PASS`: `"off"` | `"on"`.
  - While `"off"`, no route returns `402` / `pass_required`, `GET /v1/pass` returns `{ enabled: false, status: "active", ... }`, and clients hide Pass UI.
  - Before submitting 1.5 to App Review, set `PASS: "on"` and `PASS_CUTOFF_BUILD` to the 1.5 App Store build number (and `PASS_CUTOFF_AT` to the submission timestamp, then bump `PASS_CUTOFF_AT` to the release-live timestamp once 1.5 hits the App Store). Combined with the `< 1.5` version shield (§5.4), zero 1.0–1.4 users see any gate while App Review on 1.5 tests the full flow immediately.
- `PASS_CUTOFF_AT`: ISO-8601 UTC timestamp (`PASS_CUTOFF_MS`).
- `PASS_CUTOFF_BUILD`: first 1.5 `CFBundleVersion` string (for Production `AppTransaction.originalAppVersion` comparison).
- `SIWA_WEB_CLIENT_ID`: `"com.conleychaos.play.web"` (Services ID for Web Sign in with Apple; empty disables web sign-in).

### 6.2 Shared Apple JWS verifier (`apps/play-api/src/apple/jws.ts`)

Extract `verifyJws`, `APPLE_ROOTS`, `verifyChain`, `parseCert`, and `OID_*` from `apps/play-api/src/consent/appstore.ts` into `apps/play-api/src/apple/jws.ts` so parent consent (`RESCIND_CONSENT`) and Pounce Pass share the exact same pinned `APPLE_ROOT_CA_G3` certificate chain verification.

Add typed parsers for:
- **`JWSTransaction` (`signedTransactionInfo`):** verifies JWS, checks `bundleId === "com.conleychaos.play"`, `productId` in the 3 known SKUs, extracts `originalTransactionId`, `transactionId`, `productId`, `purchaseDate`, `expiresDate`, `revocationDate`, `inAppOwnershipType` (`"PURCHASED"` | `"FAMILY_SHARED"`), `environment` (`"Production"` | `"Sandbox"`), `offerType` / `offerIdentifier`.
- **`JWSRenewalInfo` (`signedRenewalInfo`):** verifies JWS, extracts `autoRenewStatus`, `gracePeriodExpiresDate`, `expirationIntent`.
- **`AppTransaction` (`signedAppTransactionInfo`):** verifies JWS, checks `bundleId === "com.conleychaos.play"`, extracts `appTransactionId`, `originalPurchaseDate`, `originalAppVersion`, `environment`.

**Sandbox handling:** Both `POST /v1/pass/sync` and `POST /v1/appstore/notifications` accept `"Production"` and `"Sandbox"` JWS signed by Apple's pinned root CA (required so App Review can test IAPs in Sandbox on production-signed binaries), while recording `environment` so Sandbox activity is separated from production metrics in D1. **(call)**

### 6.3 Durable Object storage and `DELETE /v1/me`

1. **`DeviceIndex` (`DEVICES`)** — new keys in existing `meta` table:
   - `created_at`: epoch ms set on `POST /v1/devices`; absent on pre-existing devices with data → treated as `grandfathered`.
   - `pass`: JSON `{ grandfathered: boolean, trialStartedAt: number | null, entitlement: Entitlement | null }`:
     ```ts
     type PassPlan = "monthly" | "yearly" | "lifetime";
     type Entitlement = {
       originalTransactionId: string;
       productId: string;
       plan: PassPlan;
       environment: "Production" | "Sandbox";
       familyShared: boolean;
       purchasedAt: number;
       expiresAt: number | null; // null for lifetime
       graceUntil: number | null;
       revokedAt: number | null;
       autoRenew: boolean | null;
       updatedAt: number;
     };
     ```
2. **`Player` (`PLAYERS`)** — new `pass` meta key on the signed-in account's `Player` DO, synced whenever a signed-in device calls `POST /v1/pass/sync` or starts a trial, and preserved across `mergeInto` and `export`.
   - **`IdentityRow` update (`players/player.ts`):** Add optional `clientId?: string` on Apple identity rows (defaulting to `SIWA_CLIENT_ID` when absent) so `revokeAppleToken` during `DELETE /v1/me` uses the exact `clientId` (`com.conleychaos.play` vs. `com.conleychaos.play.web`) that originally issued the refresh token!
3. **New DO: `PassTransactions` (`PASS_TX`, migration `v9`)** — one instance per `originalTransactionId`:
   - SQLite table `owners (kind TEXT, id TEXT, PRIMARY KEY (kind, id))` (`kind` is `"device"` or `"player"`).
   - `meta` table storing the latest verified `Entitlement`.
   - On App Store Server Notifications V2, the Worker updates `PASS_TX` and fans out the updated `Entitlement` to every registered `DeviceIndex` and `Player` DO.
4. **`DELETE /v1/me` ("Delete my data") behavior (call):**
   - Erases `Player.pass`, clears `DeviceIndex.pass.entitlement`, and removes owner rows from `PassTransactions` (deleting all purchase records).
   - Retains only the non-personal `created_at` and `trialStartedAt` timestamps on the anonymous `DeviceIndex` (disclosed in `/privacy` and `docs/privacy/retention-policy.md`, matching the existing 1-year funnel retention) so tapping *Delete my data* cannot loop infinite 14-day trials. Early iOS players also automatically recover `grandfathered` via `AppTransaction.shared` if they delete data.

### 6.4 HTTP and WebSocket API

#### `GET /v1/pass` (authenticated)
Returns current pass state for the calling device (merged with its signed-in account, if any):
```json
{
  "enabled": true,
  "status": "trial",
  "plan": null,
  "grandfathered": false,
  "familyShared": false,
  "trialStartedAt": 1765152000000,
  "trialEndsAt": 1766361600000,
  "expiresAt": null,
  "autoRenew": null
}
```

#### `POST /v1/pass/sync` (authenticated)
Body: `{ "appTransaction"?: "<JWS>", "transactions"?: ["<JWS>", ...] }` (max 10 transactions, 64 KB cap, rate-limited 30/hr per device via `LIMITS`).
- Verifies `appTransaction` (Production only for grandfathering).
- Verifies every JWS in `transactions`, picks the strongest valid non-revoked entitlement, writes to `PassTransactions`, `DeviceIndex`, and signed-in `Player`.
- If `transactions` is explicitly `[]` and the device previously held a `familyShared` entitlement not present in the list, clears that stale `familyShared` entitlement on that device.
- Records `pass_purchased` (Production) or `pass_sandbox_purchased` (Sandbox) in D1 funnel on first verified entitlement for a device.
- Returns the updated `GET /v1/pass` JSON (`200`).

#### `POST /v1/appstore/notifications` (public, Apple-signed)
Extends `apps/play-api/src/index.ts:686`:
- Verifies outer `signedPayload` JWS with `APPLE_ROOTS`.
- Keeps `RESCIND_CONSENT` routed to parent consent unchanged.
- Handles `SUBSCRIBED`, `DID_RENEW`, `EXPIRED`, `DID_FAIL_TO_RENEW`, `GRACE_PERIOD_EXPIRED`, `DID_CHANGE_RENEWAL_STATUS`, `DID_CHANGE_RENEWAL_INFO`, `OFFER_REDEEMED`, `ONE_TIME_CHARGE`, `REFUND`, `REVOKE`: verifies `data.signedTransactionInfo` (and `data.signedRenewalInfo` if present), updates `PASS_TX`, fans out to `owners`, and records `pass_renewed` / `pass_expired` in D1 when applicable.
- Returns `200` for any verified notification (including unknown `originalTransactionId`); `400` only if JWS verification fails.

#### Web Sign in with Apple routes (zero third-party browser JS) **(JD + call)**
- **`GET /v1/auth/apple/web/start`** (public/browser navigation, only when `SIWA_WEB_CLIENT_ID` is set):
  - Generates random `state` and `rawNonce`, sets short-lived `HttpOnly; Secure; SameSite=None` cookie `pounce_siwa` (HMAC-signed with `TOKEN_SECRET`, 10-minute TTL, carrying `state`, `rawNonce`, and optional safe return path under `/play`), and `302` redirects to:
    `https://appleid.apple.com/auth/authorize?client_id=<SIWA_WEB_CLIENT_ID>&redirect_uri=https://play.conleychaos.com/v1/auth/apple/web/callback&response_type=code%20id_token&response_mode=form_post&state=<state>&nonce=<sha256(rawNonce)>`
  - **No `scope` parameter:** Apple asks for **no email and no name**, preserving Pounce's `Email Address: No` privacy label!
- **`POST /v1/auth/apple/web/callback`** (Apple `form_post` callback):
  - Validates `state` against the HMAC-signed `pounce_siwa` cookie (clears cookie immediately).
  - Verifies `id_token` via `verifyAppleToken` with `clientIds: [env.SIWA_WEB_CLIENT_ID]` and `rawNonce`.
  - Mints a short-lived (60-second), single-use, HMAC-signed handoff token (or stores `{ id_token, rawNonce, code }` in a 60s `LINKS` entry keyed by a random token) and redirects `303` to `/play/#siwa=<token>` (hash fragment never hits logs or `Referer`).
  - `apps/play-web` reads `#siwa=<token>`, strips it from the URL via `history.replaceState`, and calls the existing authenticated `POST /v1/auth/signin` (with `{ provider: "apple", webToken }` or `{ provider: "apple", proof }`) using its existing browser `deviceId`, binding the browser device to the signed-in `Player` account and immediately refreshing `GET /v1/pass` and synced tables!
- **`apple.ts` multi-`aud` support:** `verifyAppleToken` accepts `clientIds: readonly string[]`, returns `{ sub, aud, exp, nonce }`, and `accounts.ts` passes `aud` to `exchangeAppleCode` / stores `clientId: aud` on `IdentityRow` so `DELETE /v1/me` revokes web-issued tokens against `SIWA_WEB_CLIENT_ID` and iOS-issued tokens against `SIWA_CLIENT_ID`.

#### Gated error responses
- `POST /v1/rooms` (non-screen): `402` `{ "error": "pass_required", "trialEndedAt": <ms> }`
- `POST /v1/pounces` (`target: "new"` or `"pick"`): `402` `{ "error": "pass_required", "trialEndedAt": <ms> }`
- `POST /v1/daily/{game}/start` (`game !== "sniff"`): `402` `{ "error": "pass_required", "trialEndedAt": <ms> }`
- `POST /v1/screens/link` (`board: true`): `402` `{ "error": "pass_required", "trialEndedAt": <ms> }`
- `GET /v1/daily/board/ws` (phone, when `expired`): `402` `{ "error": "pass_required" }` with header `X-Pounce-Error: pass_required`
- `GameRoom` WS `start` (on screen room) / `rematch`: `{ "t": "error", "code": "pass_required" }`.

### 6.5 First-party D1 funnel (`apps/play-api/src/funnel/`)

Add milestones to `SERVER_MILESTONES` and `CLIENT_MILESTONES` (and keep `PounceKit/Funnel` test in sync):
- Server milestones:
  - `trial_started` (once when `trialStartedAt` is first set)
  - `pass_purchased` (once on first verified **Production** purchase/offer redemption; `game` column stores `monthly` | `yearly` | `lifetime` — zero D1 schema migration)
  - `pass_sandbox_purchased` (separate milestone for **Sandbox** purchases so App Review / TestFlight never distort production numbers)
- Client milestone (only when `AgeLimits.offersPass` is `true`, i.e., `teen` and `adult`, never `kitten`):
  - `pass_sheet_shown` (first time `PassSheet` is presented)

---

## 7. iOS and iPadOS app (`apps/play-ios`)

### 7.1 `PassStore` (`PounceKit` + `Pounce/App/PassStore.swift`)

Follows `AGENTS.md` ("The main thread draws, nothing else"): all StoreKit 2 network/verification calls and API syncs run off the main thread in structured async tasks, publishing small immutable value state to `@MainActor`.

Responsibilities:
- **Launch & foreground:**
  - Single lifetime listener on `Transaction.updates`: verifies each `VerificationResult`, calls `POST /v1/pass/sync`, then calls `await transaction.finish()`.
  - Fetches `GET /v1/pass` and syncs `AppTransaction.shared` + `Transaction.currentEntitlements` JWS strings to `POST /v1/pass/sync` on launch and whenever local entitlements change (skipped while `passHeldForApproval` is `true` for regulated existing minors, except silent `AppTransaction` grandfathering if needed — actually existing minors are already grandfathered server-side by `created_at < PASS_CUTOFF_MS`, so holding `POST /v1/pass/sync` while `passHeldForApproval` is `true` is 100% clean!).
  - Preloads the 3 `Product`s via `Product.products(for:)` in the background so `PassSheet` opens instantly.
- **Actions:**
  - `purchase(_ product: Product)`: runs `product.purchase()`:
    - `.success(.verified(tx))`: syncs JWS to server, calls `tx.finish()`, updates local state optimistically on verified receipt.
    - `.pending`: Ask to Buy (teens/family) — shows calm *"Ask sent — Pounce unlocks as soon as a parent approves."* state.
    - `.userCancelled`: silent.
  - `restore()`: calls `try await AppStore.sync()`, re-collects `Transaction.currentEntitlements`, posts to `POST /v1/pass/sync`.
  - `redeemCode`: binds `.offerCodeRedemption(isPresented:)`.
  - `manageSubscription`: calls `AppStore.showManageSubscriptions(in: windowScene)`.
- **Offline resilience:** Caches last known `PassStatus` in the IO layer so Home renders at 60/120 fps immediately; server remains authoritative on gated calls.

### 7.2 UI surfaces (following `AGENTS.md` "Words in the UI" & "Design: change the screen, not just the feature")

All new screens must fit **iPhone SE**, large iPhone, **iPad portrait and landscape**, and the **largest accessibility text size**, with zero clipping or overlap, verified with before/after screenshots and Smooth Play Gates.

#### 1. Quiet Home trial notice (Days 12–14 only, `offersPass && !passHeldForApproval`)
- Days 1–11: **nothing** on Home.
- Days 12–14 (`status == .trial`, remaining time `<= 3 days`, not dismissed today): one compact bar integrated into Home's header stack:
  ```
  [ 3 days left in your free trial          See Pass ] [x]
  ```
- Never shown to kittens, grandfathered users, or pass holders.

#### 2. `PassSheet.swift` (opened on `pass_required` from New Table, InviteSheet, PounceSheet, TV Start, Rematch, Daily Dish, or from Settings / Home notice)
Plain, calm, on-brand with `Palette.night`. No fake strikethroughs, no countdown timers, no emoji.

```
+--------------------------------------------------+
|                                              [X] |
|                   Pounce Pass                    |
|   All five games, the TV table, and the full     |
|   Daily Dish. One pass covers your family.       |
|   Guests always play free.                       |
|                                                  |
|  +--------------------------------------------+  |
|  | (*) Yearly                     BEST VALUE  |  |
|  |     $39.99 / year  ($3.33 / mo)            |  |
|  +--------------------------------------------+  |
|  +--------------------------------------------+  |
|  | ( ) Monthly                                |  |
|  |     $3.99 / month                          |  |
|  +--------------------------------------------+  |
|  +--------------------------------------------+  |
|  | ( ) Lifetime                               |  |
|  |     $79.99 once                            |  |
|  +--------------------------------------------+  |
|                                                  |
|  [          Continue — $39.99 / year          ]  |
|                                                  |
|  Family Sharing included. Subscriptions renew    |
|  automatically unless canceled in Settings.      |
|                                                  |
|   Restore   ·   Redeem code   ·   Terms · Privacy|
+--------------------------------------------------+
```

- Prices always render from StoreKit's `product.displayPrice`.
- Selecting Lifetime changes the button text to `Buy Lifetime — <displayPrice>` and hides the auto-renewal line.
- Completing a purchase automatically dismisses `PassSheet` and retries the gated action that opened it (table creation, TV start, Invite/Pounce, or Daily Dish puzzle).

#### 3. Settings (`GearSheet.swift`)
- New **`Pounce Pass`** row inside `Account` group (shown when `offersPass && pass.enabled && !passHeldForApproval`), with a concise status subtitle (`Free trial · 9 days left`, `Yearly · Family Sharing`, `Monthly · Family Sharing`, `Lifetime`, `Early player · Lifetime`, `Trial ended`, `Check billing`).
- Tapping slides to `Page.pass` inside `GearSheet`: shows status/renewal date, `Get Pounce Pass` / `Upgrade to Lifetime`, `Manage subscription` (for active subs), `Restore purchases`, `Redeem code`.

#### 4. Daily Dish (`DishScreen.swift`), `InviteSheet.swift`, `PounceSheet.swift`
- When `status == .expired`:
  - **Sniff** plays normally.
  - **Nine Lives**, **Cat Nap**, **Box Fort** show a subtle lock glyph; tapping opens `PassSheet` (or, for kittens, the plain *"Ask a grown-up to start this game."* card).
  - Family board section shows Sniff's own result and a quiet `Unlock the family board` button (`offersPass && !passHeldForApproval`) opening `PassSheet`.
  - `InviteSheet` (Home's Invite) and `PounceSheet` (new-game Pounces) catch `402 pass_required` and open `PassSheet` (then retry automatically on purchase).

---

## 8. Apple TV (`PounceTV`) and web player (`apps/play-web`)

- **Apple TV (`PounceTV`):** Stays 100% accountless with zero purchase UI. If a TV table's host taps Start and no seated player unlocks the room, the host's phone shows `PassSheet`; once purchased, Start succeeds and the TV enters the game.
- **Web player (`apps/play-web`):**
  - Calls `GET /v1/pass` alongside profile/state load.
  - **Account UI in web menu/Settings** (hidden for kittens, when `SIWA_WEB_CLIENT_ID` is enabled):
    - Signed out: **Sign in with Apple** button (navigates to `/v1/auth/apple/web/start`).
    - Signed in: shows signed-in status, Pass status (e.g., `Pounce Pass · Yearly`), and **Sign out** (`POST /v1/me/signout`).
  - **Guests** joining `/j/<code>`, `/e/<code>`, or typing a code: never gated.
  - **Signed-in pass holders** (from iOS): full access to host tables, send invites, and play all four Daily Dish puzzles on the web.
  - **Expired web-only player** tapping New Table, TV Start, or Daily Dish puzzles 2–4: sees a clean modal:
    - *"Your 14-day free trial ended. Get Pounce Pass in Pounce on iPhone or iPad, then sign in here — or join any table someone invites you to for free."*
    - Buttons: `Sign in with Apple` (if not signed in) and `Get Pounce on the App Store` (`APP_STORE_URL`).

---

## 9. Privacy, legal, and website updates

Per `docs/privacy/app-store-label.md` and `apps/play-api/src/http/privacy-label.test.ts` (all four privacy files updated together):
1. **`apps/play-ios/Pounce/Resources/PrivacyInfo.xcprivacy`** — add `NSPrivacyCollectedDataTypePurchaseHistory` with **both `App Functionality` and `Analytics`** (since `pass_purchased` with plan bucket is recorded in `FUNNEL`), linked = `true`, tracking = `false`. `PounceTV/Resources/PrivacyInfo.xcprivacy` stays unchanged.
2. **`docs/privacy/app-store-label.md`** — tick **Purchase History** (10 boxes total; 5 boxes with `Analytics`: Device ID, Other Data Types, Other Usage Data, Product Interaction, Purchase History): *"Pounce Pass product ID, transaction ID, status, and expiration date from Apple so your pass works across your devices and the web, and the plan type in our first-party funnel. Payment details stay with Apple."*
3. **`apps/play-api/src/http/privacy.ts` (`/privacy`)** and **`docs/privacy/retention-policy.md`** — document Pounce Pass purchase records, Apple billing/Family Sharing, Web Sign in with Apple (same one-way hashed subject, no email), deletion on `Delete my data`, and retention of anonymous trial-start date on the device record.
4. **New `/terms` page (`apps/play-api/src/http/terms.ts`, served at `https://play.conleychaos.com/terms`)** — short, plain Terms of Use covering Pounce Pass subscriptions, auto-renewal, cancellation via Apple Settings, Lifetime access, and Family Sharing (required by App Review Guideline 3.1.2). Link from `PassSheet`, `home.ts` footer, and the App Store description.
5. **Website & store copy (`AGENTS.md` "Every release updates the websites")** — once 1.5 is live on the App Store, update `apps/play-api/src/http/home.ts`, `README.md`, `jdconley/conleychaos`, and `jdconley/jdconley` to remove *"All free"* and state clearly: *"Free to download with a 14-day full trial. Guests always play free. Pounce Pass unlocks hosting all five games, the TV table, and the full Daily Dish for the whole family."*

---

## 10. Verification and rollout

### Automated testing
- **Server (`apps/play-api`):**
  - JWS verification unit tests for `JWSTransaction`, `JWSRenewalInfo`, `AppTransaction` (valid chain, wrong bundle ID, wrong root, revoked, expired, Production vs. Sandbox).
  - ASSN v2 lifecycle tests (`SUBSCRIBED`, `DID_RENEW`, `EXPIRED`, `GRACE_PERIOD_EXPIRED`, `REFUND`, `REVOKE`, `OFFER_REDEEMED`, plus regression test that `RESCIND_CONSENT` still works).
  - Web Sign in with Apple tests: start redirect (no `scope`), CSRF state mismatch rejection, valid `form_post` callback handoff, multi-`aud` token verification and revocation on `DELETE /v1/me`.
  - State & gate tests: trial does NOT start on guest join, Sniff, or nudging an existing table; trial starts on first hosted table, Practice, new-game Pounce/Invite, or gated Dish puzzle; expires at exact 14-day mark; `grandfathered` via server date AND via Production `AppTransaction` (never Sandbox); `< 1.5` version shield never returns `402`; TV room unlocked by seated pass/active-trial player only (never by a guest's `not_started` state); rematch unlocked by host; `answerPounce` honors pre-expiry links; `DELETE /v1/me` clears purchase records while preserving trial timestamp.
  - `privacy-label.test.ts` updated and green.
- **iOS (`apps/play-ios`):**
  - Xcode StoreKit Configuration file (`Pounce.storekit`) defining all 3 products + offer code + Ask to Buy (`.pending`) simulation for deterministic local and CI testing.
  - Unit tests in `PounceKitTests` for `PassStore`, `AgeLimits.offersPass`, `PassSignificantChange`, and trial countdown formatting.
  - UI tests + before/after screenshots (iPhone SE, large iPhone, iPad portrait/landscape, largest accessibility text) for `PassSheet`, `GearSheet` Pass page, Home late-trial bar, teen Ask-to-Buy pending state, and kitten gated card, passing Smooth Play Gates.
- **Web (`apps/play-web`):**
  - Playwright e2e coverage for signed-out expired modal, guest join stays free, Sniff stays free, and signed-in pass holder hosting cleanly.

### Operational & release checklist (for JD + release PR)
1. **Before submitting 1.5:**
   - Confirm **App Store Small Business Program** enrollment (15% fee).
   - In Apple Developer Portal: create Services ID `com.conleychaos.play.web`, link to App ID `com.conleychaos.play`, verify `play.conleychaos.com`, and add return URL `https://play.conleychaos.com/v1/auth/apple/web/callback`.
   - In App Store Connect: create the `Pounce Pass` subscription group and the 3 products (`monthly`, `yearly`, `lifetime`) with **Family Sharing = On**, localized descriptions, and review screenshots.
   - Confirm App Store Server Notifications V2 URLs (Production & Sandbox) both point to `https://play.conleychaos.com/v1/appstore/notifications`.
   - Create an initial tester Offer Code in App Store Connect (e.g. `TESTER` or one-time codes on Lifetime).
2. **Release sequence:**
   - Merge server + web + iOS 1.5 with `PASS: "off"` first; test TestFlight sandbox purchases, Ask to Buy, Offer Codes, and Web Sign in with Apple end-to-end.
   - Set `PASS_CUTOFF_BUILD` (the 1.5 build number), `PASS_CUTOFF_AT` (submission UTC timestamp), and flip `PASS: "on"` right before submitting 1.5 + the 3 IAP products together to App Review. (All 1.0–1.4 users are shielded by the `< 1.5` version check and grandfathered.)
   - Once 1.5 is live on the App Store, bump `PASS_CUTOFF_AT` to the release-live UTC timestamp (grandfathering any 1.4 installs made during App Review), bump `APP_LATEST` to `"1.5"`, update websites (`play.conleychaos.com`, `conleychaos.com`, `README.md`, `jdconley/jdconley`), check `conleychaos-play-funnel` conversion baselines, and start a small Apple Search Ads test campaign.

---

## 11. Left to the builder

- Exact SwiftUI visual styling, spacing, and animation details of `PassSheet` and `GearSheet`'s Pass page (within `AGENTS.md` layout/accessibility/frame-budget rules).
- Exact SQLite column/index layout inside `PassTransactions` DO and exact D1 funnel query helpers in `apps/play-api/src/funnel/`.
- Exact localization comment strings and Accessibility identifiers for UI tests.
- Exact wording of `/terms` (short, plain English matching `/privacy`'s tone, flagged for JD/counsel review before 1.5 submission).
