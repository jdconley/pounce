/**
 * One table, from the moment its link opens to the end of the game: connecting, the lobby, the
 * game, game over and Play again. It seats this device as the way in asks (a new table, a
 * practice game, a guest's invite), and keeps the socket alive through sleep and lost networks.
 */
import { levelShown, levelsOf } from "@pounce/play-api/rules/phases";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";


import { art } from "../lib/art";
import { buzz } from "../lib/haptics";
import { navigate } from "../lib/router";
import { play } from "../lib/sound";
import { api } from "../net/api";
import { noteGameFinished, reloadForUpdate, setSafeToReload } from "../pwa";
import { addPerson, forgetTable, knownTables, openPassPrompt, rememberTable, useApp } from "../store/app";
import { autoClaimSeat, firstTableMessages, mySeats, practiceMessages } from "../store/lobby";
import { RoomStore, type RoomState } from "../store/room";
import { carryView, setView, showController, showSwitch, viewAfterLayDown, viewOf, type View } from "../store/views";
import { BirdwatchTable } from "../table/birdwatch";
import { BwHowTo } from "../table/bw-help";
import { bwOverTitle, bwStandings, RULE_COPY } from "../table/bw-model";
import { ScoreSheet } from "../table/bw-panels";
import { CatTowerTable } from "../table/cattower";
import { CtController } from "../table/ct-controller";
import { useLatest } from "../table/drag";
import { PurrHowTo } from "../table/purr-help";
import { purrStandings } from "../table/purr-model";
import { PurrPhone } from "../table/purr-watch";
import { seatCat, seatName } from "../table/seat";
import { SwitchView } from "../table/shared";
import { TilesTable } from "../table/tiles";
import { TilesController } from "../table/tiles-controller";
import { TumbleHowTo } from "../tumble/help";
import { TumbleTable } from "../tumble/screen";
import { isTumble, leave, tumbleOf, tumbleWinners, winsWords } from "../tumble/store";

import { Button, Cat, Icon, IconButton, Sheet } from "./common";
import { Lobby } from "./lobby";
import { ShowOnTvSheet, TvIcon } from "./show-on-tv";

import type { RoomView } from "@pounce/play-api/protocol";

export type TableIntent = "host" | "practice" | "guest" | "open";

function useRoom(store: RoomStore): RoomState {
  const [state, setState] = useState(store.state);
  useEffect(() => store.subscribe({ change: setState }), [store]);
  return state;
}

/** `say`: a toast over every screen (app.tsx's), as "On the TV" outlives the sheet that linked it. */
export function TableScreen(props: { code: string; intent: TableIntent; say?: (words: string) => void; near?: string }) {
  const { people } = useApp();
  const store = useMemo(
    () =>
      new RoomStore({
        code: props.code,
        near: props.near,
        token: async () => (await api.credential()).token,
        dropToken: () => undefined,
        reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
      }),
    [props.code],
  );
  const state = useRoom(store);
  const room = state.room;

  useEffect(() => {
    store.start();
    const visible = () => {
      const active = document.visibilityState === "visible";
      store.send({ t: "presence", state: active ? "active" : "background" });
      if (active && !store.socket.connected) store.socket.reconnectNow();
    };
    const online = () => store.socket.reconnectNow();
    const shown = (e: PageTransitionEvent) => {
      if (e.persisted) store.socket.reconnectNow();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", online);
    window.addEventListener("pageshow", shown);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", online);
      window.removeEventListener("pageshow", shown);
      store.stop();
    };
  }, [store]);

  // Seat this device as the way in asks, once.
  const seatedOnce = useRef(false);
  const setupDone = useRef(false);
  useEffect(() => {
    const truth = state.truth;
    const owner = people.owner;
    if (!truth || !owner) return;
    const seated = mySeats(truth).length > 0;
    if (!seated && !seatedOnce.current && truth.status === "lobby") {
      const seat = props.intent === "host" || props.intent === "practice" ? (truth.seats.findIndex((s) => s.kind === "open") >= 0 ? truth.seats.findIndex((s) => s.kind === "open") : autoClaimSeat(truth)) : autoClaimSeat(truth);
      if (seat !== null && seat >= 0) {
        seatedOnce.current = true;
        store.send({ t: "claim", seat, person: { id: owner.id, name: owner.name, cat: owner.cat } });
      }
      return;
    }
    if (seated && !setupDone.current) {
      setupDone.current = true;
      if (props.intent === "practice") for (const m of practiceMessages(truth) ?? []) store.send(m);
      else if (props.intent === "host") {
        // This device's first table ever plays the short game (docs/game-brief.md).
        const first = !knownTables().some((t) => t.code !== props.code);
        for (const m of firstTableMessages(truth, first) ?? []) store.send(m);
      }
    }
  }, [state.truth, people.owner]);

  // A refused claim (someone took the seat first): try once more on the next snapshot.
  useEffect(() => {
    if (state.error?.code === "seat_taken" && mySeats(state.truth ?? ({ seats: [] } as unknown as RoomView)).length === 0) seatedOnce.current = false;
    if (state.error?.code === "pass_required") openPassPrompt();
  }, [state.error?.n]);

  useEffect(() => {
    if (room) rememberTable({ code: room.code, game: room.gameId ?? "cat-tower", name: room.name, at: Date.now() });
  }, [room?.name, room?.code]);

  // New deploys wait for a safe moment: never mid-hand.
  useEffect(() => {
    setSafeToReload(state.phase !== "playing");
    if (state.phase === "needsUpdate") reloadForUpdate();
    if (state.phase === "over") {
      noteGameFinished();
    }
    if (state.phase === "notFound" || state.phase === "closed" || state.phase === "removed") forgetTable(props.code);
  }, [state.phase]);
  useEffect(() => () => setSafeToReload(true), []);

  // Play again: the new table, on the view (Cards or Table) this one was on.
  const playAgain = (code: string) => {
    carryView(props.code, code);
    navigate({ kind: "table", code });
  };
  useEffect(() => {
    if (state.rematch && state.phase === "over" && wantRematch.current) playAgain(state.rematch);
  }, [state.rematch]);
  const wantRematch = useRef(false);

  // Cards (just this phone's hand, the controller) or Table, while a TV shows the table.
  const [view, setViewNow] = useState<View>(() => viewOf(props.code));
  useEffect(() => setViewNow(viewOf(props.code)), [props.code]);
  const changeView = (next: View) => {
    setView(props.code, next);
    setViewNow(next);
  };
  // This phone's player lays down on Cards: the Table, for their groups and the hits, as if they
  // had pressed it (it stays, through a reload, until they press Cards).
  const viewNow = useLatest({ view, changeView });
  useEffect(
    () =>
      store.subscribe({
        event: ({ event: e }, shown) => {
          if (e.kind !== "game" || e.event.kind !== "laidDown" || !shown) return;
          const next = viewAfterLayDown(shown, viewNow.current.view, e.event.seat);
          if (next !== viewNow.current.view) viewNow.current.changeView(next);
        },
      }),
    [store],
  );

  const home = () => navigate({ kind: "home" });
  const [menu, setMenu] = useState<null | "menu" | "scores" | "forfeit" | "howto">(null);
  const [showOnTv, setShowOnTv] = useState(false);
  const offline = state.everConnected && !state.online && ["lobby", "playing", "over", "connecting"].includes(state.phase);

  let body;
  if (state.phase === "notFound" || state.phase === "closed" || state.phase === "locked" || state.phase === "notNear" || state.phase === "removed") {
    const words =
      state.phase === "locked"
        ? "Too many wrong codes. Try again later."
        : state.phase === "notNear"
          ? "Scan the code on the TV."
          : state.phase === "removed"
            ? "The host removed you from this table."
            : state.phase === "closed"
              ? "This table has closed."
              : "No table with that code.";
    body = (
      <main class="screen violet-bg">
        <div class="state">
          <img src={art(state.phase === "locked" ? "state-stalled" : "state-closed")} alt="" />
          <p id="table-refused">{words}</p>
          <Button onClick={home}>
            <Icon name="icon-home" size={28} /> Home
          </Button>
        </div>
      </main>
    );
  } else if (!room) {
    body = (
      <main class="screen violet-bg">
        <div class="state">
          <img class="bob" src={art("state-offline")} alt="" />
          <p>{state.everConnected ? "Reconnecting" : "Finding your table"}</p>
          <Button variant="violet" size="small" onClick={home}>
            Home
          </Button>
        </div>
      </main>
    );
  } else if (room.status === "lobby") {
    body = (
      <Lobby
        store={store}
        room={room}
        kitten={people.band === "kitten"}
        onHome={home}
        onShowOnTv={() => setShowOnTv(true)}
        onAddLocal={async (name, cat) => {
          const person = await addPerson(name, cat);
          // An open seat, else a House Cat's (a person takes it over), else a closed one, opened.
          const truth = store.state.truth ?? room;
          let seat = truth.seats.findIndex((s) => s.kind === "open");
          if (seat < 0) seat = truth.seats.findIndex((s) => s.kind === "bot");
          if (seat < 0) {
            seat = truth.seats.findIndex((s) => s.kind === "closed");
            if (seat < 0) return;
            store.send({ t: "configure", seat, kind: "open" });
          }
          store.send({ t: "claim", seat, person: { id: person.id, name: person.name, cat: person.cat } });
        }}
      />
    );
  } else {
    const isTiles = room.gameId === "tiles";
    const isBird = room.gameId === "birdwatch";
    const isPurr = room.gameId === "purrtrait";
    // Toy Tumble has no Cards view: at a TV table the phone plays its own box, with chips for the rest.
    // Purrtrait is always on its TV and has no table to show on a phone. Neither has a Cards/Table switch.
    const isTumbleRoom = isTumble(room);
    const tvSwitch = !isPurr && !isTumbleRoom && (isBird ? Boolean(room.birdwatch) : isTiles ? Boolean(room.tiles) : room.game !== null) && showSwitch(room);
    const cards = tvSwitch && showController(room, view);
    // Tuna Tiles on Cards: the rack off turn; on your turn the full table, as rearranging it needs
    // it (the same element as on Table, so a draft survives the switch).
    const t = room.tiles;
    const tilesTurn = t !== undefined && t.status === "playing" && mySeats(room).some((s) => s === t.turn && !t.forfeited[s]);
    const controller = cards && (!isTiles || !tilesTurn);
    body = (
      <main class="screen table-screen">
        <div class="room-bg" style={{ backgroundImage: `url(${art("room-bg")})` }} />
        {isPurr ? (
          <PurrPhone store={store} state={state} kitten={people.band === "kitten"} />
        ) : isTumbleRoom ? (
          <TumbleTable store={store} state={state} />
        ) : isBird ? (
          room.birdwatch ? <BirdwatchTable store={store} state={state} sounds={!cards} cards={cards} topInset={tvSwitch && !cards ? SWITCH_STRIP : 0} /> : null
        ) : isTiles && room.tiles ? (
          controller ? (
            <TilesController store={store} state={state} onView={changeView} />
          ) : (
            <TilesTable store={store} state={state} sounds={!cards} topInset={tvSwitch ? SWITCH_STRIP : 0} />
          )
        ) : room.game ? (
          controller ? (
            <CtController store={store} state={state} onView={changeView} />
          ) : (
            <CatTowerTable store={store} state={state} topInset={tvSwitch ? SWITCH_STRIP : 0} />
          )
        ) : null}
        {tvSwitch && (!controller || isBird) ? (
          <div class="view-bar">
            <SwitchView view={view} onChange={changeView} />
          </div>
        ) : null}
        <div class="table-menu">
          <IconButton icon="icon-paw-menu" label="Menu" plain onClick={() => setMenu("menu")} id="table-menu" />
        </div>
        {menu === "menu" ? (
          <Sheet title={room.name} onClose={() => setMenu(null)}>
            <div class="settings">
              <button type="button" class="row" onClick={() => setMenu("scores")}>
                <Icon name="icon-trophy" size={32} />
                <span class="grow">Scores</span>
              </button>
              {mySeats(room).length > 0 && (!isPurr || (room.youAreHost && !room.screen)) ? (
                <button
                  type="button"
                  class="row"
                  id="menu-show-on-tv"
                  onClick={() => {
                    setMenu(null);
                    setShowOnTv(true);
                  }}
                >
                  <TvIcon size={32} />
                  <span class="grow">Show on TV</span>
                </button>
              ) : null}
              {isPurr || isTumbleRoom ? (
                <button type="button" class="row" onClick={() => setMenu("howto")}>
                  <Icon name="icon-play" size={32} />
                  <span class="grow">How to play</span>
                </button>
              ) : isBird && room.options && "rules" in room.options ? (
                <button type="button" class="row" onClick={() => setMenu("howto")}>
                  <Icon name="icon-play" size={32} />
                  <span class="grow">How to play</span>
                  <span class="fine">{RULE_COPY[room.options.rules].name}</span>
                </button>
              ) : (
                <a class="row" href="/support" target="_blank" rel="noopener">
                  <Icon name="icon-play" size={32} />
                  <span class="grow">How to play</span>
                </a>
              )}
              <button type="button" class="row" onClick={home}>
                <Icon name="icon-home" size={32} />
                <span class="grow">Home</span>
              </button>
              {room.status === "playing" && liveSeats(room).length > 0 ? (
                <button type="button" class="row danger" onClick={() => setMenu("forfeit")}>
                  <Icon name="icon-leave" size={32} />
                  <span class="grow">{isTumbleRoom ? "Leave" : "Forfeit"}</span>
                </button>
              ) : null}
            </div>
          </Sheet>
        ) : null}
        {menu === "scores" ? isBird && room.birdwatch ? <ScoreSheet room={room} onClose={() => setMenu(null)} /> : <ScoresSheet room={room} onClose={() => setMenu(null)} /> : null}
        {menu === "howto" && isPurr ? <PurrHowTo onClose={() => setMenu(null)} /> : menu === "howto" && isTumbleRoom ? <TumbleHowTo onClose={() => setMenu(null)} /> : menu === "howto" && room.options && "rules" in room.options ? <BwHowTo rules={room.options.rules} onClose={() => setMenu(null)} /> : null}
        {menu === "forfeit" ? (
          <Sheet title={isTumbleRoom ? "Leave this game?" : "Forfeit this game?"} onClose={() => setMenu(null)}>
            <div class="sheet-actions">
              <p class="fine">{forfeitWords(room)}</p>
              <Button
                wide
                variant="magenta"
                id="forfeit"
                onClick={() => {
                  for (const seat of liveSeats(room)) {
                    if (isTumbleRoom) leave(store, seat);
                    else store.forfeit(seat);
                  }
                  setMenu(null);
                }}
              >
                {isTumbleRoom ? "Leave" : "Forfeit"}
              </Button>
              <Button wide variant="violet" onClick={() => setMenu(null)}>
                Keep playing
              </Button>
            </div>
          </Sheet>
        ) : null}
        {room.status === "over" && isBird ? (
          <BwGameOver
            room={room}
            quiet={cards}
            onHome={home}
            onAgain={() => {
              wantRematch.current = true;
              if (state.rematch) playAgain(state.rematch);
              else store.send({ t: "rematch" });
            }}
          />
        ) : room.status === "over" ? (
          <GameOver
            room={room}
            quiet={cards}
            onHome={home}
            onAgain={() => {
              wantRematch.current = true;
              if (state.rematch) playAgain(state.rematch);
              else store.send({ t: "rematch" });
            }}
          />
        ) : null}
      </main>
    );
  }

  return (
    <>
      {body}
      {showOnTv && room ? (
        <ShowOnTvSheet
          room={room.code}
          onClose={() => setShowOnTv(false)}
          onShown={() => {
            setShowOnTv(false);
            props.say?.("On the TV");
          }}
        />
      ) : null}
      {offline ? (
        <div class="banner offline" role="status">
          <span class="dot" /> {navigator.onLine ? "Reconnecting" : "Offline"}
        </div>
      ) : state.online && state.link === "weak" && state.phase === "playing" ? (
        <div class="banner" role="status">
          <span class="dot" /> Slow connection
        </div>
      ) : null}
    </>
  );
}

/** The strip along the top of the full table the Cards/Table switch takes: the switch and its margin. */
const SWITCH_STRIP = 52;

/** Who won, everyone's place, and Play again (GameOverView.swift). */
/** `quiet`: no fanfare, as the TV cheers (a phone on Cards); the buzz stays. */
function GameOver(props: { room: RoomView; onHome: () => void; onAgain: () => void; quiet?: boolean }) {
  const { room } = props;
  const g = room.game;
  const t = room.tiles;
  const p = room.purrtrait;
  const tt = tumbleOf(room);
  const winners = tt ? tumbleWinners(tt) : (g?.winners ?? t?.winners ?? p?.winners ?? []);
  const forfeited = tt?.left ?? g?.forfeited ?? t?.forfeited ?? p?.out ?? [];
  const seats = room.seats.flatMap((s, i) => (s.kind === "human" || s.kind === "bot" ? [i] : []));
  const rank = p ? purrStandings(room, p).map((r) => r.seat) : [...seats].sort((a, b) => {
    const w = Number(winners.includes(b)) - Number(winners.includes(a));
    if (w) return w;
    if (tt) return (tt.wins[b] ?? 0) - (tt.wins[a] ?? 0) || Number(forfeited[a] ?? false) - Number(forfeited[b] ?? false);
    const f = Number(forfeited[a] ?? false) - Number(forfeited[b] ?? false);
    if (f) return f;
    if (g) return (g.phase[b] ?? 0) - (g.phase[a] ?? 0) || (g.scores[a] ?? 0) - (g.scores[b] ?? 0);
    return (t?.scores[b] ?? 0) - (t?.scores[a] ?? 0);
  });
  const mine = mySeats(room);
  const won = winners.some((w) => mine.includes(w));
  useEffect(() => {
    if (!props.quiet) play(won ? "fanfare" : "leap");
    buzz("win");
  }, []);
  const title = winners.length === 1 ? `${seatName(room.seats[winners[0]!])} wins` : winners.length > 1 ? "A tie" : "Game over";
  return (
    <div class="game-over" role="dialog" aria-label={title}>
      <img class="sunburst" src={art("sunburst")} alt="" />
      <div class="panel over-card">
        <div class="winners">
          {winners.map((w) => (
            <Cat cat={seatCat(room.seats[w])} pose="celebrate" size={120} />
          ))}
        </div>
        <h2 class="title outlined">{title}</h2>
        <ol class="ranks">
          {rank.map((s) => (
            <li class={winners.includes(s) ? "won" : ""}>
              <Cat cat={seatCat(room.seats[s])} pose={winners.includes(s) ? "celebrate" : "idle"} size={40} />
              <span class="who">{seatName(room.seats[s])}</span>
              <span class="detail">
                {tt ? winsWords(tt.wins[s] ?? 0) : forfeited[s] ? "Left" : p ? `${p.scores[s] ?? 0}` : g ? `Level ${levelShown(g.phase[s], levelsOf(g))} · ${g.scores[s] ?? 0}` : `${(t?.scores[s] ?? 0) > 0 ? "+" : ""}${t?.scores[s] ?? 0}`}
              </span>
            </li>
          ))}
        </ol>
        <div class="over-actions">
          <Button variant="ok" onClick={props.onAgain} id="again">
            <Icon name="icon-replay" size={28} /> Play again
          </Button>
          <Button variant="violet" onClick={props.onHome}>
            <Icon name="icon-home" size={28} /> Home
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Birdwatch's game over: the winning side, every side's score, and Play again. */
function BwGameOver(props: { room: RoomView; onHome: () => void; onAgain: () => void; quiet?: boolean }) {
  const { room } = props;
  const rows = bwStandings(room);
  const winners = room.birdwatch?.winners ?? [];
  const won = winners.some((w) => mySeats(room).includes(w));
  useEffect(() => {
    if (!props.quiet) play(won ? "fanfare" : "leap");
    buzz("win");
  }, []);
  const title = bwOverTitle(room);
  return (
    <div class="game-over" role="dialog" aria-label={title}>
      <img class="sunburst" src={art("sunburst")} alt="" />
      <div class="panel over-card">
        <div class="winners">
          {winners.map((w) => (
            <Cat cat={seatCat(room.seats[w])} pose="celebrate" size={winners.length > 1 ? 96 : 120} />
          ))}
        </div>
        <h2 class="title outlined">{title}</h2>
        <ol class="ranks">
          {rows.map((r) => (
            <li class={r.won ? "won" : ""}>
              <span class="bw-cats">
                {r.seats.map((s) => (
                  <Cat cat={seatCat(room.seats[s])} pose={r.won ? "celebrate" : "idle"} size={36} />
                ))}
              </span>
              <span class="who">{r.name}</span>
              <span class="detail">{r.score}</span>
            </li>
          ))}
        </ol>
        <div class="over-actions">
          <Button variant="ok" onClick={props.onAgain} id="again">
            <Icon name="icon-replay" size={28} /> Play again
          </Button>
          <Button variant="violet" onClick={props.onHome}>
            <Icon name="icon-home" size={28} /> Home
          </Button>
        </div>
      </div>
    </div>
  );
}

/** This device's seats still in the game. */
function liveSeats(room: RoomView): number[] {
  // Birdwatch: a seat that leaves goes to a House Cat, so every seat still this device's is live.
  if (room.gameId === "birdwatch") return mySeats(room);
  const out = tumbleOf(room)?.left ?? room.game?.forfeited ?? room.tiles?.forfeited ?? room.purrtrait?.out ?? [];
  return mySeats(room).filter((s) => !out[s]);
}

/** What a forfeit means here, in the words iOS uses (TableMenuSheet.swift). */
function forfeitWords(room: RoomView): string {
  if (room.gameId === "birdwatch") return "A House Cat takes your seat.";
  if (room.gameId === "purrtrait") return "Your turns are skipped. The rest play on.";
  if (isTumble(room)) return "Your wins stay. The rest play on.";
  const out = tumbleOf(room)?.left ?? room.game?.forfeited ?? room.tiles?.forfeited ?? [];
  const mine = new Set(liveSeats(room));
  const rest = room.seats.flatMap((s, i) => ((s.kind === "human" || s.kind === "bot") && !out[i] && !mine.has(i) ? [i] : []));
  if (rest.length === 1) return `${seatName(room.seats[rest[0]!])} wins.`;
  return "You finish last. The rest play on.";
}

/** Everyone's standing (Scores in the iOS table menu). */
function ScoresSheet(props: { room: RoomView; onClose: () => void }) {
  const { room } = props;
  const g = room.game;
  const t = room.tiles;
  const seats = room.seats.flatMap((s, i) => (s.kind === "human" || s.kind === "bot" ? [i] : []));
  return (
    <Sheet title="Scores" onClose={props.onClose}>
      <ol class="ranks">
        {seats.map((s) => (
          <li>
            <Cat cat={seatCat(room.seats[s])} size={40} />
            <span class="who">{seatName(room.seats[s])}</span>
            <span class="detail">
              {room.purrtrait ? `${room.purrtrait.scores[s] ?? 0}` : tumbleOf(room) ? winsWords(tumbleOf(room)!.wins[s] ?? 0) : g ? `Level ${levelShown(g.phase[s], levelsOf(g))} · ${g.scores[s] ?? 0}` : `${t?.rackCounts[s] ?? 0} pieces`}
            </span>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}
