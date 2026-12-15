import { describe, expect, it } from "vitest";
import { openSave, type SaveFile } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { deposit, newBank, readBank, writeBank, type Bank } from "../src/bank";
import { Conflict } from "../src/cloud";
import { recoverCloud, swapCloud, type CloudIO, type Writes } from "../src/swap";
import { commitBank, prepareBank } from "../src/trade";

const loc = { box: 0, index: 0 };
const at = { box: 0, slot: 0 };

const mon = (s: SaveFile, species: number) => {
  const m = s.blank();
  s.setSpecies(m, species);
  s.setLevel(m, 30);
  m.dirty = true;
  s.fixup(m);
  return m;
};
const ids = (b: Bank) => b.boxes.flatMap((x) => x.slots).filter(Boolean).map((e) => e!.portable.species);

// a save with pikachu trading for the bank's eevee, ready to go up
async function setup() {
  const s = await openSave(BUILDERS.e(), "e.sav");
  s.set(loc, mon(s, 25));
  const before = s.export().slice();
  const bank = newBank();
  const eevee = deposit(bank, s, mon(s, 133), at);
  if ("error" in eevee) throw new Error(eevee.error);
  const p = prepareBank(s, loc, bank, at);
  if (!p.ok) throw new Error(p.reason);
  expect(commitBank(s, loc, p)).toBeNull();
  const after = s.export().slice();
  const w = { disk: before as Uint8Array, cloud: writeBank(bank), ended: false };
  const io: Writes = { begin: async () => {}, end: async () => void (w.ended = true), write: async (_f, bytes) => void (w.disk = bytes) };
  const half = { file: { path: "a", name: "a.sav", data: before }, side: {} as never, before, after };
  const up = { number: "x", etag: "1", text: writeBank(p.bank), gave: p.bank.boxes[0].slots[0]!.id, took: eevee.id };
  return { s, bank, w, io, half, up, before };
}

describe("cloud trades with another pc in the mix", () => {
  it("puts the save back when another pc's trade took the same pokemon first", async () => {
    const c = await setup();
    const other = await openSave(BUILDERS.e(), "o.sav");
    other.set(loc, mon(other, 7));
    const p = prepareBank(other, loc, c.bank, at);
    if (!p.ok) throw new Error(p.reason);
    commitBank(other, loc, p);
    c.w.cloud = writeBank(p.bank);
    const cloud: CloudIO = { put: async () => Promise.reject(new Conflict("2")), get: async () => ({ text: c.w.cloud, etag: "2" }) };
    const r = await swapCloud(c.io, cloud, c.half, c.up);
    expect(r.error).toMatch(/changed somewhere else/);
    expect(c.w.disk).toBe(c.before);
    expect((await openSave(c.w.disk, "a.sav")).get(loc)!.species).toBe(25);
  });

  it("hands back the bank the cloud really has after a lost answer, deposits from other pcs and all", async () => {
    const c = await setup();
    const cloud: CloudIO = {
      put: async (text) => {
        const b = readBank(text);
        deposit(b, c.s, mon(c.s, 4), { box: 0, slot: 1 });
        c.w.cloud = writeBank(b);
        throw new Error("Couldn't reach the Arca cloud");
      },
      get: async () => ({ text: c.w.cloud, etag: "3" }),
    };
    const r = await swapCloud(c.io, cloud, c.half, c.up);
    expect(r.error).toBeNull();
    expect(r.etag).toBe("3");
    expect(ids(readBank(r.text!))).toEqual([25, 4]);
  });

  it("won't call a trade finished just because the old pokemon left the bank", async () => {
    const c = await setup();
    c.w.cloud = writeBank(newBank());
    const cloud: CloudIO = { put: async () => "9", get: async () => ({ text: c.w.cloud, etag: "2" }) };
    const how = await recoverCloud("after", { etag: c.up.etag, text: c.up.text, gave: c.up.gave, took: c.up.took }, cloud, async () => true, c.io.end);
    expect(how).toBe("stuck");
    expect(c.w.ended).toBe(false);
  });

  it("still finishes a trade whose pokemon is sitting in the bank", async () => {
    const c = await setup();
    const cloud: CloudIO = { put: async () => "9", get: async () => ({ text: c.up.text, etag: "2" }) };
    expect(await recoverCloud("after", { etag: c.up.etag, text: c.up.text, gave: c.up.gave, took: c.up.took }, cloud, async () => true, c.io.end)).toBe("finished");
    expect(c.w.ended).toBe(true);
  });
});
