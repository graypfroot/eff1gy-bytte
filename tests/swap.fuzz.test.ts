import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { afterAll, describe, it } from "vitest";
import { openSave, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { deposit, newBank, readBank, writeBank, type Bank, type Entry } from "../src/bank";
import { Conflict } from "../src/cloud";
import type { Journal, Opened } from "../src/host";
import { outcome, recoverCloud, swapCloud, swapFiles, type CloudIO, type Writes } from "../src/swap";
import { commit, commitBank, prepare, prepareBank } from "../src/trade";

const { stateOf, recoverFiles } = createRequire(import.meta.url)("../electron/journal.cjs");

// thousands of random trades between two saves and an arca bank, with writes failing, uploads whose answer gets lost,
// other pcs adding, moving and taking out pokemon (even while an upload's answer is lost), trades started from a bank
// that's gone stale on screen, and the app dying at random. every pokemon has its own nickname and has to exist exactly
// once across both saves, the bank and whatever other pcs took out, as a restart would find them. the one case bytte
// can't decide (the upload's answer got lost and both pokemon left the bank) gets set aside for a person, and then every
// pokemon still has to be somewhere, counting the save copies bytte keeps next to its backups. most runs get a server
// that keeps trade receipts, and there nothing may ever be set aside

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
const b64 = (d: Uint8Array) => Buffer.from(d).toString("base64");

interface World {
  disk: Record<string, Uint8Array>;
  seen: Record<string, string>;
  journal: Journal | null;
  cloud: { text: string; etag: string; n: number };
  life: number;
  fail: number;
  tokens: Set<string>;
  made: number;
  log: string[];
  view: { text: string; etag: string } | null;
  elsewhere: Set<string>;
  over: boolean;
  receipts: Set<string> | null;
}

let setAside = 0;
let withReceipts = 0;

const PATHS = { a: "C:/saves/emerald.sav", b: "C:/saves/firered.sav" };
const tokensIn = (s: SaveFile) => [...s.all()].map(([m]) => m.nickname);
const bankTokens = (b: Bank) => [...b.boxes.flatMap((x) => x.slots), ...(b.held ?? [])].filter((e): e is Entry => !!e).map((e) => e.portable.nickname);

function make(s: SaveFile, w: World, r: () => number): Mon {
  const m = s.blank();
  s.setSpecies(m, [64, 67, 75, 93, 25, 133, 1, 4, 7, 95][Math.floor(r() * 10)]);
  s.setLevel(m, 20 + Math.floor(r() * 30));
  m.nickname = `N${(w.made++).toString(36).toUpperCase()}`;
  m.isNicknamed = true;
  m.dirty = true;
  s.fixup(m);
  return m;
}

// the desktop side: saves only get written when they still hold what bytte last saw, the journal refuses a second trade
function writesFor(w: World, r: () => number): Writes {
  const life = w.life;
  const alive = () => {
    if (life !== w.life) throw new Error("this app is gone");
  };
  return {
    begin: async (j) => {
      await Promise.resolve();
      alive();
      if (w.journal) throw new Error("The last trade hasn't finished yet");
      if (r() < w.fail) throw new Error("couldn't write the journal");
      w.journal = j;
    },
    end: async () => {
      await Promise.resolve();
      alive();
      if (r() < w.fail) throw new Error("couldn't clear the journal");
      w.journal = null;
    },
    write: async (file: Opened, bytes: Uint8Array) => {
      await Promise.resolve();
      alive();
      if (hash(w.disk[file.path]) !== w.seen[file.path]) throw new Error(`${file.name} changed on disk`);
      if (r() < w.fail) throw new Error(`couldn't write ${file.name}`);
      w.disk[file.path] = bytes;
      w.seen[file.path] = hash(bytes);
    },
  };
}

// another pc using the same bank: drops a new pokemon in, moves one to another box, or takes one out into its own game
async function otherPc(w: World, r: () => number) {
  const bank = readBank(w.cloud.text);
  const spots = bank.boxes.flatMap((b, box) => b.slots.map((e, slot) => ({ box, slot, e })));
  const full = spots.filter((x) => x.e);
  const empty = spots.filter((x) => !x.e);
  const roll = r();
  if (roll < 0.4 || !full.length) {
    const s = await openSave(BUILDERS.e(), "x.sav");
    const m = make(s, w, r);
    const at = empty[Math.floor(r() * empty.length)];
    deposit(bank, s, m, { box: at.box, slot: at.slot });
    w.tokens.add(m.nickname);
    w.log.push(`  another pc added ${m.nickname}`);
  } else if (roll < 0.6) {
    const from = full[Math.floor(r() * full.length)];
    const to = empty[Math.floor(r() * empty.length)];
    bank.boxes[to.box].slots[to.slot] = from.e;
    bank.boxes[from.box].slots[from.slot] = null;
    w.log.push(`  another pc moved ${from.e!.portable.nickname}`);
  } else {
    const from = full[Math.floor(r() * full.length)];
    bank.boxes[from.box].slots[from.slot] = null;
    w.elsewhere.add(from.e!.portable.nickname);
    w.log.push(`  another pc took out ${from.e!.portable.nickname}`);
  }
  w.cloud = { text: writeBank(bank), etag: `e${++w.cloud.n}`, n: w.cloud.n };
}

// the arca server: uploads need the etag they were based on. some fail before landing, some land and the answer gets lost,
// sometimes with another pc changing the bank before anyone looks again
function cloudFor(w: World, r: () => number, steady = false): CloudIO {
  const life = w.life;
  return {
    put: async (text, etag, receipt) => {
      await Promise.resolve();
      if (!steady && life !== w.life) throw new Error("this app is gone");
      if (!steady && r() < w.fail) throw new Error("Couldn't reach the Arca cloud");
      if (etag !== w.cloud.etag) throw new Conflict(w.cloud.etag);
      w.cloud = { text, etag: `e${++w.cloud.n}`, n: w.cloud.n };
      if (receipt && w.receipts) w.receipts.add(receipt);
      if (!steady && r() < w.fail) {
        if (r() < 0.5) await otherPc(w, r);
        throw new Error("Couldn't reach the Arca cloud");
      }
      return w.cloud.etag;
    },
    get: async () => {
      await Promise.resolve();
      if (!steady && r() < w.fail) throw new Error("Couldn't reach the Arca cloud");
      return { text: w.cloud.text, etag: w.cloud.etag };
    },
    landed: async (receipt) => {
      await Promise.resolve();
      if (!steady && r() < w.fail) throw new Error("Couldn't reach the Arca cloud");
      return w.receipts ? w.receipts.has(receipt) : null;
    },
  };
}

const opened = (w: World, which: "a" | "b"): Opened => ({ path: PATHS[which], name: which === "a" ? "emerald.sav" : "firered.sav", data: w.disk[PATHS[which]] });
const sideOf = (f: Opened, before: Uint8Array, after: Uint8Array) => ({ name: f.name, path: f.path, before: b64(before), after: b64(after), beforeHash: hash(before), afterHash: hash(after) });

const disk = (w: World) => ({
  read: (p: string) => (w.disk[p] ? Buffer.from(w.disk[p]) : null),
  hash: (d: Uint8Array) => hash(d),
  write: (p: string, d: Uint8Array) => {
    w.disk[p] = new Uint8Array(d);
  },
});

// what the next start does with a journal that's still there, the same code the app runs
async function recover(w: World, cloud: CloudIO) {
  const j = w.journal;
  if (!j) return "none";
  if ("kind" in j.b) {
    const cb = j.b as Extract<typeof j.b, { kind: "cloud" }>;
    const state = stateOf(j.a, disk(w).read, disk(w).hash);
    const undo = async () => {
      if (stateOf(j.a, disk(w).read, disk(w).hash) !== "after") return false;
      w.disk[j.a.path!] = new Uint8Array(Buffer.from(j.a.before, "base64"));
      w.journal = null;
      return true;
    };
    return recoverCloud(state, { etag: cb.etag, text: cb.bank, gave: cb.gave, took: cb.took, receipt: cb.receipt }, cloud, undo, async () => (w.journal = null));
  }
  const res = recoverFiles(j, disk(w));
  if (res.result !== "stuck") w.journal = null;
  return res.result;
}

async function everything(w: World) {
  return [...tokensIn(await openSave(w.disk[PATHS.a], "a.sav")), ...tokensIn(await openSave(w.disk[PATHS.b], "b.sav")), ...bankTokens(readBank(w.cloud.text)), ...w.elsewhere];
}

// a trade bytte can't decide gets set aside with both copies of the save. it has to really be undecidable, and nothing
// can be missing that isn't in one of those copies
async function setAsideOk(w: World, j: Journal) {
  const cb = j.b as Extract<typeof j.b, { kind: "cloud" }>;
  if (!("kind" in j.b) || outcome(w.cloud.text, cb) !== "unclear") throw new Error(`a restart got stuck on a trade it could have sorted out\n${w.log.slice(-20).join("\n")}`);
  if (w.receipts && cb.receipt) throw new Error(`a trade got set aside even though the server keeps receipts\n${w.log.slice(-20).join("\n")}`);
  const found = new Set(await everything(w));
  const kept = new Set([...tokensIn(await openSave(Buffer.from(j.a.before, "base64"), "a.sav")), ...tokensIn(await openSave(Buffer.from(j.a.after, "base64"), "a.sav"))]);
  const lost = [...w.tokens].filter((t) => !found.has(t) && !kept.has(t));
  if (lost.length) throw new Error(`lost ${lost.join(",")} even counting the set aside copies\n${w.log.slice(-20).join("\n")}`);
}

async function check(w: World) {
  const copy: World = { ...w, disk: { ...w.disk }, cloud: { ...w.cloud }, elsewhere: new Set(w.elsewhere), receipts: w.receipts && new Set(w.receipts), journal: w.journal ? JSON.parse(JSON.stringify(w.journal)) : null };
  const how = await recover(copy, cloudFor(copy, () => 1, true));
  if (how === "stuck") return setAsideOk(copy, copy.journal!);
  const found = await everything(copy);
  const seen = new Map<string, number>();
  for (const t of found) seen.set(t, (seen.get(t) ?? 0) + 1);
  const twice = [...seen].filter(([, n]) => n > 1).map(([t]) => t);
  const missing = [...w.tokens].filter((t) => !seen.has(t));
  if (twice.length || missing.length) throw new Error(`doubled ${twice.join(",") || "-"} missing ${missing.join(",") || "-"}\n${w.log.slice(-20).join("\n")}`);
}

// like the app: a trade it can't decide is moved next to the backups, and the person takes it from there
async function settled(w: World, how: string) {
  if (how !== "stuck" || !w.journal) return;
  await setAsideOk(w, w.journal);
  setAside++;
  w.over = true;
}

async function restart(w: World, r: () => number) {
  w.life++;
  w.view = null;
  w.log.push("restart");
  const how = await recover(w, cloudFor(w, r));
  w.log.push(`  recovery: ${how}`);
  await settled(w, how);
  w.seen[PATHS.a] = hash(w.disk[PATHS.a]);
  w.seen[PATHS.b] = hash(w.disk[PATHS.b]);
}

const filled = (s: SaveFile) => s.boxes.flatMap((b, box) => b.slots.map((m, index) => (m ? { box, index } : null))).filter((x): x is Loc => !!x);

async function ticks(r: () => number) {
  for (let i = Math.floor(r() * 14); i > 0; i--) await Promise.resolve();
}

async function step(w: World, r: () => number) {
  const roll = r();
  // like the app, a leftover journal gets sorted out before the next trade starts
  if (roll < 0.75 && w.journal) {
    const how = await recover(w, cloudFor(w, r));
    w.log.push(`sort out the last trade first: ${how}`);
    await settled(w, how);
    if (w.over) return;
    w.view = null;
    w.seen[PATHS.a] = hash(w.disk[PATHS.a]);
    w.seen[PATHS.b] = hash(w.disk[PATHS.b]);
    if (w.journal) return;
  }
  if (roll < 0.4) {
    const fa = opened(w, "a");
    const fb = opened(w, "b");
    const sa = await openSave(fa.data, fa.name);
    const sb = await openSave(fb.data, fb.name);
    const la = filled(sa)[Math.floor(r() * filled(sa).length)];
    const lb = filled(sb)[Math.floor(r() * filled(sb).length)];
    if (!la || !lb) return;
    const p = prepare(sa, la, sb, lb);
    if (!p.ok || commit(sa, la, sb, lb, p)) return;
    const afterA = sa.export();
    const afterB = sb.export();
    w.log.push(`trade ${fa.data === afterA ? "" : sa.get(la)?.nickname} <> ${sb.get(lb)?.nickname}`);
    const going = swapFiles(writesFor(w, r), { file: fa, side: sideOf(fa, fa.data, afterA), before: fa.data, after: afterA }, { file: fb, side: sideOf(fb, fb.data, afterB), before: fb.data, after: afterB });
    if (r() < 0.25) {
      going.catch(() => {});
      await ticks(r);
      return restart(w, r);
    }
    const res = await going;
    w.log.push(`  ${res.error ?? "ok"}${res.stuck ? " (stuck)" : ""}`);
    if (res.stuck) return restart(w, r);
  } else if (roll < 0.75) {
    const fa = opened(w, "a");
    const sa = await openSave(fa.data, fa.name);
    // the trade starts from the bank on screen, which can be behind the cloud until it's opened again
    if (!w.view || r() < 0.25) w.view = { text: w.cloud.text, etag: w.cloud.etag };
    const etag = w.view.etag;
    const bank = readBank(w.view.text);
    const la = filled(sa)[Math.floor(r() * filled(sa).length)];
    const spots = bank.boxes.flatMap((b, box) => b.slots.map((e, slot) => (e ? { box, slot } : null))).filter((x): x is { box: number; slot: number } => !!x);
    const at = spots[Math.floor(r() * spots.length)];
    if (!la || !at) return;
    const p = prepareBank(sa, la, bank, at);
    if (!p.ok || commitBank(sa, la, p)) return;
    const after = sa.export();
    const text = writeBank(p.bank);
    const receipt = Array.from({ length: 24 }, () => "0123456789abcdef"[Math.floor(r() * 16)]).join("");
    const marks = { gave: p.bank.boxes[at.box].slots[at.slot]!.id, took: bank.boxes[at.box].slots[at.slot]!.id, receipt };
    w.log.push(`cloud trade ${p.bank.boxes[at.box].slots[at.slot]?.portable.nickname} <> ${p.intoSave.mon.nickname}`);
    if (r() < 0.2) await otherPc(w, r);
    const going = swapCloud(writesFor(w, r), cloudFor(w, r), { file: fa, side: sideOf(fa, fa.data, after), before: fa.data, after }, { number: "x", etag, text, ...marks });
    if (r() < 0.25) {
      going.catch(() => {});
      await ticks(r);
      return restart(w, r);
    }
    const res = await going;
    w.log.push(`  ${res.error ?? "ok"}${res.stuck ? " (stuck)" : ""}`);
    if (!res.error && res.etag) w.view = { text: res.text ?? text, etag: res.etag };
    if (res.stuck) return restart(w, r);
  } else if (roll < 0.82) {
    return restart(w, r);
  } else if (roll < 0.92) {
    await otherPc(w, r);
  }
}

async function run(seed: number, steps: number) {
  const r = rng(seed);
  const w: World = { disk: {}, seen: {}, journal: null, cloud: { text: "", etag: "e0", n: 0 }, life: 0, fail: 0.15, tokens: new Set(), made: 0, log: [], view: null, elsewhere: new Set(), over: false, receipts: null };
  w.receipts = r() < 0.7 ? new Set() : null;
  for (const [which, kind] of [["a", "e"], ["b", "frlg"]] as const) {
    const s = await openSave(BUILDERS[kind](), "x.sav");
    for (let i = 0; i < 12; i++) {
      const m = make(s, w, r);
      s.set({ box: 0, index: i }, m);
      w.tokens.add(m.nickname);
    }
    w.disk[PATHS[which]] = s.export();
    w.seen[PATHS[which]] = hash(w.disk[PATHS[which]]);
  }
  const bank = newBank();
  const src = await openSave(BUILDERS.e(), "x.sav");
  for (let i = 0; i < 10; i++) {
    const m = make(src, w, r);
    deposit(bank, src, m, { box: 0, slot: i });
    w.tokens.add(m.nickname);
  }
  w.cloud.text = writeBank(bank);
  await check(w);
  if (w.receipts) withReceipts++;
  for (let i = 0; i < steps && !w.over; i++) {
    await step(w, r);
    if (!w.over) await check(w);
  }
}

const SIZE = Number(process.env.FUZZ_RUNS ?? 1);
const BASE = Number(process.env.FUZZ_SEED ?? 0);

describe("trades never lose or double a pokemon", () => {
  it.each(Array.from({ length: 25 * SIZE }, (_, i) => i + 1 + BASE))("run %i", (seed) => run(seed, 60), 300000);
  afterAll(() => process.stderr.write(`receipts on in ${withReceipts} of ${25 * SIZE} runs, set aside for a person: ${setAside}\n`));
});
