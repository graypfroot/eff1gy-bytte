import { describe, expect, it } from "vitest";
import { openSave, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib";
import { check } from "../eff1gy/src/lib/check";
import { placeEncounter } from "../eff1gy/src/lib/encounters";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { commit, prepare } from "../src/trade";

const open = (kind: string) => openSave(BUILDERS[kind](), `${kind}.sav`);
const at: Loc = { box: 1, index: 0 };

function mon(s: SaveFile, species: number, item?: string): Mon {
  const m = s.blank();
  s.setSpecies(m, species);
  s.setLevel(m, 30);
  s.setMove(m, 0, 33);
  if (item) m.item = [...s.data.items].find(([, l]) => l === item)![0];
  placeEncounter(s, m);
  m.dirty = true;
  s.fixup(m);
  return m;
}

async function trade(kindA: string, a: Mon | ((s: SaveFile) => Mon), kindB: string, b: Mon | ((s: SaveFile) => Mon)) {
  const sa = await open(kindA);
  const sb = kindA === kindB ? await openSave(BUILDERS[kindB](), "other.sav") : await open(kindB);
  sa.set(at, typeof a === "function" ? a(sa) : a);
  sb.set(at, typeof b === "function" ? b(sb) : b);
  const p = prepare(sa, at, sb, at);
  if (!p.ok) throw new Error(p.reason);
  expect(commit(sa, at, sb, at, p)).toBeNull();
  const back = { a: await openSave(sa.export(), "a.sav"), b: await openSave(sb.export(), "b.sav") };
  return { p, a: back.a.get(sa.find(p.intoA.mon) ?? at)!, b: back.b.get(sb.find(p.intoB.mon) ?? at)!, sa: back.a, sb: back.b };
}

describe("trade evolutions", () => {
  it("evolves kadabra into alakazam when it arrives", async () => {
    const r = await trade("e", (s) => mon(s, 64), "frlg", (s) => mon(s, 25));
    expect(r.b.species).toBe(65);
    expect(r.b.nickname).toBe("ALAKAZAM");
    expect(r.a.species).toBe(25);
    expect(r.p.intoB.evolved).toEqual({ from: 64, into: 65 });
  });

  it("keeps a nickname through the evolution, even in games that don't store a nickname flag", async () => {
    const r = await trade("e", (s) => {
      const m = mon(s, 64);
      m.nickname = s.cleanText("SPOONS", s.nickLen);
      m.isNicknamed = true;
      return m;
    }, "frlg", (s) => mon(s, 25));
    expect([r.b.species, r.b.nickname]).toEqual([65, "SPOONS"]);
  });

  it("leaves it alone when it holds an everstone", async () => {
    const r = await trade("e", (s) => mon(s, 64, "Everstone"), "frlg", (s) => mon(s, 25));
    expect(r.b.species).toBe(64);
  });

  it("uses up the held item the evolution needs", async () => {
    const r = await trade("hgss", (s) => mon(s, 95, "Metal Coat"), "pt", (s) => mon(s, 25));
    expect(r.b.species).toBe(208);
    expect(r.b.item).toBe(0);
    expect(r.p.intoB.evolved?.usedItem).toBe("Metal Coat");
  });

  it("needs the item, an onix with nothing doesn't change", async () => {
    const r = await trade("hgss", (s) => mon(s, 95), "pt", (s) => mon(s, 25));
    expect(r.b.species).toBe(95);
  });

  it("evolves karrablast and shelmet when they're traded for each other", async () => {
    const r = await trade("bw", (s) => mon(s, 588), "b2w2", (s) => mon(s, 616));
    expect([r.b.species, r.a.species]).toEqual([589, 617]);
  });

  it("works across generations too", async () => {
    const r = await trade("r", (s) => mon(s, 67), "c", (s) => mon(s, 25));
    expect(r.b.species).toBe(68);
  });

  it("doesn't evolve anything arriving in legends: arceus", async () => {
    const r = await trade("pla", (s) => mon(s, 64), "pla", (s) => mon(s, 25));
    expect(r.b.species).toBe(64);
  });
});

describe("who it belongs to", () => {
  it("gets the new trainer as its handler from gen 6 on, and goes back to its own trainer when traded home", async () => {
    const xy = await open("xy");
    const oras = await open("oras");
    oras.trainer.name = "Bob";
    oras.trainer.tid = 11111;
    const pika = mon(xy, 25);
    xy.set(at, pika);
    oras.set(at, mon(oras, 133));
    const p = prepare(xy, at, oras, at);
    if (!p.ok) throw new Error(p.reason);
    expect(p.intoB.mon.x.handler).toBe(1);
    expect(p.intoB.mon.xs.htName).toBe("Bob");
    expect(commit(xy, at, oras, at, p)).toBeNull();
    const home = prepare(oras, at, xy, at);
    if (!home.ok) throw new Error(home.reason);
    expect(home.intoB.mon.x.handler).toBe(0);
    expect(home.intoB.mon.xs.htName).toBe("Bob");
  });

  it("doesn't come out of a trade with problems it didn't have going in", async () => {
    for (const [ka, kb, species] of [["e", "frlg", 64], ["hgss", "pt", 64], ["xy", "usum", 64], ["swsh", "sv", 93], ["bdsp", "bdsp", 64], ["sm", "oras", 67]] as const) {
      const sa = await open(ka);
      const sb = await openSave(BUILDERS[kb](), "b.sav");
      const a = mon(sa, species);
      const b = mon(sb, 25);
      sa.set(at, a);
      sb.set(at, b);
      const before = new Set(check(sa, a, null).filter((i) => i.severe).map((i) => i.text));
      const p = prepare(sa, at, sb, at);
      if (!p.ok) throw new Error(`${ka} to ${kb}: ${p.reason}`);
      const after = check(sb, p.intoB.mon, null).filter((i) => i.severe && !before.has(i.text)).map((i) => i.text);
      expect(after, `${ka} to ${kb}`).toEqual([]);
    }
  });
});

describe("trades that can't happen", () => {
  it("changes nothing when a pokemon doesn't exist in the other game", async () => {
    const sv = await open("sv");
    const red = await open("r");
    sv.set(at, mon(sv, 906));
    red.set(at, mon(red, 25));
    const before = [sv.export(), red.export()];
    const p = prepare(sv, at, red, at);
    expect(p.ok).toBe(false);
    expect([sv.export(), red.export()]).toEqual(before);
  });

  it("needs a pokemon on both sides", async () => {
    const e = await open("e");
    const f = await open("frlg");
    e.set(at, mon(e, 25));
    expect(prepare(e, at, f, at)).toEqual({ ok: false, reason: "Pick a Pokémon on both sides" });
  });
});

describe("trading with an arca bank", () => {
  it("evolves what arrives from the bank and puts the game's pokemon in its place", async () => {
    const { newBank, deposit } = await import("../src/bank");
    const { prepareBank, commitBank } = await import("../src/trade");
    const e = await open("e");
    const bank = newBank();
    deposit(bank, e, mon(e, 64), { box: 0, slot: 4 });
    const frlg = await open("frlg");
    frlg.set(at, mon(frlg, 25));
    const p = prepareBank(frlg, at, bank, { box: 0, slot: 4 });
    if (!p.ok) throw new Error(p.reason);
    expect(p.intoSave.mon.species).toBe(65);
    expect(p.bank.boxes[0].slots[4]?.portable.species).toBe(25);
    expect(bank.boxes[0].slots[4]?.portable.species).toBe(64);
    expect(commitBank(frlg, at, p)).toBeNull();
    expect(frlg.get(at)?.species).toBe(65);
  });
});
