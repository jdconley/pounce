import worker from "../src/index";
import { appStoreNotification } from "../src/kittens/kittens";
import { syncPass } from "../src/pass/pass";

import type { Env } from "../src/env";

export { BoardTokens } from "../src/daily/board-tokens";
export { DailyPuzzle } from "../src/daily/puzzle-do";
export { DailyRun } from "../src/daily/run-do";
export { Consents } from "../src/kittens/consents";
export { KittenIndex } from "../src/kittens/kitten-index";
export { DeviceIndex } from "../src/room/device-index";
export { GameRoom } from "../src/room/game-room";
export { Identities } from "../src/players/identities";
export { Limiter } from "../src/safety/limiter";
export { Reports } from "../src/safety/reports";
export { Links } from "../src/links/links";
export { PassTransactions } from "../src/pass/pass-tx";
export { Player } from "../src/players/player";
export { Pair } from "../src/streaks/pair";
export { ScreenLinks } from "../src/screens/screen-links";

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const q = (k: string) => url.searchParams.get(k) ?? "";
    if (url.pathname === "/__test/pass-sync") {
      const { deviceId, body, roots, now } = (await request.json()) as {
        deviceId: string;
        body: unknown;
        roots: string[];
        now?: number;
      };
      const res = await syncPass(env, deviceId, body, roots, now ?? Date.now(), (w) => ctx?.waitUntil(w));
      return "ok" in res ? Response.json(res.ok) : Response.json({ error: res.error }, { status: res.status });
    }
    if (url.pathname === "/__test/appstore") {
      const { roots, body, now } = (await request.json()) as { roots: string[]; body: unknown; now?: number };
      return appStoreNotification(env, body, roots, now ?? Date.now());
    }
    if (url.pathname === "/__test/set-trial") {
      const deviceId = q("device");
      const trialStartedAt = Number(q("at"));
      await env.DEVICES.get(env.DEVICES.idFromName(deviceId)).updatePass({ trialStartedAt }, Date.now(), null);
      return new Response(null, { status: 204 });
    }
    return worker.fetch(request, env, ctx);
  },
};
