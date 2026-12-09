import { kittenMayPounce } from "../kittens/kittens";
import { LINKS_NAME } from "../links/links";
import { deliverToPlayer } from "../notify/deliver";
import { gate } from "../notify/policy";
import { answeredPush, pouncePush, streakBlock } from "../notify/pushes";
import { requirePassForAction, type Later } from "../pass/pass";
import { devicePlayers, player, type Result } from "../players/accounts";
import { base64url } from "../players/ids";
import { newRoomCode } from "../room/codes";
import { defaultRoomName } from "../room/names";
import { DEFAULT_BACK, DEFAULT_RUG } from "../streaks/catalog";
import { FALLBACK_ZONE } from "../streaks/clock";
import { connect } from "../streaks/pairs";
import { liveOn, trophyOn } from "../streaks/profile";

import { KEEP_MS, LINK_MS, type Target } from "./limits";
import { LINK_TOKEN, parseAnswer, parsePounce, POUNCE_ID } from "./parse";
import { sameRoomTable } from "./same-room";

import type { Env } from "../env";
import type { Face } from "../notify/pushes";
import type { StoredPounce } from "../players/player";
import type { SeatInfo } from "../room/core";

const ID_BYTES = 16;
const ROOM_CODE_ATTEMPTS = 5;

const fail = (status: number, error: string, extra?: Record<string, unknown>): Result<never> => ({ status, error, ...(extra ? { extra } : {}) });
const links = (env: Env) => env.LINKS.get(env.LINKS.idFromName(LINKS_NAME));
const pairStub = (env: Env, id: string) => env.PAIRS.get(env.PAIRS.idFromName(id));
const randomId = () => base64url(crypto.getRandomValues(new Uint8Array(ID_BYTES)));
const cryptoRng = (): number => (crypto.getRandomValues(new Uint32Array(1))[0] as number) / 2 ** 32;

/** The person on `deviceId` who is `playerId`: their seat at a new table carries this id. */
async function personOn(env: Env, deviceId: string, playerId: string, named: string | null): Promise<string | null> {
  const map = await devicePlayers(env, deviceId);
  if (named !== null) return map[named] === playerId ? named : null;
  return Object.entries(map).find(([, p]) => p === playerId)?.[0] ?? null;
}

/**
 * `POST /v1/pounces` (§12.4, §13.3 flow 4): with `to` (a pair), a push to the
 * partner; without, a Messages link. Limits are checked as the pounce is
 * stored. A kitten may pounce in the app only (§14.1).
 */
export async function createPounce(
  env: Env,
  deviceId: string,
  me: string,
  named: string | null,
  body: unknown,
  now: number,
  origin: string,
  appHeader?: string | null,
  later: Later = () => undefined,
): Promise<Result<{ id: string; link?: string }>> {
  const parsed = parsePounce(body);
  if (!parsed) return fail(400, "bad_request");
  // Starting a brand-new game via Pounce / Home Invite (`target: "new" | "pick"`) is gated behind
  // Pounce Pass / 14-day trial; nudging an existing shared table stays free forever (design §5.3).
  if (typeof parsed.target === "string") {
    const gatePass = await requirePassForAction(env, deviceId, appHeader, now, later);
    if (!gatePass.ok) return fail(402, "pass_required", { trialEndedAt: gatePass.trialEndedAt });
  }
  const self = player(env, me);
  const profile = await self.pushProfile();
  const fromPerson = await personOn(env, deviceId, me, named);
  if (!profile || !fromPerson) return fail(404, "no_player");
  const id = `pc_${randomId()}`;
  const base = { id, target: parsed.target, at: now, answer: null, answeredAt: null, code: null, fromPerson, fromDevice: deviceId };

  if (parsed.to === null) {
    if (profile.band === "kitten" || (await env.DEVICES.get(env.DEVICES.idFromName(deviceId)).ageBand()) === "kitten") {
      return fail(403, "not_allowed");
    }
    if (typeof parsed.target === "object") return fail(400, "bad_request");
    const token = randomId();
    const stored = await self.tryPounce({ ...base, to: null, quiet: false, link: token }, now);
    if ("until" in stored) return fail(429, "resting", { until: stored.until });
    if ("gone" in stored) return fail(404, "no_player");
    await links(env).put(id, { kind: "pounce", playerId: me, pounceId: id, expires: now + KEEP_MS });
    await links(env).put(token, { kind: "link", playerId: me, pounceId: id, expires: now + LINK_MS });
    return { ok: { id, link: `${origin}/p/${token}` } };
  }

  const pairId = parsed.to;
  const row = (await self.pairList()).find((r) => r.pairId === pairId);
  if (!row) return fail(404, "not_found");
  // A linked kitten pounces only people its parent approved (parent consent, plan decision 20).
  if (profile.band === "kitten" && !(await kittenMayPounce(env, me, row.partnerId))) return fail(403, "not_approved");
  const facts = await pairStub(env, pairId).facts(row.partnerId, now);
  if (!facts) return fail(404, "not_found");
  if (typeof parsed.target === "object" && !facts.tables.includes(parsed.target.table)) return fail(409, "not_shared");
  // A same-room table (Purrtrait) is played in one room: nobody is asked to it from elsewhere (design §5.1).
  if (typeof parsed.target === "object" && (await sameRoomTable(env, parsed.target.table))) return fail(409, "not_shared");
  const them = await player(env, row.partnerId).pushProfile();
  if (!them) return fail(404, "not_found");
  // They blocked the sender: the pounce is dropped, and the sender is told nothing.
  if (await player(env, row.partnerId).blocksAny([me])) return { ok: { id } };
  const g = gate({ kind: "pounce", band: them.band, zone: them.zone ?? FALLBACK_ZONE, settings: them.settings, now, spacedAt: null, remindersToday: 0 });
  const quiet = !g.send || g.level === "passive";
  const stored = await self.tryPounce({ ...base, to: row.partnerId, quiet, link: null }, now);
  if ("until" in stored) return fail(429, "resting", { until: stored.until });
  if ("gone" in stored) return fail(404, "no_player");
  await links(env).put(id, { kind: "pounce", playerId: me, pounceId: id, expires: now + KEEP_MS });
  if (g.send) {
    const names = new Map((await player(env, row.partnerId).listTables()).map((t) => [t.code, t.name]));
    const target =
      typeof parsed.target === "object"
        ? { table: parsed.target.table, name: names.get(parsed.target.table) ?? defaultRoomName(parsed.target.table) }
        : parsed.target;
    const push = pouncePush({
      id,
      pair: pairId,
      to: them.name,
      from: { name: profile.name, cat: (await self.meta())?.cat ?? 0 },
      target,
      streak: streakBlock(facts.view),
    });
    await deliverToPlayer(env, them, push, g.level, undefined, [me]);
  }
  return { ok: { id } };
}

/** The pounce behind an id, with its sender; null when it's unknown, expired or someone else's. */
async function findPounce(env: Env, id: string, now: number): Promise<{ sender: string; row: StoredPounce } | null> {
  if (!POUNCE_ID.test(id)) return null;
  const index = await links(env).get(id, now);
  if (!index || index.kind !== "pounce") return null;
  const row = await player(env, index.playerId).pounce(id);
  return row ? { sender: index.playerId, row } : null;
}

/** Whether both players hold a seat at a table still in play, of a game played from anywhere. */
async function shared(env: Env, a: string, b: string, code: string): Promise<boolean> {
  const [x, y] = await Promise.all([player(env, a).listTables(), player(env, b).listTables()]);
  const live = (list: typeof x) => list.some((t) => t.code === code && t.status !== "over");
  return live(x) && live(y) && !(await sameRoomTable(env, code));
}

/**
 * Deals a new Cat Tower table seating exactly these two (§12.4), with the
 * sender's last-used look. The answerer, who is opening it now, gets no
 * "your move" push for it.
 */
async function dealFor(env: Env, seats: SeatInfo[], sender: string, hostDeviceId: string, answerer: string): Promise<string | null> {
  const look = (await player(env, sender).lastLook()) ?? { rug: DEFAULT_RUG, back: DEFAULT_BACK };
  for (let i = 0; i < ROOM_CODE_ATTEMPTS; i++) {
    const code = newRoomCode(cryptoRng);
    const made = await env.ROOMS.get(env.ROOMS.idFromName(code)).initRematch(code, { name: defaultRoomName(code), look, seats, hostDeviceId }, answerer);
    if ("ok" in made) return code;
  }
  return null;
}

/**
 * `POST /v1/pounces/{id}/answer` (§12.4): Play (to the table, a new game, or
 * the one picked), In a bit, or Not now. Idempotent, so the app's background
 * retry is safe; Play is never taken back. The sender's `Player` claims the
 * answer in one step, so two answers at once deal one table and send one
 * push. A link pounce needs its token. The first answer makes it that person's (nobody
 * else can answer it), and only Play uses the link up: after "In a bit" or "Not now" the
 * same person can tap the link again and play, while it lasts (`LINK_MS`).
 */
export async function answerPounce(
  env: Env,
  deviceId: string,
  me: string,
  named: string | null,
  id: string,
  body: unknown,
  now: number,
): Promise<Result<{ code?: string }>> {
  const parsed = parseAnswer(body);
  const found = await findPounce(env, id, now);
  if (!found || found.sender === me) return fail(404, "not_found");
  if (!parsed) return fail(400, "bad_request");
  const { sender, row } = found;
  // A block either way: there is no such pounce (a link passed on to someone the sender blocked, or sent before the block).
  if ((await player(env, sender).blocksAny([me])) || (await player(env, me).blocksAny([sender]))) return fail(404, "not_found");
  if (row.to === null) {
    const link = parsed.link === null ? null : await links(env).get(parsed.link, now);
    if (!link || link.kind !== "link" || link.pounceId !== id) return fail(404, "not_found");
  } else if (row.to !== me) {
    return fail(404, "not_found");
  }
  const done = (code: string | null): Result<{ code?: string }> => ({ ok: code ? { code } : {} });

  // Where "Play" goes, checked before claiming: a table you both still sit at, or a new one.
  let choice: string | null = null;
  if (parsed.answer === "play" && row.answer !== "play") {
    choice = typeof row.target === "object" ? row.target.table : row.target === "pick" ? parsed.choice : "new";
    if (choice === null) return fail(400, "bad_request");
    if (choice !== "new" && !(await shared(env, me, sender, choice))) return fail(409, "not_shared");
  }
  const dealing = choice === "new";
  const claim = await player(env, sender).claimAnswer(id, me, parsed.answer, dealing ? null : choice, now);
  if ("gone" in claim) return fail(404, "not_found");
  if ("expired" in claim) return fail(410, "expired");
  if ("repeat" in claim) {
    // The other answer is still dealing the table: the app retries.
    if (claim.repeat.answer === "play" && claim.repeat.code === null) return fail(409, "busy");
    return done(claim.repeat.code);
  }
  // Connections on accept (trophy room design D2): Play on a link makes the pair at once, at 0, before
  // the table is dealt, so the deal's report reaches it and both lists show the table as a move. A
  // failed connect still deals; a failed deal leaves the pair at 0 (a retried answer finds it).
  if (row.link !== null && parsed.answer === "play" && trophyOn(env)) await connect(env, me, sender, now).catch(() => null);

  let code = dealing ? null : choice;
  if (dealing) {
    const [mine, theirs, person] = await Promise.all([player(env, me).meta(), player(env, sender).meta(), personOn(env, deviceId, me, named)]);
    // The answerer is here now, so they get the first move (seat 1 in Cat Tower, unless a Cucumber is flipped).
    const seats: SeatInfo[] | null =
      mine && theirs && person
        ? [
            { kind: "human", person: { id: row.fromPerson, name: theirs.name, cat: theirs.cat }, deviceId: row.fromDevice, playerId: sender },
            { kind: "human", person: { id: person, name: mine.name, cat: mine.cat }, deviceId, playerId: me },
          ]
        : null;
    code = seats ? await dealFor(env, seats, sender, deviceId, me) : null;
    if (!code) {
      await player(env, sender).releaseAnswer(id, claim.claimed);
      return seats ? fail(503, "no_room_code") : fail(404, "no_player");
    }
    await player(env, sender).setPounceCode(id, code);
  }
  if (row.link !== null && parsed.link !== null && parsed.answer === "play") await links(env).take(parsed.link, now);
  // Play at a table you both sit at: leaving it soon makes it live for you (§11.3). A new
  // game's room marks it as it deals.
  if (parsed.answer === "play" && code && !dealing && liveOn(env)) {
    await env.ROOMS.get(env.ROOMS.idFromName(code)).pounced(me).catch(() => undefined);
  }

  const [mine, theirs] = await Promise.all([player(env, me).meta(), player(env, sender).meta()]);
  if (mine && theirs) {
    const who: Face = { name: mine.name, cat: mine.cat };
    const pair = await player(env, me).pairWith(sender);
    const push = answeredPush({ id, pair, to: theirs.name, who, answer: parsed.answer, code });
    await player(env, sender).status(push, now).catch(() => false);
  }
  return done(code ?? claim.claimed.code);
}

/**
 * `GET /v1/pounces/links/{token}` and the `/p/` page: an unexpired link's pounce and sender,
 * until someone plays on it. Once someone has answered (In a bit, Not now), the app finds it
 * only for them (`viewer`); the web page (`viewer` undefined) still shows who sent it.
 */
export async function linkPounce(
  env: Env,
  token: string,
  now: number,
  viewer?: string | null,
): Promise<{ id: string; from: Face; target: Target } | null> {
  if (!LINK_TOKEN.test(token)) return null;
  const link = await links(env).get(token, now);
  if (!link || link.kind !== "link") return null;
  const row = await player(env, link.playerId).pounce(link.pounceId);
  const meta = await player(env, link.playerId).meta();
  if (!row || row.answer === "play" || !meta || meta.forwardTo !== null) return null;
  if (viewer !== undefined && row.to !== null && row.to !== viewer) return null;
  return { id: row.id, from: { name: meta.name, cat: meta.cat }, target: row.target };
}
