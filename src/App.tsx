import { useCallback, useEffect, useMemo, useState } from "react";
import { openSave, PARTY, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib";
import { Icon } from "../eff1gy/src/components/Icon";
import { Sprite } from "../eff1gy/src/components/Sprite";
import { formName } from "../eff1gy/src/components/Storage";
import type { LinkTarget } from "../eff1gy/src/components/ConsoleSaves";
import { readBank, writeBank, type Bank, type Spot } from "./bank";
import { cloud, Conflict, keysFor, normalize, type Keys } from "./cloud";
import { host, journalSide, type Opened } from "./host";
import { OpenDialog } from "./OpenDialog";
import { TradeShow, type Look } from "./TradeShow";
import { commit, commitBank, prepare, prepareBank } from "./trade";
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
    throw new Error(`Couldn't write ${file.name}: ${said(e).replace(/\.$/, "")}.`);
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

function BoxNav({ label, at, total, go }: { label: string; at: number; total: number; go: (n: number) => void }) {
  return (
    <div className="boxnav">
      <button className="btn ghost icon sm" onClick={() => go((at + total - 1) % total)} aria-label="Previous box">‹</button>
      <span className="boxname">{label}</span>
      <button className="btn ghost icon sm" onClick={() => go((at + 1) % total)} aria-label="Next box">›</button>
    </div>
  );
}

function SavePanel({ side, right, pick, onPick, onOpen }: { side: Side | null; right?: boolean; pick: Loc | null; onPick: (l: Loc | null) => void; onOpen: () => void }) {
  const [box, setBox] = useState(0);
  const [party, setParty] = useState(false);
  useEffect(() => {
    if (side) setBox(Math.min(side.save.currentBox, side.save.boxes.length - 1));
    setParty(false);
  }, [side]);
  if (!side) {
    return (
      <section className={"side" + (right ? " right" : "")}>
        <div className="empty-side">
          <button className="btn primary" onClick={onOpen}><Icon name="folder" size={15} /> Open a save</button>
        </div>
      </section>
    );
  }
  const s = side.save;
  const locs: Loc[] = party ? s.party.map((_, i) => ({ box: PARTY, index: i })) : s.boxes[box].slots.map((_, i) => ({ box, index: i }));
  return (
    <section className={"side" + (right ? " right" : "")}>
      <div className="panel-head">
        <div className="who">
          <b title={side.file.name}>{side.file.name}</b>
          <span>{s.game} · {s.trainer.name}</span>
        </div>
        <button className="btn ghost sm" onClick={onOpen}>Change</button>
      </div>
      <div className="panel-head">
        <button className={"btn sm party-toggle" + (party ? " on" : "")} onClick={() => setParty(!party)}>Party</button>
        {!party && <BoxNav label={s.boxes[box].name?.trim() || `Box ${box + 1}`} at={box} total={s.boxes.length} go={setBox} />}
      </div>
      <div className="grid" style={{ "--cols": party ? 3 : s.boxes[box].slots.length > 20 ? 6 : 4 } as React.CSSProperties}>
        {locs.map((loc) => {
          const m = s.get(loc);
          const on = !!pick && pick.box === loc.box && pick.index === loc.index;
          return (
            <button key={`${loc.box}-${loc.index}`} title={m ? nameOf(s, m) : undefined} disabled={!m || m.bad} className={"slot" + (m ? " filled" : "") + (on ? " sel" : "")} onClick={() => onPick(on ? null : loc)}>
              {m && <Sprite species={m.species} form={formName(s, m)} shiny={s.isShiny(m)} egg={m.isEgg} bad={m.bad} />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function BankPanel({ bank, pick, onPick, onLeave }: { bank: CloudBank; pick: Spot | null; onPick: (s: Spot | null) => void; onLeave: () => void }) {
  const [box, setBox] = useState(0);
  const b = bank.bank.boxes[box];
  const total = bank.bank.boxes.reduce((n, x) => n + x.slots.filter(Boolean).length, 0);
  return (
    <section className="side right cloud">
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
      <div className="grid" style={{ "--cols": 6 } as React.CSSProperties}>
        {b.slots.map((e, i) => {
          const on = !!pick && pick.box === box && pick.slot === i;
          return (
            <button key={i} disabled={!e} title={e ? `${e.portable.name} · Lv. ${e.portable.level} · from ${e.game}` : undefined} className={"slot" + (e ? " filled" : "") + (on ? " sel" : "")} onClick={() => onPick(on ? null : { box, slot: i })}>
              {e && <Sprite species={e.portable.species} form={e.portable.formLabel} shiny={e.portable.shiny} egg={e.egg} />}
            </button>
          );
        })}
      </div>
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
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog cloud-dialog">
        <h2>Use Arca Cloud</h2>
        <p className="muted">Your Arca number</p>
        <input className="field" value={text} autoFocus spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void go()} />
        <label><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember it on this PC</label>
        {error && <p className="muted" style={{ color: "var(--bad)" }}>{error}</p>}
        <div className="row">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !text.trim()} onClick={() => void go()}>{busy ? "Opening…" : "Open my bank"}</button>
        </div>
      </div>
    </div>
  );
}

const UPLOAD = "M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3";
const CLOUD = "M7 18a5 5 0 01-.5-9.97A6 6 0 0118 9a4.5 4.5 0 01-.5 9z";
const SWAP = "M7 7h12l-3-3M17 17H5l3 3";
const glyph = (d: string) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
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
  const [mode, setMode] = useState<"start" | "files" | "cloud">("start");
  const [a, setA] = useState<Side | null>(null);
  const [b, setB] = useState<Side | null>(null);
  const [bank, setBank] = useState<CloudBank | null>(null);
  const [pickA, setPickA] = useState<Loc | null>(null);
  const [pickB, setPickB] = useState<Loc | null>(null);
  const [pickBank, setPickBank] = useState<Spot | null>(null);
  const [opening, setOpening] = useState<Which | null>(null);
  const [signIn, setSignIn] = useState<string | null>(null);
  const [showing, setShowing] = useState<Showing | null>(null);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [update, setUpdate] = useState<{ version: string; mac?: boolean } | null>(null);

  const say = useCallback((text: string, err = false) => {
    setToast({ text, err });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), err ? 6000 : 3000);
  }, []);

  useEffect(() => host.onUpdate(setUpdate), []);

  // a trade that got cut off last time gets finished or put back before anything else
  useEffect(() => {
    void host.tradeRecover().then(async (r) => {
      if (!r) return;
      if (r.kind === "files") {
        if (r.result === "finished") say(`A trade got cut off last time. Bytte finished it, ${r.name} is up to date now.`);
        if (r.result === "stuck") say(`A trade got cut off last time and ${r.names?.filter(Boolean).join(" or ")} changed since, so Bytte left both alone. Backups are in Bytte's save-backups folder.`, true);
        return;
      }
      const j = r.entry;
      const cloudSide = j.b as Extract<typeof j.b, { kind: "cloud" }>;
      if (r.a === "before") return void host.tradeEnd();
      if (r.a !== "after") return say(`A trade with your Arca bank got cut off and ${j.a.name} changed since, so Bytte left it alone. Backups are in Bytte's save-backups folder.`, true);
      try {
        const keys = await keysFor(cloudSide.number);
        await cloud(keys).put("bank", new TextEncoder().encode(cloudSide.bank), cloudSide.etag);
        await host.tradeEnd();
        say("A trade with your Arca bank got cut off last time. Bytte finished it.");
      } catch {
        const undone = await host.tradeUndo();
        say(undone ? `A trade with your Arca bank got cut off and couldn't finish, so ${j.a.name} was put back how it was.` : "A trade with your Arca bank got cut off and couldn't be sorted out. Backups are in Bytte's save-backups folder.", !undone);
      }
    });
  }, [say]);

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
    return null;
  }, [mode, a, b, bank, pickA, pickB, pickBank]);

  const lookA = a && pickA && a.save.get(pickA) ? lookOf(a.save, a.save.get(pickA)!) : null;
  const lookB = mode === "files" ? (b && pickB && b.save.get(pickB) ? lookOf(b.save, b.save.get(pickB)!) : null) : bank && pickBank ? (() => {
    const e = bank.bank.boxes[pickBank.box]?.slots[pickBank.slot];
    return e ? { species: e.portable.species, form: e.portable.formLabel, shiny: e.portable.shiny, egg: e.egg, name: e.portable.defaultName ? e.portable.name : e.portable.nickname } : null;
  })() : null;

  // each card is about its own pokemon's trip, so it says what happens when that one lands on the other side
  const noteFor = (card: Which) => {
    if (!preview?.ok) return {};
    const arrival = "intoA" in preview ? (card === "a" ? preview.intoB : preview.intoA) : card === "b" ? preview.intoSave : null;
    const save = card === "a" ? b?.save : a?.save;
    if (!arrival || !save) return {};
    return {
      note: arrival.evolved ? `Evolves into ${speciesName(save, arrival.evolved.into)}` : undefined,
      lose: arrival.dropped.length ? `Leaves behind ${arrival.dropped.join(", ")}` : undefined,
    };
  };

  const reopen = async (side: Side, bytes: Uint8Array): Promise<Side> => ({ file: { ...side.file, data: bytes }, save: await openSave(bytes, side.file.name) });

  const doTrade = useCallback(async () => {
    if (!a || !pickA || !preview?.ok) return;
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
          await host.tradeBegin({ a: await journalSide(a.file, beforeA, afterA), b: await journalSide(b.file, beforeB, afterB) });
          try {
            await writeSide(a.file, afterA);
          } catch (e) {
            await host.tradeEnd();
            throw e;
          }
          try {
            await writeSide(b.file, afterB);
          } catch (e) {
            // the second save wouldn't take it, so the first goes back to how it was
            try {
              await writeSide({ ...a.file, data: afterA }, beforeA);
            } catch {
              throw new Error(`${said(e)} Bytte couldn't put ${a.file.name} back either, the trade gets sorted out next time Bytte starts.`);
            }
            await host.tradeEnd();
            throw new Error(`${said(e)} ${a.file.name} was put back, so nothing changed.`);
          }
          await host.tradeEnd();
          return null;
        } catch (e) {
          return said(e);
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
      let etag = bank.etag;
      const result = (async () => {
        host.setDirty(true);
        try {
          await host.tradeBegin({ a: await journalSide(a.file, beforeA, afterA), b: { kind: "cloud", number: bank.number, etag: bank.etag, bank: text } });
          try {
            await writeSide(a.file, afterA);
          } catch (e) {
            await host.tradeEnd();
            throw e;
          }
          try {
            etag = await cloud(bank.keys).put("bank", new TextEncoder().encode(text), bank.etag);
          } catch (e) {
            try {
              await writeSide({ ...a.file, data: afterA }, beforeA);
            } catch {
              throw new Error(`${said(e)} Bytte couldn't put ${a.file.name} back either, the trade gets sorted out next time Bytte starts.`);
            }
            await host.tradeEnd();
            if (e instanceof Conflict) throw new Error("Your Arca bank changed somewhere else since Bytte opened it, so the trade was undone. Open it again and try once more.");
            throw e;
          }
          await host.tradeEnd();
          return null;
        } catch (e) {
          return said(e);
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
        setBank({ ...bank, bank: p.bank, etag });
      }
      setPickA(null);
      setPickBank(null);
    }
  }, [mode, a, b, bank, pickA, pickB, pickBank, preview, lookB, say]);

  const ready = !!preview?.ok;
  const why = preview && !preview.ok ? preview.reason : null;

  return (
    <div className="bytte">
      <header className="bytte-top">
        <img className="bytte-logo" src={logo} alt="" />
        <b>Bytte</b>
        <span className="grow" />
        {mode !== "start" && (
          <button className="btn ghost" onClick={() => {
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

      {update && (
        <div className="bytte-update">
          <span>Bytte {update.version} is out.</span>
          {update.mac ? (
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
                <b>Upload save file</b>
                <span>Trade between two saves</span>
              </button>
              <button className="start-card" onClick={() => void startCloud()}>
                <span className="glyph">{glyph(CLOUD)}</span>
                <b>Use Arca Cloud</b>
                <span>Trade with your Arca bank</span>
              </button>
            </div>
          </div>
        </main>
      ) : (
        <main className="trade">
          <SavePanel side={a} pick={pickA} onPick={setPickA} onOpen={() => setOpening("a")} />
          <div className="middle">
            <PickCard look={lookA} from={a ? a.save.game : "First save"} {...noteFor("a")} />
            <button className="btn primary trade-btn" disabled={!ready} onClick={() => void doTrade()}>{glyph(SWAP)}Trade</button>
            <PickCard look={lookB} from={mode === "cloud" ? "Arca Cloud" : b ? b.save.game : "Second save"} {...noteFor("b")} />
            {why && <div className="why">{why}</div>}
          </div>
          {mode === "cloud" && bank ? (
            <BankPanel bank={bank} pick={pickBank} onPick={setPickBank} onLeave={() => {
              setBank(null);
              setMode("start");
              void host.setCloud(null);
            }} />
          ) : (
            <SavePanel side={b} right pick={pickB} onPick={setPickB} onOpen={() => setOpening("b")} />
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

      {toast && (
        <div className="toasts">
          <div className={"toast" + (toast.err ? " err" : "")}>
            <Icon name={toast.err ? "alert" : "check"} size={15} />
            <span>{toast.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}
