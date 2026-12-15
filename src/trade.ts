import { cloneMon, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib/model";
import { adopt } from "../eff1gy/src/lib/transfer";
import { deposit, rebuild, writeBank, type Bank, type Spot } from "./bank";

// who evolves when traded: [from, into, held item it needs, species it has to be traded for]
const BY_TRADE: [number, number, string?, number?][] = [
  [64, 65], [67, 68], [75, 76], [93, 94],
  [61, 186, "King's Rock"], [79, 199, "King's Rock"], [95, 208, "Metal Coat"], [123, 212, "Metal Coat"],
  [117, 230, "Dragon Scale"], [137, 233, "Up-Grade"], [349, 350, "Prism Scale"],
  [366, 367, "Deep Sea Tooth"], [366, 368, "Deep Sea Scale"],
  [112, 464, "Protector"], [125, 466, "Electirizer"], [126, 467, "Magmarizer"], [233, 474, "Dubious Disc"], [356, 477, "Reaper Cloth"],
  [525, 526], [533, 534], [588, 589, undefined, 616], [616, 617, undefined, 588],
  [682, 683, "Sachet"], [684, 685, "Whipped Dream"], [708, 709], [710, 711],
];

// the legends games evolve these with a linking cord instead of a trade
const NO_TRADE_EVOLUTION = /Legends/;

const same = (a: string, b: string) => a.normalize("NFKC").toLowerCase() === b.normalize("NFKC").toLowerCase();
const itemName = (save: SaveFile, id: number) => (id ? save.data.items.get(id) ?? "" : "");

export interface Arrival {
  mon: Mon;
  evolved?: { from: number; into: number; usedItem?: string };
  dropped: string[];
}

export type Prepared = { ok: true; intoA: Arrival; intoB: Arrival } | { ok: false; reason: string };

// what the receiving game does the moment a pokemon arrives in a trade
export function arrive(to: SaveFile, m: Mon, partner: number): Arrival["evolved"] {
  const t = to.trainer;
  const own = m.tid === t.tid && m.sid === t.sid && same(m.otName, t.name);

  // from gen 6 on the pokemon remembers who it's with now, and goes back to its original trainer when traded home
  if (m.x.handler !== undefined) {
    if (own) m.x.handler = 0;
    else {
      const newHandler = !same(m.xs.htName ?? "", t.name) || m.x.htGender !== t.gender;
      m.x.handler = 1;
      m.xs.htName = t.name;
      m.x.htGender = t.gender;
      if (m.x.htLanguage !== undefined && m.language) m.x.htLanguage = m.language;
      if (newHandler) {
        if (m.x.htFriendship !== undefined) m.x.htFriendship = 70;
        if (m.x.htMemory !== undefined) m.x.htMemory = m.x.htIntensity = m.x.htFeeling = m.x.htTextVar = 0;
      }
    }
  }

  if (NO_TRADE_EVOLUTION.test(to.game) || m.isEgg || m.bad) return undefined;
  const held = itemName(to, m.item);
  if (same(held, "Everstone")) return undefined;
  const evo = BY_TRADE.find(([from, into, item, other]) => {
    if (from !== m.species || !to.data.species[into]) return false;
    if (item && !same(held, item)) return false;
    if (other && partner !== other) return false;
    return true;
  });
  if (!evo) return undefined;
  const [from, into, item] = evo;
  const form = m.form;
  // older games don't store whether it has a nickname, so anything other than the plain species name counts as one
  const named = to.has("nicknamed") ? m.isNicknamed : !!m.nickname && m.nickname !== to.defaultName(m.species);
  to.setSpecies(m, into);
  if (form && to.formOptions(m).some(([v]) => v === form)) m.form = form;
  if (!named) m.nickname = to.defaultName(into);
  if (item) m.item = 0;
  m.dirty = true;
  to.fixup(m);
  return { from, into, ...(item ? { usedItem: item } : {}) };
}

// both sides get worked out before either save is touched, so a trade that can't happen changes nothing
export function prepare(a: SaveFile, atA: Loc, b: SaveFile, atB: Loc): Prepared {
  const fromA = a.get(atA);
  const fromB = b.get(atB);
  if (!fromA || !fromB) return { ok: false, reason: "Pick a Pokémon on both sides" };
  if (fromA.bad || fromB.bad) return { ok: false, reason: "One of these Pokémon can't be read" };
  if (fromA.isEgg || fromB.isEgg) {
    if (a.constructor !== b.constructor) return { ok: false, reason: "Eggs can only be traded between the same kind of game" };
  }
  const toB = adopt(a, b, fromA);
  if (!toB.mon) return { ok: false, reason: toB.reason ?? "That Pokémon can't go into the other game" };
  const toA = adopt(b, a, fromB);
  if (!toA.mon) return { ok: false, reason: toA.reason ?? "That Pokémon can't go into the other game" };
  const intoB: Arrival = { mon: toB.mon, dropped: toB.dropped };
  const intoA: Arrival = { mon: toA.mon, dropped: toA.dropped };
  intoB.evolved = arrive(b, intoB.mon, fromB.species);
  intoA.evolved = arrive(a, intoA.mon, fromA.species);
  return { ok: true, intoA, intoB };
}

// swaps them in. if either game turns one away nothing stays changed
export function commit(a: SaveFile, atA: Loc, b: SaveFile, atB: Loc, p: Extract<Prepared, { ok: true }>): string | null {
  const oldA = a.get(atA)!;
  const oldB = b.get(atB)!;
  const inA = cloneMon(p.intoA.mon);
  const inB = cloneMon(p.intoB.mon);
  inA.dirty = inB.dirty = true;
  a.set(atA, inA);
  if (!a.find(inA)) {
    a.set(atA, oldA);
    return "There's no room for it in that save";
  }
  b.set(atB, inB);
  if (!b.find(inB)) {
    b.set(b.find(inB) ?? atB, oldB);
    a.set(a.find(inA)!, oldA);
    return "There's no room for it in that save";
  }
  return null;
}

export type PreparedBank = { ok: true; intoSave: Arrival; bank: Bank } | { ok: false; reason: string };

// trading with your arca bank: the bank's pokemon arrives in the game like any trade, the game's goes into the bank as it is
export function prepareBank(save: SaveFile, loc: Loc, bank: Bank, at: Spot): PreparedBank {
  const m = save.get(loc);
  const e = bank.boxes[at.box]?.slots[at.slot];
  if (!m || !e) return { ok: false, reason: "Pick a Pokémon on both sides" };
  if (m.bad) return { ok: false, reason: "That Pokémon can't be read" };
  const got = rebuild(e, save);
  if (!got.mon) return { ok: false, reason: got.reason ?? "That Pokémon can't go into this game" };
  const next = JSON.parse(writeBank(bank)) as Bank;
  delete next.pending;
  delete next.arrived;
  next.boxes[at.box].slots[at.slot] = null;
  const kept = deposit(next, save, m, at);
  if ("error" in kept) return { ok: false, reason: kept.error };
  const intoSave: Arrival = { mon: got.mon, dropped: got.dropped };
  intoSave.evolved = arrive(save, intoSave.mon, m.species);
  return { ok: true, intoSave, bank: next };
}

export function commitBank(save: SaveFile, loc: Loc, p: Extract<PreparedBank, { ok: true }>): string | null {
  const old = save.get(loc)!;
  const mon = cloneMon(p.intoSave.mon);
  mon.dirty = true;
  save.set(loc, mon);
  if (!save.find(mon)) {
    save.set(loc, old);
    return "There's no room for it in that save";
  }
  return null;
}
