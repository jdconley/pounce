# Pounce: App Store Connect privacy and age rating answers

Draft for JD Conley (Conley Chaos LLC) to review, 10 November 2026; updated 13 November 2026 for the first-run funnel (`docs/funnel.md`), 21 November 2026 for the Daily Dish (no answer changes: its runs, results, stats and board are Gameplay Content, its TV board token is Device ID and User ID), and 26 November 2026 for Purrtrait, the draw-and-guess game (no new box: its drawings are Other User Content, kept only until the turn ends; the policy's lines show once Purrtrait tables can be dealt). This is not legal advice and needs legal review before submission. It is a checklist for entering the App Privacy "nutrition label" and the age rating questionnaire by hand in App Store Connect. Every answer comes from what the code does today (app `apps/play-ios`, server `apps/play-api`). It must agree with the app's privacy manifest (`apps/play-ios/Pounce/Resources/PrivacyInfo.xcprivacy`), the public policy (`apps/play-api/src/http/privacy.ts`, served at `https://play.conleychaos.com/privacy`) and `docs/privacy/retention-policy.md`. A test (`apps/play-api/src/http/privacy-label.test.ts`) checks that the manifest and this file list the same data types. Change all four together when a feature adds data.

## Before you start

- **Privacy Policy URL** (App Information): `https://play.conleychaos.com/privacy`
- **User Privacy Choices URL**: leave empty. Deletion is in the app (gear, then the trash can or Delete my data).
- App Store Connect path: your app, then **App Privacy**, then **Get Started** (or **Edit**).

## App Privacy

### Question 1: "Do you or your third-party partners collect data from this app?"

**Yes, we collect data from this app.**

### Question 2: data types

Tick exactly these 10 boxes and nothing else.

| Category | Data type | Tick | What it is in Pounce |
|---|---|---|---|
| Contact Info | Name | Yes | The player name and cat each person picks. A child's name comes from a list of generated cat names. |
| Contact Info | Email Address | No | Sign in with Apple asks for no email. |
| Contact Info | **Phone Number** | **Yes** | Only a parent's mobile number, typed by a parent to consent for a child. Twilio Verify texts it a code. |
| Contact Info | Physical Address, Other Contact Info | No | |
| Health and Fitness | (all) | No | |
| Financial Info | (all) | No | |
| Location | Precise Location, Coarse Location | No | Only the device's time zone name (for example America/Los_Angeles) is sent. That is broader than Apple's coarse location; it is declared under Other Data. |
| Sensitive Info | Sensitive Info | No | |
| Contacts | Contacts | No | Invites use the share sheet or a QR code. |
| User Content | Emails or Text Messages | No | There is no chat. Nudges and requests to play are fixed messages. In Purrtrait no drawings or guesses are typed; only the join code and a name. |
| User Content | Photos or Videos, Audio Data | No | Show on TV uses the camera only to read the TV's QR code. The app keeps the code's text; the picture never leaves the phone and is never stored. A Purrtrait drawing isn't a photo, and no microphone is used: guesses are said out loud in the room. |
| User Content | **Gameplay Content** | **Yes** | Seats, turns, game state, tables, streak days, rewards, daily puzzle runs and results, daily stats, and the family board built from them. |
| User Content | Customer Support | No | Support is by email, outside the app. |
| User Content | **Other User Content** | **Yes** | Table names that players type, and drawings in Purrtrait, kept only until the turn ends. A drawing goes from the drawer's phone through our server to the table's TV and nowhere else; it is never stored. |
| Browsing History | Browsing History | No | |
| Search History | Search History | No | |
| Identifiers | **User ID** | **Yes** | The server's player id, and a one-way hash of the Sign in with Apple id. |
| Identifiers | **Device ID** | **Yes** | The server-made device id, plus the push tokens for notifications, the widget and Live Activities. Not the IDFA or IDFV. The first-run funnel keys its rows by a keyed hash of the device id. |
| Purchases | **Purchase History** | **Yes** | Pounce Pass product ID, Apple original transaction ID, status, and expiration date so your pass works across your devices and the web, plus the plan type in our first-party funnel. Payment details stay with Apple. |
| Usage Data | **Product Interaction** | **Yes** | Which tips were seen, archived tables, settings, and for players 13 and over a count of the times of day they play (for reminder timing). The first-run funnel: when the device first reached each getting-started step (age check, name, Home, first table, first move, first finished game, notifications answer) and the days it was used. |
| Usage Data | Advertising Data | No | |
| Usage Data | **Other Usage Data** | **Yes** | Requests to play, invite links and their answers, nudges. The first-run funnel: invites sent and opened, and how the device first came (on its own, an invite link, a pasted invite). |
| Diagnostics | Crash Data, Performance Data, Other Diagnostic Data | No | No crash or analytics SDK. Server error logs carry no device data. The funnel's app version is declared under Other Data. |
| Surroundings, Body | (all) | No | |
| Other Data | **Other Data Types** | **Yes** | The age band (under 13, 13 to 17, 18 and over; never a birth date), the time zone, the App Store app transaction id of a child's copy (to honor a parent withdrawing consent through Apple), and which people a parent approved. For the first-run funnel: the app version and the phone's language and region setting (like en-US; not a location). |

### Question 3: for each ticked type

Linked and tracking are the same for all 10 types. Five of them are also used for Analytics: the first-run funnel on our own server (first-run funnel design, Part 3, and Pounce Pass design §6.5).

| Data type | Purposes (tick only these) | Linked to the user's identity? | Used for tracking? |
|---|---|---|---|
| Name | App Functionality | Yes | No |
| Phone Number | App Functionality | Yes | No |
| Gameplay Content | App Functionality | Yes | No |
| Other User Content | App Functionality | Yes | No |
| User ID | App Functionality | Yes | No |
| Device ID | App Functionality, Analytics | Yes | No |
| Purchase History | App Functionality, Analytics | Yes | No |
| Product Interaction | App Functionality, Analytics | Yes | No |
| Other Usage Data | App Functionality, Analytics | Yes | No |
| Other Data Types | App Functionality, Analytics | Yes | No |

- Tick **Analytics** only for Device ID, Purchase History, Product Interaction, Other Usage Data and Other Data Types. Do **not** tick Third-Party Advertising, Developer's Advertising or Marketing, Product Personalization or Other Purposes for any type.
- Analytics here is first-party only: the funnel runs on our own server (Cloudflare D1), with no analytics SDK and no other company receiving it.
- "Linked" is Yes because the server keys everything to a player id, even for guests who never sign in.
- Tracking is No. There is no ad SDK, no IDFA, no data broker and no sharing with other companies' apps.
- The parent's phone number may qualify for Apple's "optional disclosure" exception, but it is not infrequent for a parent. Declare it.

### Result to check on the product page preview

- **Data Used to Track You:** none.
- **Data Linked to You:** Contact Info, User Content, Identifiers, Purchases, Usage Data, Other Data.
- **Data Not Linked to You:** none.

## App Tracking Transparency

The app shows no tracking prompt and needs none. `NSPrivacyTracking` is false in the manifest, with no tracking domains.

## Age rating questionnaire

Path: App Information, then **Age Rating**, then **Edit**. This uses Apple's 2025 questionnaire (ratings 4+, 9+, 13+, 16+, 18+). Wording on the form may differ slightly; answer by meaning.

### Features and capabilities

| Question | Answer | Why, from the code |
|---|---|---|
| Parental Controls | **Yes** | A parent's consent controls notifications on a child's device and who may ask the child to play (Kittens panel). It mirrors Screen Time Communication Limits. |
| Age Assurance | **Yes** | It asks every new player's age in a neutral way, using Declared Age Range (`requestAgeRange`) where it can, and applies age limits per band. |
| Unrestricted Web Access | **No** | One in-app web view shows only Pounce's own notice-to-parents page. Links open our own pages or Mail. |
| User-Generated Content | **Yes** | Players type their own names and table names, and other players at the table see them. In Purrtrait the drawer draws a word, and the drawing shows only on that table's TV until the turn ends. There is no chat and no free text beyond names. |
| Messaging and Chat | **No** | Nudges and requests to play are fixed messages with no typed text. |
| Advertising | **No** | |
| Social Media | **No** | No feed, no public profiles, no followers. Only the people at your tables see you. |
| Social Media Disabled for Users Under 13 | **No** | There is no social media to turn off. |
| Shared Location | **No** | No app, web player or server code asks for or reads a location. |
| Dating and Relationships | **No** | You play with people you invite. There is no matching or discovery. |

### Mature themes and content (all "None" / "No")

| Question | Answer |
|---|---|
| Cartoon or Fantasy Violence | None |
| Realistic Violence | None |
| Prolonged Graphic or Sadistic Realistic Violence | None |
| Profanity or Crude Humor | None |
| Mature or Suggestive Themes | None |
| Horror or Fear Themes | None |
| Sexual Content or Nudity | None |
| Graphic Sexual Content and Nudity | None |
| Alcohol, Tobacco, or Drug Use or References | None |
| Medical or Treatment Information | None |
| Health or Wellness Topics | No |
| Guns or Other Weapons | None |
| Simulated Gambling | None (Cat Tower is a card game with no wagers, chips, coins or prizes) |
| Gambling (real money) | No |
| Contests | No |
| Loot Boxes | No |

### Other settings

- **Made for Kids:** **No.** The policy says Pounce is made for adults playing with their families, not for children on their own. Choosing Made for Kids would bring the Kids Category rules.
- **Age rating override:** none.
- **Computed rating:** 4+ (Brazil A6, Korea ALL, Vietnam 00+), as App Store Connect showed it on 1 December 2026 after the Shared Location and Dating and Relationships questions were answered.

## Needs JD

- **Legal review** of this file, the policy page and the notice to parents before submission.
- **App Store id.** Once App Store Connect shows the app's Apple ID (App Information, General Information, a number), set `APP_STORE_URL` in `apps/play-api/wrangler.jsonc` to `https://apps.apple.com/app/id<that number>`. That turns on the invite pages' Smart App Banner and the "Get the app" link.
- **Postal address and phone number** for the COPPA direct notice (see `retention-policy.md`, open items).
- Confirm `privacy@conleychaos.com` is read.

## Apple TV (tvOS)

The Apple TV app is the same App Store record (bundle id `com.conleychaos.play`, a tvOS platform on it), so the nutrition label is the one above, shared by both platforms. The TV collects less, and it is covered by what is already ticked. Its own manifest is `apps/play-ios/PounceTV/Resources/PrivacyInfo.xcprivacy`; no new box is ticked for it.

What the TV app does, from the code (`PounceTV/`, `PounceKit/Net`, and the files the target compiles):

- **Device ID.** On first launch it asks the server for a device id (`APIClient.mint`, `POST /v1/devices`) and keeps it in the Keychain (`KeychainCredentialStore`, `PounceTV/App/TVServices.swift`). It is used to open a screen link (`POST /v1/screens`) and the table's screen socket (`role=screen`). Not the IDFA or IDFV. App Functionality.
- **Analytics (first party).** The server's first-run funnel records the new device when it is made (`apps/play-api/src/index.ts`, `minted`): a keyed hash of the device id, the platform (`tvos`) and the app version, which the TV sends in `X-Pounce-App`. The TV opens no `Funnel` or profile calls, and a screen socket is not counted as the device being active (`if (!screen)` in `index.ts`). So the TV adds `tvos` and its version to the rows already declared under Device ID, Product Interaction and Other Data Types.
- **Gameplay Content.** The TV makes tables (`APIClient.createRoom(game:screen:)`, `POST /v1/rooms` with `screen: true`), and the server keeps its device id in the table's `screens` (`apps/play-api/src/index.ts:249`, `room/core.ts:374`). Tables are what the iPhone label means by Gameplay Content. App Functionality.
- **App version.** The server's device index keeps `app_version` from the screen socket (`index.ts:285`, `room/device-index.ts:134`), so Other Data Types also has App Functionality.
- **The Daily Dish board** (with `DAILY` on). A phone links its person's board to the TV (`POST /v1/screens/link` with `board`), and the TV keeps the board token it is given in the Keychain for 30 days (`KeychainBoardKeep`, service `com.conleychaos.play.tv`). The token names no one. The server keeps it by its SHA-256, bound to the TV's device id, until it expires or the phone unlinks it (`BoardTokens`, `Player.board_tokens`; retention policy). That is the Device ID and User ID already declared, for App Functionality. The TV then shows the names, cats and daily results of that person and the people they have a streak with, and a run its player chose to show (Show on TV). It receives them and keeps none of them on the TV; on the server they are the Gameplay Content and Name already declared. The TV collects nothing new from whoever is watching.
- **Purrtrait drawings.** At a Purrtrait table the TV shows the drawing the drawer's phone sends, live, and keeps it in memory only until the turn ends. The TV sends no drawing, and the server stores none (the Other User Content already declared, for the phone that draws).
- **Nothing else.** The TV collects no player name, age band, phone number, push token, camera, microphone, location or time zone. It asks for no permissions. It sends no table names or text. It keeps a table code and the sound setting on the device only (`UserDefaults`, `DefaultsScreenKeep`), and a board token in the Keychain (above).
- **Not tracking.** No ad SDK, no IDFA, no tracking domains.

The TV's manifest declares Device ID (App Functionality, Analytics), Gameplay Content (App Functionality), Product Interaction (Analytics) and Other Data Types (App Functionality, Analytics), all linked and none for tracking, plus these required-reason APIs:

- `NSPrivacyAccessedAPICategoryUserDefaults`, reason `CA92.1`: the app's own settings and table code (`Pounce/Design/Settings.swift`, `PounceKit/IO/ScreenKeep.swift`).
- `NSPrivacyAccessedAPICategorySystemBootTime`, reason `35F9.1`: elapsed time for animation and the frame budget (`CACurrentMediaTime`, `ContinuousClock`, `clock_gettime_nsec_np` in `Pounce/Table`, `Pounce/Tiles` and `Pounce/App/FrameWork.swift`).
- No file timestamp, disk space or active keyboard calls anywhere the TV compiles.

If a TV change adds data, a permission or one of those APIs, change this section and the TV manifest together.
