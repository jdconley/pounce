import { parseRoomName } from "@pounce/play-api/room/names";
import { FULL_LEVELS, SHORT_LEVELS } from "@pounce/play-api/rules/phases";
import { useEffect, useState } from "preact/hooks";


import { art, RINGS } from "../lib/art";
import { titleOf } from "../lib/catalog";
import { buzz } from "../lib/haptics";
import { play } from "../lib/sound";
import { reach } from "../store/app";
import { catsMessage, inviteMessages, keepSeatOpen, lengthMessage, lengthOf, mySeats, oneSeatPerDevice, practiceMessages, removeMessage, rulesMessage, seatToAdd, startClosingOpenSeats, startLit, startWords, swapMessage } from "../store/lobby";
import { BwHowTo } from "../table/bw-help";
import { lobbyRibbons, RULE_COPY, RULES_ORDER } from "../table/bw-model";
import { PurrHowTo } from "../table/purr-help";
import { clock, isPurr, TIMERS, timerMessage, timerOf } from "../table/purr-model";
import { seatCat, seatKeys, seatName, seatPose } from "../table/seat";
import { TumbleHowTo } from "../tumble/help";
import { catsOf, CATS_WORDS, isTumble, type Cats } from "../tumble/store";

import { useArrange } from "./arrange";
import { Button, Cat, Icon, IconButton, learnTip, Sheet, Tip, tipLearned, useTipsVersion } from "./common";
import { NameScreen } from "./firstrun";
import { QrCode } from "./qr";
import { phoneRing, ringSpots } from "./ring";
import { TvIcon } from "./show-on-tv";

import type { RoomStore } from "../store/room";
import type { RoomView } from "@pounce/play-api/protocol";

export const inviteLink = (code: string): string => `${location.origin}/j/${code}`;

export function Lobby(props: {
  store: RoomStore;
  room: RoomView;
  kitten: boolean;
  onHome: () => void;
  onAddLocal: (name: string, cat: number) => Promise<void>;
  /** Show on TV: the sheet that types a TV's code (table-screen.tsx owns it). */
  onShowOnTv: () => void;
}) {
  const { store, room } = props;
  const [sheet, setSheet] = useState<null | "add" | "qr" | "local" | "rename" | "howto" | { seat: number }>(null);
  /** Swap seats: the first seat picked, waiting for the second. */
  const [swapFrom, setSwapFrom] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  useTipsVersion();
  // The rug is the table: its seats in play order round it, clockwise, this device's first at the bottom.
  const shown = room.seats.map((s, i) => ({ s, i })).filter(({ s }) => s.kind !== "closed");
  const keys = seatKeys(shown.map(({ s }) => s));
  const mine = mySeats(room);
  const viewer = Math.max(0, shown.findIndex(({ i }) => i === mine[0]));
  const spots = ringSpots(shown.length, viewer, phoneRing(shown.length));
  const seated = mine.length > 0;
  const add = seatToAdd(room);
  const lit = startLit(room);
  const words = startWords(room);
  const game = room.gameId ?? "cat-tower";
  const bird = game === "birdwatch";
  const tower = game === "cat-tower";
  const length = lengthOf(room);
  const rules = room.options && "rules" in room.options ? room.options.rules : "official";
  // Toy Tumble: one seat per device, and the House Cats' level once a cat is seated.
  const tumble = isTumble(room);
  const cats = catsOf(room);
  const localSeat = !oneSeatPerDevice(room);
  const ribbons = bird ? lobbyRibbons(room) : new Map<number, string>();
  const host = room.youAreHost && seated;
  // Purrtrait: one room, one TV. Players join from the TV's code; the host can remove one.
  const purr = isPurr(room);
  const timer = timerOf(room);
  const keepOpen = keepSeatOpen(room);
  const swap = (a: number, b: number) => {
    store.send(swapMessage(a, b));
    learnTip("lobby.arrange");
  };
  // The host drags a seat onto another to match the real table.
  const arrange = useArrange({ enabled: host, spots: new Map(keys.map((k, n) => [k, spots[n]!])), onSwap: swap });
  const filled = room.seats.filter((s) => s.kind === "human" || s.kind === "bot").length;
  // One tip at a time: adding players first, then arranging them, then Start.
  const addTip = !purr && seated && !room.seats.some((s) => s.kind === "human" && !s.yours) && !tipLearned("lobby.add");
  const arranging = host && filled >= 3 && !addTip && !tipLearned("lobby.arrange");
  // The tip points at your own cat, at the bottom: below it, it covers no other seat.
  const pointAt = shown[viewer]?.s.yours ? shown[viewer]!.i : undefined;
  useEffect(() => {
    for (const m of keepOpen ?? []) store.send(m);
  }, [JSON.stringify(keepOpen)]);

  const send = (messages: Parameters<RoomStore["send"]>[0][] | null) => {
    for (const m of messages ?? []) store.send(m);
  };

  const start = () => {
    if (!lit) {
      play("nope");
      buzz("nope");
      return;
    }
    send(startClosingOpenSeats(room) ?? [{ t: "start" }]);
  };

  const share = async () => {
    send(inviteMessages(room));
    reach("invite_sent");
    const url = inviteLink(room.code);
    const text = `Come play ${titleOf(game)} with me on Pounce.`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Pounce", text, url });
        return;
      }
    } catch {
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setSheet("qr");
    }
  };

  const houseCat = () => {
    if (add === null) return;
    store.send({ t: "configure", seat: add, kind: "bot" });
    setSheet(null);
  };

  return (
    <main class="screen lobby">
      <div class="room-bg" style={{ backgroundImage: `url(${art("room-bg")})` }} />
      <header class="lobby-top">
        <IconButton icon="icon-back" label="Home" onClick={props.onHome} />
        <button type="button" class="chip table-name" onClick={() => !props.kitten && seated && setSheet("rename")} aria-label={`Table: ${room.name}${props.kitten ? "" : ". Rename"}`}>
          <span>{room.name}</span>
        </button>
        {purr ? null : (
          <button type="button" class="chip code-chip outlined" onClick={() => setSheet("qr")} aria-label={`${room.code}: table code. Show QR code`}>
            {room.code}
          </button>
        )}
      </header>

      <div class="rug-stage">
        <div class={`lobby-rug ${shown.length > 6 ? "packed" : shown.length > 4 ? "crowded" : ""}`} ref={arrange.rug}>
          <img class="rug-art" src={art("rug")} alt="" />
          {shown.map(({ s, i }, k) => {
            const [x, y] = spots[k] ?? [0.5, 0.5];
            const ribbon = ribbons.get(i);
            const label =
              swapFrom !== null
                ? i === swapFrom
                  ? `${seatName(s)}. Cancel swap`
                  : s.kind === "open"
                    ? "Swap with open seat"
                    : `Swap with ${seatName(s)}`
                : s.kind === "open"
                  ? "Open seat. Add a player"
                  : `${seatName(s)}${s.kind === "bot" ? "" : s.yours ? ", on this device" : ", on another device"}`;
            const classes = [
              "lobby-seat",
              s.kind,
              ribbon ? "ribboned" : "",
              swapFrom === i ? "swapping" : "",
              swapFrom !== null && swapFrom !== i ? "swap-target" : "",
              // At the top or the bottom of the ring there is room for a longer name.
              Math.abs(x - 0.5) < 0.15 ? "middle" : "",
              host ? "arrangeable" : "",
              arrange.lifted === i ? "lifted" : "",
              arrange.over === i ? "drop-target" : "",
            ];
            return (
              <button
                key={keys[k]}
                type="button"
                class={classes.filter(Boolean).join(" ")}
                style={{ left: `${x * 100}%`, top: `${y * 100}%`, ["--ring" as string]: RINGS[i % RINGS.length], ["--ribbon" as string]: ribbon ?? "transparent" }}
                aria-label={label}
                id={s.kind === "open" && i === add ? "open-seat" : i === pointAt ? "arrange-seat" : undefined}
                data-seat={i}
                {...arrange.bind(keys[k]!, i)}
                onClick={() => {
                  if (arrange.takeClick()) return;
                  play("pop", 0.5);
                  buzz("tap");
                  if (swapFrom !== null) {
                    if (swapFrom !== i) swap(swapFrom, i);
                    setSwapFrom(null);
                  } else if (s.kind === "open") setSheet("add");
                  else if (seated && (s.kind === "bot" || s.yours || host)) setSheet({ seat: i });
                }}
              >
                {s.kind === "open" ? (
                  <span class="cushion open">
                    <Icon name="chip-plus" size={44} />
                  </span>
                ) : (
                  <>
                    <span class="cushion" />
                    <Cat cat={seatCat(s)} pose={seatPose(s, false)} />
                    <span class={`seat-badge ${s.kind === "bot" ? "bot" : s.yours ? "phone" : "remote"}`}>
                      <Icon name={s.kind === "bot" ? "badge-bot" : s.yours ? "badge-phone" : "badge-remote"} size={26} />
                    </span>
                    <span class="name-tag">{seatName(s)}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {bird ? (
        <section class="bw-rules panel" aria-label="Rules" id="bw-rules">
          <div class="bw-pills" role="radiogroup" aria-label="Rules">
            {RULES_ORDER.map((r) => (
              <button
                type="button"
                role="radio"
                aria-checked={r === rules}
                class={`bw-pill ${r === rules ? "on" : ""}`}
                disabled={!host && r !== rules}
                onClick={() => {
                  if (!host || r === rules) return;
                  play("pop", 0.5);
                  buzz("tap");
                  store.send(rulesMessage(r));
                }}
              >
                {RULE_COPY[r].name}
              </button>
            ))}
          </div>
          <p class="bw-rules-line">
            <span>{RULE_COPY[rules].line}</span>
            <button type="button" class="link" onClick={() => setSheet("howto")}>
              How to play
            </button>
          </p>
        </section>
      ) : null}

      {purr ? (
        <section class="purr-lobby panel" aria-label="Table" id="purr-lobby">
          <div class="bw-pills" role="radiogroup" aria-label="Turn time" id="purr-timer">
            {TIMERS.map((t) => (
              <button
                type="button"
                role="radio"
                aria-checked={t === timer}
                class={`bw-pill ${t === timer ? "on" : ""}`}
                disabled={!host && t !== timer}
                onClick={() => {
                  if (!host || t === timer) return;
                  play("pop", 0.5);
                  buzz("tap");
                  store.send(timerMessage(t));
                }}
              >
                {clock(t * 1000)}
              </button>
            ))}
          </div>
          <p class="purr-join-line">
            <Icon name="icon-qr" size={30} />
            <span>Scan the code on the TV.</span>
          </p>
          <div class="purr-lobby-actions">
            <button type="button" class="choice" onClick={() => setSheet("local")} disabled={!seated || room.seats.every((s) => s.kind === "human")} id="purr-this-device">
              <Icon name="icon-phone" size={34} />
              <span>This device</span>
            </button>
            {host && !room.screen ? (
              <button type="button" class="choice tv-choice" id="show-on-tv" onClick={props.onShowOnTv}>
                <TvIcon size={34} />
                <span>Show on TV</span>
              </button>
            ) : null}
            <button type="button" class="choice" onClick={() => setSheet("howto")}>
              <Icon name="icon-play" size={34} />
              <span>How to play</span>
            </button>
          </div>
        </section>
      ) : null}

      {tumble ? (
        <section class="bw-rules panel" aria-label="House Cats" id="tt-cats">
          {room.seats.some((s) => s.kind === "bot") ? (
            <div class="bw-pills" role="radiogroup" aria-label="House Cats">
              {(["easy", "quick"] as Cats[]).map((c) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={c === cats}
                  class={`bw-pill ${c === cats ? "on" : ""}`}
                  disabled={!host && c !== cats}
                  onClick={() => {
                    if (!host || c === cats) return;
                    play("pop", 0.5);
                    buzz("tap");
                    store.send(catsMessage(c));
                  }}
                >
                  {CATS_WORDS[c]}
                </button>
              ))}
            </div>
          ) : null}
          <p class="bw-rules-line">
            <button type="button" class="link" onClick={() => setSheet("howto")}>
              How to play
            </button>
          </p>
        </section>
      ) : null}

      <section class={`add-bar panel ${purr ? "hidden" : ""}`} aria-label="Add a player" id="add-bar" hidden={purr}>
        <h2 class="add-title">Add a player</h2>
        <div class="add-choices">
          <button type="button" class="choice" onClick={() => { send(inviteMessages(room)); reach("invite_sent"); setSheet("qr"); }} disabled={!seated}>
            <Icon name="icon-qr" size={40} />
            <span>Same room</span>
          </button>
          <button type="button" class="choice" onClick={() => void share()} disabled={!seated}>
            <Icon name="icon-share" size={40} />
            {copied ? (
              <span class="flash-life" onAnimationEnd={() => setCopied(false)}>
                Link copied
              </span>
            ) : (
              <span>Far away</span>
            )}
          </button>
          {localSeat ? (
            <button type="button" class="choice" onClick={() => setSheet("local")} disabled={!seated || room.seats.every((s) => s.kind === "human")}>
              <Icon name="icon-phone" size={40} />
              <span>This device</span>
            </button>
          ) : null}
          <button type="button" class="choice" onClick={houseCat} disabled={!seated || add === null}>
            <Icon name="badge-bot" size={40} />
            <span>House Cat</span>
          </button>
          <button type="button" class="choice tv-choice" id="show-on-tv" onClick={props.onShowOnTv} disabled={!seated}>
            <TvIcon size={40} />
            <span>Show on TV</span>
          </button>
        </div>
      </section>

      {tower ? (
        <div class="lobby-length">
          <div class="bw-pills" role="radiogroup" aria-label="Game length" id="ct-length">
            {([SHORT_LEVELS, FULL_LEVELS] as const).map((n) => (
              <button
                type="button"
                role="radio"
                aria-checked={n === length}
                class={`bw-pill ${n === length ? "on" : ""}`}
                disabled={!host && n !== length}
                onClick={() => {
                  if (!host || n === length) return;
                  play("pop", 0.5);
                  buzz("tap");
                  store.send(lengthMessage(n));
                }}
              >
                {n} levels
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div class="start-row">
        {swapFrom !== null ? (
          <p class="start-words" aria-live="polite">
            Tap a seat to swap
          </p>
        ) : words ? (
          <p class="start-words">{words}</p>
        ) : null}
        <Button size="big" wide id="start" disabled={!lit} onClick={start}>
          <Icon name="icon-play" size={34} /> Start
        </Button>
      </div>

      <Tip id="lobby.add" anchor="add-bar" text="Pick how the next player joins." show={addTip} />
      <Tip id="lobby.arrange" anchor="arrange-seat" place="below" text="Drag cats to match your table." show={arranging && pointAt !== undefined && swapFrom === null && arrange.lifted === null} />
      <Tip id="lobby.start" anchor="start" text="Everyone's here? Tap Start." show={!arranging && lit && room.seats.filter((s) => s.kind === "human").length > 1} />

      {sheet === "qr" ? (
        <Sheet title="Scan to join" onClose={() => setSheet(null)}>
          <QrCard code={room.code} />
          <Button wide variant="teal" onClick={() => void share()}>
            <Icon name="icon-share" size={28} />{" "}
            {copied ? (
              <span class="flash-life" onAnimationEnd={() => setCopied(false)}>
                Link copied
              </span>
            ) : (
              "Send link"
            )}
          </Button>
        </Sheet>
      ) : null}
      {sheet === "add" ? (
        <Sheet title="Add a player" onClose={() => setSheet(null)}>
          <div class="add-choices big">
            <button type="button" class="choice" onClick={() => setSheet("qr")}>
              <Icon name="icon-qr" size={48} />
              <span>Same room</span>
            </button>
            <button type="button" class="choice" onClick={() => void share()}>
              <Icon name="icon-share" size={48} />
              <span>Far away</span>
            </button>
            {localSeat ? (
              <button type="button" class="choice" onClick={() => setSheet("local")}>
                <Icon name="icon-phone" size={48} />
                <span>This device</span>
              </button>
            ) : null}
            <button type="button" class="choice" onClick={houseCat}>
              <Icon name="badge-bot" size={48} />
              <span>House Cat</span>
            </button>
          </div>
        </Sheet>
      ) : null}
      {sheet === "local" ? (
        <div class="overlay-screen">
          <NameScreen
            kitten={props.kitten}
            invite={null}
            title="Who's playing here?"
            onCancel={() => setSheet(null)}
            onDone={async (name, cat) => {
              await props.onAddLocal(name, cat);
              setSheet(null);
            }}
          />
        </div>
      ) : null}
      {sheet === "howto" ? purr ? <PurrHowTo onClose={() => setSheet(null)} /> : tumble ? <TumbleHowTo onClose={() => setSheet(null)} /> : <BwHowTo rules={rules} onClose={() => setSheet(null)} /> : null}
      {sheet === "rename" ? <RenameSheet current={room.name} onClose={() => setSheet(null)} onRename={(name) => store.send({ t: "rename", name })} /> : null}
      {typeof sheet === "object" && sheet !== null ? (
        <Sheet title={seatName(room.seats[sheet.seat])} onClose={() => setSheet(null)}>
          <div class="sheet-actions">
            {host ? (
              <Button
                wide
                variant="teal"
                id="swap-seats"
                onClick={() => {
                  setSwapFrom(sheet.seat);
                  setSheet(null);
                }}
              >
                <Icon name="icon-swap" size={28} /> Swap seats
              </Button>
            ) : null}
            {purr && host && room.seats[sheet.seat]?.kind === "human" && !room.seats[sheet.seat]?.yours ? (
              <Button
                wide
                variant="magenta"
                id="remove-seat"
                onClick={() => {
                  store.send(removeMessage(sheet.seat));
                  setSheet(null);
                }}
              >
                <Icon name="icon-remove" size={28} /> Remove
              </Button>
            ) : null}
            {room.seats[sheet.seat]?.kind === "human" && !room.seats[sheet.seat]?.yours ? null : room.seats[sheet.seat]?.kind === "bot" ? (
              <Button wide variant="magenta" onClick={() => { store.send({ t: "configure", seat: sheet.seat, kind: "open" }); setSheet(null); }}>
                Remove House Cat
              </Button>
            ) : (
              <Button wide variant="magenta" onClick={() => { store.send({ t: "leave", seat: sheet.seat }); setSheet(null); }}>
                Leave this seat
              </Button>
            )}
          </div>
        </Sheet>
      ) : null}
    </main>
  );
}

function QrCard(props: { code: string }) {
  return (
    <div class="qr-card">
      <QrCode url={inviteLink(props.code)} label="QR code for this table" />
      <p class="qr-code outlined" aria-label={`Code ${props.code.split("").join(" ")}`}>
        {props.code}
      </p>
    </div>
  );
}

function RenameSheet(props: { current: string; onClose: () => void; onRename: (name: string) => void }) {
  const [name, setName] = useState(props.current);
  const clean = parseRoomName(name);
  return (
    <Sheet title="Name this table" onClose={props.onClose}>
      <form
        class="sheet-actions"
        onSubmit={(e) => {
          e.preventDefault();
          if (clean) {
            props.onRename(clean);
            props.onClose();
          }
        }}
      >
        <label class="sr-only" for="table-name">
          Table name
        </label>
        <input id="table-name" class="field" value={name} maxLength={30} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <Button type="submit" wide variant="ok" disabled={!clean}>
          Save
        </Button>
      </form>
    </Sheet>
  );
}

/** Starts a practice game once seated: a House Cat, the other seats closed, dealt. */
export function startPractice(store: RoomStore, room: RoomView): boolean {
  const messages = practiceMessages(room);
  if (!messages) return false;
  for (const m of messages) store.send(m);
  return true;
}
