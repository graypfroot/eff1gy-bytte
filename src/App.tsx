import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openSave, PARTY, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib";
import { readingTime, useAccess, useZoomKeys } from "../eff1gy/src/access";
import { AccessDialog } from "../eff1gy/src/components/Access";
import { AppAbout } from "../eff1gy/src/components/Updates";
import type { UpdateStatus } from "../eff1gy/src/desktop";
import { Modal } from "../eff1gy/src/components/Dialog";
import { Icon } from "../eff1gy/src/components/Icon";
import { SlotGrid } from "../eff1gy/src/components/SlotGrid";
import { Toasts } from "../eff1gy/src/components/Toasts";
import { Sprite } from "../eff1gy/src/components/Sprite";
import { formName, slotName } from "../eff1gy/src/components/Storage";
import type { LinkTarget } from "../eff1gy/src/components/ConsoleSaves";
import { deposit, newBank, readBank, writeBank, type Bank, type Entry, type Spot } from "./bank";
import { cleanCode, friends, Gone, Late, type Room, type RoomView } from "./friend";
import { cloud, keysFor, normalize, type Keys } from "./cloud";
import { host, journalSide, type Opened } from "./host";
import { OpenDialog } from "./OpenDialog";
import { TradeShow, type Look } from "./TradeShow";
import { commit, commitBank, prepare, prepareBank } from "./trade";
import { recoverCloud, swapCloud, swapFiles, type CloudIO, type Writes } from "./swap";
import logo from "../assets/logo.png";

interface Side {
  file: Opened;
  save: SaveFile;
}
interface CloudBank {
  number: string;
  keys: Keys;
  bank: Bank;
  etag: string | null;
}
type Which = "a" | "b";

const said = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const nameOf = (s: SaveFile, m: Mon) => (m.isEgg ? "Egg" : m.isNicknamed ? m.nickname : s.data.species[m.species]?.n ?? "?");
const lookOf = (s: SaveFile, m: Mon): Look => ({ species: m.species, form: formName(s, m), shiny: s.isShiny(m), egg: m.isEgg, name: nameOf(s, m) });
const speciesName = (s: SaveFile, n: number) => s.data.species[n]?.n ?? "?";

// writes one side. a console save gets checked first so a game played since is never written over
async function writeSide(file: Opened, bytes: Uint8Array) {
  try {
    await writeOne(file, bytes);
  } catch (e) {
    throw Object.assign(new Error(`Couldn't write ${file.name}: ${said(e).replace(/\.$/, "")}.`), { unsure: !!(e as { unsure?: boolean }).unsure });
  }
}

async function writeOne(file: Opened, bytes: Uint8Array) {
  if (file.link) {
    const now = await host.linkGet(file.link);
    if (now.length !== file.data.length || now.some((b, i) => b !== file.data[i])) {
      throw new Error(`${file.name} changed on the console since Bytte opened it. Nothing was written there.`);
    }
    await host.linkPut(file.link, bytes);
  } else await host.writeSave(file, bytes);
}

const writes: Writes = { begin: (j) => host.tradeBegin(j), end: () => host.tradeEnd(), write: (file, bytes) => writeSide(file, bytes) };
const cloudIO = (keys: Keys): CloudIO => ({
  put: (text, etag, receipt) => cloud(keys).put("bank", new TextEncoder().encode(text), etag, receipt),
  landed: (receipt) => cloud(keys).landed(receipt),
  get: async () => {
    const got = await cloud(keys).get("bank");
    return got ? { text: new TextDecoder().decode(got.data), etag: got.etag } : null;
  },
});

function BoxNav({ label, at, total, go }: { label: string; at: number; total: number; go: (n: number) => void }) {
  return (
    <div className="boxnav">
      <button className="btn ghost icon sm" onClick={() => go((at + total - 1) % total)} aria-label="Previous box">‹</button>
      <span className="boxname">{label}</span>
      <button className="btn ghost icon sm" onClick={() => go((at + 1) % total)} aria-label="Next box">›</button>
    </div>
  );
}

function SavePanel({ side, right, pick, locked, onPick, onOpen, onFriend }: { side: Side | null; right?: boolean; pick: Loc | null; locked?: boolean; onPick: (l: Loc | null) => void; onOpen: () => void; onFriend?: () => void }) {
  const [box, setBox] = useState(0);
  const [party, setParty] = useState(false);
  useEffect(() => {
    if (side) setBox(Math.min(side.save.currentBox, side.save.boxes.length - 1));
    setParty(false);
  }, [side]);
  if (!side) {
    return (
      <section className={"side" + (right ? " right" : "")} aria-label={right ? "Second save" : "First save"}>
        <div className="empty-side">
          <button className="btn primary" onClick={onOpen}><Icon name="folder" size={15} /> Open a save</button>
          {onFriend && <button className="btn" onClick={onFriend}>Trade with a friend</button>}
        </div>
      </section>
    );
  }
  const s = side.save;
  const locs: Loc[] = party ? s.party.map((_, i) => ({ box: PARTY, index: i })) : s.boxes[box].slots.map((_, i) => ({ box, index: i }));
  return (
    <section className={"side" + (right ? " right" : "")} aria-label={right ? "Second save" : "First save"}>
      <div className="panel-head">
        <div className="who">
          <b title={side.file.name}>{side.file.name}</b>
          <span>{s.game} · {s.trainer.name}</span>
        </div>
        <button className="btn ghost sm" disabled={locked} onClick={onOpen}>Change</button>
      </div>
      <div className="panel-head">
        <button className={"btn sm party-toggle" + (party ? " on" : "")} aria-pressed={party} onClick={() => setParty(!party)}>Party</button>
        {!party && <BoxNav label={s.boxes[box].name?.trim() || `Box ${box + 1}`} at={box} total={s.boxes.length} go={setBox} />}
      </div>
      <SlotGrid label={party ? "Party" : s.boxes[box].name?.trim() || `Box ${box + 1}`} cols={party ? 3 : s.boxes[box].slots.length > 20 ? 6 : 4} size={locs.length}
        onTurn={party ? undefined : (d) => setBox((b) => (b + d + s.boxes.length) % s.boxes.length)}
        slot={(i, spot) => {
          const loc = locs[i];
          const m = s.get(loc);
          const on = !!pick && pick.box === loc.box && pick.index === loc.index;
          return (
            <button key={i} {...spot} aria-selected={on} aria-label={slotName(s, m)} title={m ? nameOf(s, m) : undefined} aria-disabled={!m || m.bad || locked} className={"slot" + (m ? " filled" : "") + (on ? " sel" : "")}
              onClick={() => m && !m.bad && !locked && onPick(on ? null : loc)}>
              {m && <Sprite species={m.species} form={formName(s, m)} shiny={s.isShiny(m)} egg={m.isEgg} bad={m.bad} />}
            </button>
          );
        }} />
    </section>
  );
}

function BankPanel({ bank, pick, onPick, onLeave }: { bank: CloudBank; pick: Spot | null; onPick: (s: Spot | null) => void; onLeave: () => void }) {
  const [box, setBox] = useState(0);
  const b = bank.bank.boxes[box];
  const total = bank.bank.boxes.reduce((n, x) => n + x.slots.filter(Boolean).length, 0);
  return (
    <section className="side right cloud" aria-label="Arca Cloud">
      <div className="panel-head">
        <div className="who">
          <b>Arca Cloud</b>
          <span>{total} Pokémon</span>
        </div>
        <button className="btn ghost sm" onClick={onLeave}>Sign out</button>
      </div>
      <div className="panel-head">
        <span />
        <BoxNav label={b.name} at={box} total={bank.bank.boxes.length} go={setBox} />
      </div>
      <SlotGrid label={b.name} cols={6} size={b.slots.length} onTurn={(d) => setBox((x) => (x + d + bank.bank.boxes.length) % bank.bank.boxes.length)}
        slot={(i, spot) => {
          const e = b.slots[i];
          const on = !!pick && pick.box === box && pick.slot === i;
          return (
            <button key={i} {...spot} aria-selected={on} aria-disabled={!e} aria-label={e ? `${e.portable.name}, level ${e.portable.level}${e.portable.shiny ? ", Shiny" : ""}, from ${e.game}` : "Empty"} title={e ? `${e.portable.name} · Lv. ${e.portable.level} · from ${e.game}` : undefined}
              className={"slot" + (e ? " filled" : "") + (on ? " sel" : "")} onClick={() => e && onPick(on ? null : { box, slot: i })}>
              {e && <Sprite species={e.portable.species} form={e.portable.formLabel} shiny={e.portable.shiny} egg={e.egg} />}
            </button>
          );
        }} />
    </section>
  );
}

const onlyIn = (e: Entry) => {
  const b = newBank();
  b.boxes[0].slots[0] = e;
  return b;
};
const lookOfEntry = (e: Entry): Look => ({ species: e.portable.species, form: e.portable.formLabel, shiny: e.portable.shiny, egg: e.egg, name: e.portable.defaultName ? e.portable.name : e.portable.nickname });

function FriendPanel({ room, view, busy, onStart, onJoin, onLeave, onBack }: { room: Room | null; view: RoomView | null; busy: boolean; onStart: () => void; onJoin: (code: string) => void; onLeave: () => void; onBack: () => void }) {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  if (!room) {
    const code = cleanCode(text);
    return (
      <section className="side right friend" aria-label="Trade with a friend">
        <div className="panel-head">
          <div className="who"><b>Trade with a friend</b></div>
          <button className="btn ghost sm" onClick={onBack}>Back</button>
        </div>
        <div className="friend-start">
          <button className="btn primary" disabled={busy} onClick={onStart}>Start a trade</button>
          <div className="or"><span>or join one</span></div>
          <div className="join">
            <input className="field code-field" value={text} maxLength={8} spellCheck={false} placeholder="Code" aria-label="Code" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && code && onJoin(code)} />
            <button className="btn" disabled={busy || !code} onClick={() => code && onJoin(code)}>Join</button>
          </div>
        </div>
      </section>
    );
  }
  const e = view?.theirs ?? null;
  const p = e?.portable;
  const status = !view?.partner ? "Waiting for your friend to join" : !e ? "Your friend is picking" : view.confirmed.them ? "Your friend said yes" : "Your friend picked";
  return (
    <section className="side right friend" aria-label="Trade with a friend">
      <div className="panel-head">
        <div className="who">
          <b>Trade code</b>
          <span role="status">{status}</span>
        </div>
        <button className="btn ghost sm" disabled={busy} onClick={onLeave}>Leave</button>
      </div>
      <button className="code-box" title="Copy" aria-label={`${room.code}, ${copied ? "Copied" : "Copy"}`} onClick={() => void navigator.clipboard.writeText(room.code).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })}>
        <span className="code">{room.code}</span>
        <span className="copy">{copied ? "Copied" : "Copy"}</span>
      </button>
      {e && p ? (
        <div className="offer">
          <div className="offer-top">
            <div className="pic"><Sprite species={p.species} form={p.formLabel} shiny={p.shiny} egg={e.egg} /></div>
            <div className="who">
              <b>{e.egg ? "Egg" : p.defaultName ? p.name : `${p.nickname} (${p.name})`}{p.shiny && <span role="img" aria-label="Shiny"> ★</span>}</b>
              <span>Lv. {p.level} · {e.game}</span>
            </div>
          </div>
          <dl>
            <dt>Trainer</dt><dd>{p.otName}</dd>
            {p.abilityLabel && <><dt>Ability</dt><dd>{p.abilityLabel}</dd></>}
            <dt>Item</dt><dd>{p.itemLabel || "None"}</dd>
            {p.ballLabel && <><dt>Ball</dt><dd>{p.ballLabel}</dd></>}
            <dt>Moves</dt><dd>{p.moves.map((m) => m.name).filter(Boolean).join(", ") || "None"}</dd>
          </dl>
        </div>
      ) : (
        <div className="offer empty" />
      )}
    </section>
  );
}

function PickCard({ look, from, note, lose }: { look: Look | null; from: string; note?: string; lose?: string }) {
  return (
    <div className={"pick-card" + (look ? " on" : "")} key={look ? `${look.species}-${look.name}` : "none"}>
      <div className="pic">{look && <Sprite species={look.species} form={look.form} shiny={look.shiny} egg={look.egg} />}</div>
      <div className="txt">
        <b>{look ? look.name : "Pick one"}</b>
        <span>{from}</span>
        {note && <span className="note">{note}</span>}
        {lose && <span className="note lose">{lose}</span>}
      </div>
    </div>
  );
}

function CloudSignIn({ start, onDone, onClose }: { start: string; onDone: (bank: CloudBank, remember: boolean) => void; onClose: () => void }) {
  const [text, setText] = useState(start);
  const [remember, setRemember] = useState(!!start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    const number = normalize(text);
    if (!number) return setError("That isn't an Arca number. It's 24 letters and numbers, dashes don't matter.");
    setBusy(true);
    setError("");
    try {
      const keys = await keysFor(number);
      const got = await cloud(keys).get("bank");
      if (!got) throw new Error("There's no Arca bank under that number yet. Back up from Arca first.");
      const bank = readBank(new TextDecoder().decode(got.data));
      delete bank.pending;
      delete bank.arrived;
      onDone({ number, keys, bank, etag: got.etag }, remember);
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal label="Use Arca Cloud" onClose={onClose} className="dialog cloud-dialog">
      <h2>Use Arca Cloud</h2>
      <p className="muted" aria-hidden>Your Arca number</p>
      <input className="field" aria-label="Your Arca number" value={text} autoFocus spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void go()} />
      <label><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember it on this PC</label>
      {error && <p className="muted" role="alert" style={{ color: "var(--bad)" }}>{error}</p>}
      <div className="row">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy || !text.trim()} onClick={() => void go()}>{busy ? "Opening…" : "Open my bank"}</button>
      </div>
    </Modal>
  );
}

const UPLOAD = "M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3";
const CLOUD = "M7 18a5 5 0 01-.5-9.97A6 6 0 0118 9a4.5 4.5 0 01-.5 9z";
const SWAP = "M7 7h12l-3-3M17 17H5l3 3";
const glyph = (d: string) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);

interface Showing {
  left: Look;
  right: Look;
  intoLeft: { now: Look; was?: Look };
  intoRight: { now: Look; was?: Look };
  leftLabel: string;
  rightLabel: string;
  result: Promise<string | null>;
}

export function App() {
  const [mode, setMode] = useState<"start" | "files" | "cloud" | "friend">("start");
  const [room, setRoom] = useState<Room | null>(null);
  const [view, setView] = useState<RoomView | null>(null);
  const [sent, setSent] = useState<{ key: string; sum: string } | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [a, setA] = useState<Side | null>(null);
  const [b, setB] = useState<Side | null>(null);
  const [bank, setBank] = useState<CloudBank | null>(null);
  const [pickA, setPickA] = useState<Loc | null>(null);
  const [pickB, setPickB] = useState<Loc | null>(null);
  const [pickBank, setPickBank] = useState<Spot | null>(null);
  const [opening, setOpening] = useState<Which | null>(null);
  const [signIn, setSignIn] = useState<string | null>(null);
  const [showing, setShowing] = useState<Showing | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string; err?: boolean } | null>(null);
  const [access, setAccess] = useState(false);
  useAccess();
  useZoomKeys();
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [about, setAbout] = useState(false);
  const [version, setVersion] = useState("");

  const say = useCallback((text: string, err = false) => {
    setToast({ id: Date.now(), text, err });
    const ms = readingTime(text, err ? 6000 : 3000);
    if (ms < Infinity) setTimeout(() => setToast((t) => (t?.text === text ? null : t)), ms);
  }, []);

  useEffect(() => {
    host.onUpdate(setUpdate);
    void host.updateState().then(setUpdate);
    void host.version().then(setVersion);
  }, []);

  // a trade that got cut off, or whose journal never got cleared, gets finished or put back before anything else.
  // clear is false when it couldn't be sorted out, touched is true when a save on disk changed
  const settle = useCallback(async (): Promise<{ clear: boolean; touched: boolean }> => {
    const r = await host.tradeRecover();
    if (!r) return { clear: true, touched: false };
    if (r.kind === "files") {
      if (r.result === "finished") say(`A trade got cut off before. Bytte finished it, ${r.name} is up to date now.`);
      if (r.result === "stuck") say(`A trade got cut off before and ${r.names?.filter(Boolean).join(" or ")} changed since, so Bytte left both alone. Backups are in Bytte's save-backups folder.`, true);
      return { clear: true, touched: r.result === "finished" };
    }
    const j = r.entry;
    if (r.kind === "friend") {
      const fb = j.b as Extract<typeof j.b, { kind: "friend" }>;
      const room = { code: fb.code, seat: fb.seat };
      if (r.a === "after") {
        await host.tradeEnd();
        void friends().got(room).catch(() => {});
        return { clear: true, touched: false };
      }
      if (r.a !== "before") {
        await host.tradeShelve();
        say(`A trade with a friend got cut off and ${j.a.name} changed since, so Bytte left it alone. Backups are in Bytte's save-backups folder.`, true);
        return { clear: true, touched: false };
      }
      let done = !!fb.done;
      if (!done) {
        try {
          await friends().leave(room);
        } catch (e) {
          if (e instanceof Late) done = true;
          else if (!(e instanceof Gone)) {
            say("A trade with a friend got cut off and the trade server can't be reached right now. Bytte tries again in a bit.", true);
            return { clear: false, touched: false };
          }
        }
      }
      if (done) {
        await host.tradeRedo();
        void friends().got(room).catch(() => {});
        say(`A trade with a friend got cut off. Bytte finished it, ${j.a.name} has your friend's Pokémon now.`);
      }
      await host.tradeEnd();
      return { clear: true, touched: done };
    }
    const cb = j.b as Extract<typeof j.b, { kind: "cloud" }>;
    const how = await recoverCloud(r.a, { etag: cb.etag, text: cb.bank, gave: cb.gave, took: cb.took, receipt: cb.receipt }, cloudIO(await keysFor(cb.number)), () => host.tradeUndo(), () => host.tradeEnd());
    if (how === "undone") say(`A trade with your Arca bank got cut off and couldn't finish, so ${j.a.name} was put back how it was.`);
    if (how === "later") say("A trade with your Arca bank got cut off and the cloud can't be reached right now. Bytte tries again in a bit.", true);
    if (how === "stuck") {
      await host.tradeShelve();
      if (r.a === "after") say(`A trade with your Arca bank got cut off and the bank changed on another PC since, so Bytte can't tell if it went through. Check ${j.a.name} and your bank before trading again. Both versions of the save are in Bytte's save-backups folder.`, true);
      else say(`A trade with your Arca bank got cut off and ${j.a.name} changed since, so Bytte left it alone. Backups are in Bytte's save-backups folder.`, true);
    }
    return { clear: how !== "later", touched: how === "undone" };
  }, [say]);

  useEffect(() => {
    void settle();
  }, [settle]);

  const openInto = useCallback(async (which: Which, get: () => Promise<Opened | null>) => {
    try {
      const got = await get();
      if (!got) return;
      const other = which === "a" ? b : a;
      if (other && ((got.path && got.path === other.file.path) || (got.link && other.file.link && got.link.id === other.file.link.id && got.link.host === other.file.link.host))) {
        return say("That's the save on the other side. Pick a different one.", true);
      }
      const save = await openSave(got.data, got.name);
      if (which === "a") {
        setA({ file: got, save });
        setPickA(null);
      } else {
        setB({ file: got, save });
        setPickB(null);
      }
      setOpening(null);
    } catch (e) {
      say(said(e), true);
    }
  }, [a, b, say]);

  const openLink = useCallback((which: Which, t: LinkTarget) => openInto(which, async () => ({ path: "", name: `${t.game} on your ${t.console}`, data: await host.linkGet(t), link: t })), [openInto]);

  const startFiles = () => {
    setMode("files");
    setOpening("a");
  };
  const startCloud = async () => setSignIn((await host.getCloud()) ?? "");

  // what the trade would do, worked out on the side without touching either save
  const preview = useMemo(() => {
    if (!a || !pickA) return null;
    if (mode === "files" && b && pickB) return prepare(a.save, pickA, b.save, pickB);
    if (mode === "cloud" && bank && pickBank) return prepareBank(a.save, pickA, bank.bank, pickBank);
    if (mode === "friend" && view?.theirs) return prepareBank(a.save, pickA, onlyIn(view.theirs), { box: 0, slot: 0 });
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, a, b, bank, pickA, pickB, pickBank, view?.theirsSum]);

  const lookA = a && pickA && a.save.get(pickA) ? lookOf(a.save, a.save.get(pickA)!) : null;
  const lookB = mode === "friend" ? (view?.theirs ? lookOfEntry(view.theirs) : null) : mode === "files" ? (b && pickB && b.save.get(pickB) ? lookOf(b.save, b.save.get(pickB)!) : null) : bank && pickBank ? (() => {
    const e = bank.bank.boxes[pickBank.box]?.slots[pickBank.slot];
    return e ? { species: e.portable.species, form: e.portable.formLabel, shiny: e.portable.shiny, egg: e.egg, name: e.portable.defaultName ? e.portable.name : e.portable.nickname } : null;
  })() : null;

  // each card is about its own pokemon's trip, so it says what happens when that one lands on the other side
  const noteFor = (card: Which) => {
    if (!preview?.ok) return {};
    const arrival = "intoA" in preview ? (card === "a" ? preview.intoB : preview.intoA) : card === "b" ? preview.intoSave : null;
    if (mode === "friend" && card === "b" && arrival && a) {
      return {
        note: arrival.evolved ? `Evolves into ${speciesName(a.save, arrival.evolved.into)}` : undefined,
        lose: arrival.dropped.length ? `Leaves behind ${arrival.dropped.join(", ")}` : undefined,
      };
    }
    const save = card === "a" ? b?.save : a?.save;
    if (!arrival || !save) return {};
    return {
      note: arrival.evolved ? `Evolves into ${speciesName(save, arrival.evolved.into)}` : undefined,
      lose: arrival.dropped.length ? `Leaves behind ${arrival.dropped.join(", ")}` : undefined,
    };
  };

  // friend rooms: keep an eye on the room, and offer whatever's picked on the left
  const keyOf = (l: Loc | null) => (l ? `${l.box}-${l.index}` : "");
  const job = useRef<null | (() => Promise<void>)>(null);
  const dropRoom = useCallback(() => {
    setRoom(null);
    setView(null);
    setSent(null);
    setWaiting(false);
    job.current = null;
  }, []);

  useEffect(() => {
    if (!room) return;
    let live = true;
    const tick = () =>
      friends().look(room).then((v) => live && setView(v)).catch(async (e) => {
        if (!live || !(e instanceof Gone)) return;
        // gone while we said yes means they backed out first, the trade never happened
        if (waiting) await host.tradeEnd();
        dropRoom();
        say(waiting ? "Your friend left before saying yes. Nothing changed." : "Your friend left the trade.", true);
      });
    void tick();
    const t = setInterval(tick, 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [room, waiting, dropRoom, say]);

  useEffect(() => {
    if (mode !== "friend" || !room || !a || !pickA || waiting) return;
    const m = a.save.get(pickA);
    if (!m) return;
    const e = deposit(newBank(), a.save, m, { box: 0, slot: 0 });
    if ("error" in e) return say(e.error, true);
    let live = true;
    friends().offer(room, e).then((r) => live && setSent({ key: keyOf(pickA), sum: r.sum })).catch((err) => live && say(said(err), true));
    return () => {
      live = false;
    };
  }, [mode, room, a, pickA, waiting, say]);

  useEffect(() => {
    if (waiting && view?.state === "done" && job.current) {
      const run = job.current;
      job.current = null;
      void run();
    }
  }, [waiting, view]);

  const startRoom = async () => {
    setBusy(true);
    try {
      setRoom(await friends().open());
    } catch (e) {
      say(said(e), true);
    } finally {
      setBusy(false);
    }
  };
  const joinRoom = async (code: string) => {
    setBusy(true);
    try {
      setRoom(await friends().join(code));
    } catch (e) {
      say(said(e), true);
    } finally {
      setBusy(false);
    }
  };
  const leaveRoom = async () => {
    if (!room) return;
    try {
      await friends().leave(room);
    } catch (e) {
      // both already said yes, so it goes through
      if (e instanceof Late) return setView((v) => (v ? { ...v, state: "done" } : v));
    }
    if (waiting) await host.tradeEnd();
    dropRoom();
  };

  const reopen = async (side: Side, bytes: Uint8Array): Promise<Side> => ({ file: { ...side.file, data: bytes }, save: await openSave(bytes, side.file.name) });

  const doTrade = useCallback(async () => {
    if (!a || !pickA || !preview?.ok) return;
    const old = await settle();
    if (!old.clear) return;
    if (old.touched) {
      setA(null);
      setB(null);
      setPickA(null);
      setPickB(null);
      return say("Bytte finished an older trade on these saves first. Open them again to pick up the change.", true);
    }
    if (mode === "files" && b && pickB && "intoA" in preview) {
      const beforeA = a.file.data;
      const beforeB = b.file.data;
      const left = lookOf(a.save, a.save.get(pickA)!);
      const right = lookOf(b.save, b.save.get(pickB)!);
      // the trade happens on copies, the screen keeps showing the old saves until both files are written
      const wa = await openSave(beforeA, a.file.name);
      const wb = await openSave(beforeB, b.file.name);
      const p = prepare(wa, pickA, wb, pickB);
      if (!p.ok) return say(p.reason, true);
      const err = commit(wa, pickA, wb, pickB, p);
      if (err) return say(err, true);
      const afterA = wa.export();
      const afterB = wb.export();
      const result = (async () => {
        host.setDirty(true);
        try {
          const ha = { file: a.file, side: await journalSide(a.file, beforeA, afterA), before: beforeA, after: afterA };
          const hb = { file: b.file, side: await journalSide(b.file, beforeB, afterB), before: beforeB, after: afterB };
          return (await swapFiles(writes, ha, hb)).error;
        } finally {
          host.setDirty(false);
        }
      })();
      const evoA = p.intoA.evolved;
      const evoB = p.intoB.evolved;
      setShowing({
        left,
        right,
        intoLeft: { now: lookOf(wa, p.intoA.mon), was: evoA ? { ...right, name: speciesName(wa, evoA.from) } : undefined },
        intoRight: { now: lookOf(wb, p.intoB.mon), was: evoB ? { ...left, name: speciesName(wb, evoB.from) } : undefined },
        leftLabel: a.save.trainer.name || a.file.name,
        rightLabel: b.save.trainer.name || b.file.name,
        result,
      });
      const error = await result;
      if (!error) {
        setA(await reopen(a, afterA));
        setB(await reopen(b, afterB));
      }
      setPickA(null);
      setPickB(null);
      return;
    }
    if (mode === "friend" && room && view?.theirs && view.theirsSum && "intoSave" in preview) {
      if (sent?.key !== keyOf(pickA)) return say("Still sending your Pokémon to your friend, try again in a second.", true);
      const theirs = view.theirs;
      const beforeA = a.file.data;
      const left = lookOf(a.save, a.save.get(pickA)!);
      const right = lookOfEntry(theirs);
      const wa = await openSave(beforeA, a.file.name);
      const p = prepareBank(wa, pickA, onlyIn(theirs), { box: 0, slot: 0 });
      if (!p.ok) return say(p.reason, true);
      const err = commitBank(wa, pickA, p);
      if (err) return say(err, true);
      const afterA = wa.export();
      const side = a;
      // the journal goes down before saying yes, so a crash while waiting still gets sorted out
      try {
        await host.tradeBegin({ a: await journalSide(a.file, beforeA, afterA), b: { kind: "friend", code: room.code, seat: room.seat } });
      } catch (e) {
        return say(said(e), true);
      }
      job.current = async () => {
        // the room's job is done, stop watching it so its cleanup isn't mistaken for the friend leaving
        dropRoom();
        const result = (async () => {
          host.setDirty(true);
          try {
            await host.tradeMark().catch(() => {});
            await writeSide(side.file, afterA);
            await host.tradeEnd();
            void friends().got(room).catch(() => {});
            return null;
          } catch (e) {
            return `${said(e)} Your friend's Pokémon is safe, Bytte writes it in next time it starts.`;
          } finally {
            host.setDirty(false);
          }
        })();
        const evo = p.intoSave.evolved;
        setShowing({
          left,
          right,
          intoLeft: { now: lookOf(wa, p.intoSave.mon), was: evo ? { ...right, name: speciesName(wa, evo.from) } : undefined },
          intoRight: { now: left },
          leftLabel: side.save.trainer.name || side.file.name,
          rightLabel: theirs.portable.otName || "Your friend",
          result,
        });
        const error = await result;
        if (!error) setA(await reopen(side, afterA));
        setPickA(null);
      };
      setWaiting(true);
      try {
        setView(await friends().confirm(room, view.theirsSum));
      } catch (e) {
        if (e instanceof Gone) return;
        // a lost answer might still have counted, so only back out when the room says it didn't
        const now = await friends().look(room).catch(() => null);
        if (now?.confirmed.me) return setView(now);
        if (now?.state === "done") return setView(now);
        job.current = null;
        setWaiting(false);
        await host.tradeEnd();
        say(said(e), true);
      }
      return;
    }
    if (mode === "cloud" && bank && pickBank && "intoSave" in preview) {
      const beforeA = a.file.data;
      const left = lookOf(a.save, a.save.get(pickA)!);
      const right = lookB!;
      const wa = await openSave(beforeA, a.file.name);
      const p = prepareBank(wa, pickA, bank.bank, pickBank);
      if (!p.ok) return say(p.reason, true);
      const err = commitBank(wa, pickA, p);
      if (err) return say(err, true);
      const afterA = wa.export();
      const text = writeBank(p.bank);
      const receipt = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, "0")).join("");
      const marks = { gave: p.bank.boxes[pickBank.box].slots[pickBank.slot]!.id, took: bank.bank.boxes[pickBank.box].slots[pickBank.slot]!.id, receipt };
      let etag = bank.etag;
      let now = p.bank;
      const result = (async () => {
        host.setDirty(true);
        try {
          const ha = { file: a.file, side: await journalSide(a.file, beforeA, afterA), before: beforeA, after: afterA };
          const r = await swapCloud(writes, cloudIO(bank.keys), ha, { number: bank.number, etag: bank.etag, text, ...marks });
          // the screen takes the bank the cloud actually has, so a deposit from another pc can't get written over next time
          if (r.etag && r.text) {
            etag = r.etag;
            now = readBank(r.text);
            delete now.pending;
            delete now.arrived;
          }
          return r.error;
        } finally {
          host.setDirty(false);
        }
      })();
      const evo = p.intoSave.evolved;
      setShowing({
        left,
        right,
        intoLeft: { now: lookOf(wa, p.intoSave.mon), was: evo ? { ...right, name: speciesName(wa, evo.from) } : undefined },
        intoRight: { now: left },
        leftLabel: a.save.trainer.name || a.file.name,
        rightLabel: "Arca Cloud",
        result,
      });
      const error = await result;
      if (!error) {
        setA(await reopen(a, afterA));
        setBank({ ...bank, bank: now, etag });
      }
      setPickA(null);
      setPickBank(null);
    }
  }, [mode, a, b, bank, pickA, pickB, pickBank, preview, lookB, say, settle, room, view, sent, dropRoom]);

  const ready = !!preview?.ok;
  const why = preview && !preview.ok ? preview.reason : null;

  return (
    <div className="bytte">
      <header className="bytte-top">
        <img className="bytte-logo" src={logo} alt="" />
        {mode === "start" ? <b>Bytte</b> : <h1>Bytte</h1>}
        <span className="grow" />
        <button className="btn ghost" onClick={() => setAbout(true)}>About</button>
        <button className="btn ghost" onClick={() => setAccess(true)}>Accessibility</button>
        {mode !== "start" && !waiting && (
          <button className="btn ghost" onClick={() => {
            if (room) void friends().leave(room).catch(() => {});
            dropRoom();
            setMode("start");
            setA(null);
            setB(null);
            setBank(null);
            setPickA(null);
            setPickB(null);
            setPickBank(null);
          }}>Start over</button>
        )}
      </header>

      {update && (update.state === "ready" || update.state === "available") && (
        <div className="bytte-update">
          <span>Bytte {update.version} is out.</span>
          {update.state === "available" ? (
            <a href="https://github.com/graypfroot/eff1gy-bytte/releases/latest" target="_blank" rel="noreferrer">Get it</a>
          ) : (
            <button className="btn sm primary" onClick={() => void host.installUpdate()}>Restart</button>
          )}
        </div>
      )}

      {mode === "start" ? (
        <main className="start">
          <div className="start-inner">
            <div className="start-hero">
              <img src={logo} alt="" />
              <h1>Bytte</h1>
            </div>
            <div className="start-cards">
              <button className="start-card" onClick={startFiles}>
                <span className="glyph">{glyph(UPLOAD)}</span>
                <span className="words"><b>Upload save file</b><span>Trade between two saves</span></span>
              </button>
              <button className="start-card" onClick={() => void startCloud()}>
                <span className="glyph">{glyph(CLOUD)}</span>
                <span className="words"><b>Use Arca Cloud</b><span>Trade with your Arca bank</span></span>
              </button>
            </div>
          </div>
        </main>
      ) : (
        <main className="trade">
          <SavePanel side={a} pick={pickA} locked={waiting} onPick={setPickA} onOpen={() => setOpening("a")} />
          <div className="middle" role="group" aria-label="Trade">
            <PickCard look={lookA} from={a ? a.save.game : mode === "friend" ? "Your save" : "First save"} {...noteFor("a")} />
            {waiting ? (
              <div className="waiting">
                <button className="btn primary trade-btn" disabled>Waiting for your friend</button>
                <button className="btn ghost sm" onClick={() => void leaveRoom()}>Cancel</button>
              </div>
            ) : (
              <button className="btn primary trade-btn" disabled={!ready || (mode === "friend" && sent?.key !== keyOf(pickA))} onClick={() => void doTrade()}>{glyph(SWAP)}Trade</button>
            )}
            <PickCard look={lookB} from={mode === "cloud" ? "Arca Cloud" : mode === "friend" ? (view?.theirs ? view.theirs.game : "Your friend") : b ? b.save.game : "Second save"} {...noteFor("b")} />
            <div className="why" role="status">{why}</div>
          </div>
          {mode === "cloud" && bank ? (
            <BankPanel bank={bank} pick={pickBank} onPick={setPickBank} onLeave={() => {
              setBank(null);
              setMode("start");
              void host.setCloud(null);
            }} />
          ) : mode === "friend" ? (
            <FriendPanel key={room?.code ?? "none"} room={room} view={view} busy={busy} onStart={() => void startRoom()} onJoin={(c) => void joinRoom(c)} onLeave={() => void leaveRoom()} onBack={() => {
              if (room) void friends().leave(room).catch(() => {});
              dropRoom();
              setMode("files");
            }} />
          ) : (
            <SavePanel side={b} right pick={pickB} onPick={setPickB} onOpen={() => setOpening("b")} onFriend={() => {
              setMode("friend");
              setB(null);
              setPickB(null);
            }} />
          )}
        </main>
      )}

      {opening && (
        <OpenDialog
          onFile={() => void openInto(opening, () => host.openSave())}
          onLink={(t) => void openLink(opening, t)}
          onEmu={(p) => void openInto(opening, () => host.readFound(p))}
          onClose={() => setOpening(null)}
        />
      )}

      {signIn !== null && (
        <CloudSignIn
          start={signIn}
          onClose={() => setSignIn(null)}
          onDone={(cb, remember) => {
            void host.setCloud(remember ? cb.number : null);
            setBank(cb);
            setSignIn(null);
            setMode("cloud");
            if (!a) setOpening("a");
          }}
        />
      )}

      {showing && <TradeShow {...showing} onClose={(error) => {
        setShowing(null);
        if (error) say(error, true);
      }} />}

      {access && <AccessDialog onClose={() => setAccess(false)} />}
      {about && (
        <AppAbout name="Eff1gy Bytte" logo={logo} version={version} status={update} repo="eff1gy-bytte" onClose={() => setAbout(false)}
          onCheck={() => void host.checkUpdates().then(setUpdate)} onInstall={() => void host.installUpdate()}>
          <p>Trades between saves, your Arca bank and friends. Bob's Burgers is © Fox.</p>
        </AppAbout>
      )}
      <Toasts list={toast ? [toast] : []} onDrop={() => setToast(null)} />
    </div>
  );
}
