// @vitest-environment happy-dom
/**
 * The Birdwatch table drawn from every snapshot the server's samples hold, as a page that opens
 * mid-hand would (a reload, a second device): nothing is seen first, everything comes from the
 * snapshot. And a refused play puts the card back.
 */
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeAll, describe, expect, test } from "vitest";

import raw from "../../play-api/fixtures/protocol/birdwatch-server-messages.json";
import { RoomSocket } from "../src/net/socket";
import { RoomStore } from "../src/store/room";
import { BirdwatchTable } from "../src/table/birdwatch";
import { TvTable } from "../src/ui/tv/tv-table";

import { Clock, FakeSocket, flush } from "./fake-socket";

import type { ServerMessage } from "@pounce/play-api/protocol";

type Sample = { name: string; message: ServerMessage };
const samples = raw as unknown as Sample[];

beforeAll(() => {
  // happy-dom has no Web Animations or ResizeObserver; the table only needs them to exist.
  (Element.prototype as unknown as { animate: () => unknown }).animate = () => ({ cancel() {}, finished: Promise.resolve(), onfinish: null });
  (Element.prototype as unknown as { getAnimations: () => unknown[] }).getAnimations = () => [];
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  globalThis.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
});

async function storeWith(message: ServerMessage) {
  const clock = new Clock();
  const sockets: FakeSocket[] = [];
  const socket = new RoomSocket({
    code: "BCDFG",
    origin: "http://x",
    token: async () => "tok",
    factory: (url, p) => {
      const s = new FakeSocket(url, p);
      sockets.push(s);
      return s;
    },
    now: () => clock.now,
    setTimer: clock.set,
    clearTimer: clock.clear,
  });
  const store = new RoomStore({ code: "BCDFG", token: async () => "tok", socket, setTimer: clock.set, clearTimer: clock.clear, now: () => clock.now });
  store.start();
  await flush();
  sockets[0]!.open();
  sockets[0]!.receive(message);
  return { store, socket: sockets[0]!, clock };
}

describe("the Birdwatch table from a snapshot", () => {
  const playing = samples.filter((s) => s.message.t === "snapshot" && s.message.room.birdwatch);

  test.each(playing.map((s) => [s.name, s] as const))("%s draws on a phone and on the TV", async (_name, s) => {
    const { store } = await storeWith(s.message);
    const root = document.createElement("div");
    document.body.append(root);
    act(() => render(h(BirdwatchTable, { store, state: store.state }), root));
    const v = store.state.room!.birdwatch!;
    // The strip says every side's score; the trump badge says the trump.
    const strip = root.querySelector("#bw-strip")!.getAttribute("aria-label")!;
    for (const score of v.scores) expect(strip).toContain(String(score));
    if (v.trump) expect(root.querySelector("#bw-trump")!.getAttribute("aria-label")).toContain(v.trump);
    // Only this device's own hand is drawn, and only the cards the server lists may play.
    const mine = Object.values(v.hands).flat();
    const drawn = root.querySelectorAll(".bw-hand-card");
    expect(drawn.length).toBeLessThanOrEqual(mine.length);
    if (v.playable && drawn.length > 0) expect(root.querySelectorAll(".bw-hand-card:not(.dim)").length).toBe(v.playable.length);
    // The partner mark only on the partner's own device, before the reveal.
    expect(root.querySelector("#bw-partner-mark") !== null).toBe(v.youArePartner !== undefined && v.partner === null && drawn.length > 0);
    act(() => render(null, root));

    act(() => render(h(TvTable, { store, state: store.state, offline: false }), root));
    expect(root.querySelector(".bw-hand-card")).toBeNull();
    expect(root.querySelector("#bw-partner-mark")).toBeNull();
    act(() => render(null, root));
    root.remove();
    store.stop();
  });

  test("a refused play puts the card back", async () => {
    const s = samples.find((x) => x.name === "snapshot-play-lead")!;
    const { store, socket } = await storeWith(s.message);
    const root = document.createElement("div");
    document.body.append(root);
    const draw = () => act(() => render(h(BirdwatchTable, { store, state: store.state }), root));
    draw();
    const v = store.state.room!.birdwatch!;
    const card = v.playable![0]!;
    const seat = v.turn!;
    act(() => {
      store.act(seat, { type: "play", card });
    });
    expect(store.state.pending).not.toBeNull();
    socket.receive({ t: "error", code: "must_follow" });
    draw();
    expect(store.state.pending).toBeNull();
    expect(root.querySelectorAll(".bw-hand-card").length).toBe(v.hands[seat]!.length);
    act(() => render(null, root));
    root.remove();
    store.stop();
  });

  test("my turn from an event: nothing dims or plays until the server says which cards may go", async () => {
    const s = samples.find((x) => x.name === "snapshot-play-watching")!;
    const { store, socket } = await storeWith(s.message);
    const mine = Number(Object.keys(store.state.room!.birdwatch!.hands)[0]);
    socket.receive({ t: "event", seq: 999, event: { kind: "birdwatch", event: { kind: "turn", seat: mine } } });
    const root = document.createElement("div");
    document.body.append(root);
    act(() => render(h(BirdwatchTable, { store, state: store.state }), root));
    expect(store.state.room!.birdwatch!.turn).toBe(mine);
    expect(root.querySelector(".bw-table.choosing")).toBeNull();
    expect(root.querySelectorAll(".bw-hand-card.dim").length).toBe(0);
    act(() => render(null, root));
    root.remove();
    store.stop();
  });

  test("the last trick waits in the sky until it is put away, and a later snapshot doesn't bring it back", async () => {
    const s = samples.find((x) => x.name === "snapshot-play-after-trick")!;
    const { store, socket } = await storeWith(s.message);
    const root = document.createElement("div");
    document.body.append(root);
    const draw = () => act(() => render(h(BirdwatchTable, { store, state: store.state }), root));
    draw();
    // Opened mid-hand (a reload, a phone back from a nap): the trick that just ended is up.
    const plate = () => root.querySelector<HTMLButtonElement>("#bw-last");
    expect(plate()).not.toBeNull();
    expect(plate()!.getAttribute("aria-label")).toMatch(/^Last trick, \S+ took it: /);
    expect(root.querySelectorAll(".bw-last:not(.leaving) .bw-last-card")).toHaveLength(4);
    expect(root.querySelectorAll(".bw-last:not(.leaving) .bw-last-card.won")).toHaveLength(1);
    // A tap puts it away.
    act(() => plate()!.click());
    draw();
    expect(plate()).toBeNull();
    // The same trick in the next snapshot stays put away.
    socket.receive({ ...s.message, seq: (s.message as { seq: number }).seq + 1 } as typeof s.message);
    draw();
    expect(plate()).toBeNull();
    act(() => render(null, root));

    // The TV never keeps it.
    act(() => render(h(TvTable, { store, state: store.state, offline: false }), root));
    expect(root.querySelector(".bw-last")).toBeNull();
    act(() => render(null, root));
    root.remove();
    store.stop();
  });

  test("a trick that ends lifts into the sky; playing a card puts it away", async () => {
    const s = samples.find((x) => x.name === "snapshot-play-follow")!;
    const { store, socket, clock } = await storeWith(s.message);
    const root = document.createElement("div");
    document.body.append(root);
    const draw = () => act(() => render(h(BirdwatchTable, { store, state: store.state }), root));
    draw();
    expect(root.querySelector("#bw-last")).toBeNull();
    const v = store.state.room!.birdwatch!;
    const mine = v.turn!;
    const cards = [
      { seat: 1, card: 4 },
      { seat: 2, card: v.playable![0]! },
      { seat: 3, card: 5 },
      { seat: 0, card: 7 },
    ];
    socket.receive({ t: "event", seq: 100, event: { kind: "birdwatch", event: { kind: "trick", winner: 3, cards, points: 10 } } } as never);
    draw();
    expect(root.querySelector("#bw-last")!.getAttribute("aria-label")).toContain("took it");
    expect(root.querySelector(".bw-points")!.textContent).toBe("+10");
    // My card in the next trick: the last one goes.
    socket.receive({ t: "event", seq: 101, event: { kind: "birdwatch", event: { kind: "turn", seat: mine } } } as never);
    socket.receive({ ...s.message, seq: 102, room: { ...(s.message as { room: object }).room, birdwatch: { ...v, trick: [], lastTrick: { cards, winner: 3 }, turn: mine } } } as never);
    act(() => clock.advance(3000));
    draw();
    // Still up: the snapshot after the trick brings the same one.
    expect(root.querySelector("#bw-last")).not.toBeNull();
    expect(store.state.room!.birdwatch!.playable!.length).toBeGreaterThan(0);
    const button = [...root.querySelectorAll<HTMLButtonElement>(".bw-hand-card button")].find((b) => b.getAttribute("aria-disabled") !== "true")!;
    act(() => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    draw();
    expect(store.state.pending).not.toBeNull();
    expect(root.querySelector("#bw-last")).toBeNull();
    act(() => render(null, root));
    root.remove();
    store.stop();
  });
});
