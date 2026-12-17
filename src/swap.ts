import { readBank, type Bank } from "./bank";
import { Conflict } from "./cloud";
import type { Journal, JournalSide, Opened } from "./host";

// everything that writes a trade to disk lives here, away from the screen, so it can be tested hard

export interface Writes {
  begin(j: Journal): Promise<unknown>;
  end(): Promise<unknown>;
  write(file: Opened, bytes: Uint8Array): Promise<unknown>;
}

export interface CloudIO {
  put(text: string, etag: string | null, receipt?: string): Promise<string>;
  get(): Promise<{ text: string; etag: string } | null>;
  landed?(receipt: string): Promise<boolean | null>;
}

export interface Half {
  file: Opened;
  side: JournalSide;
  before: Uint8Array;
  after: Uint8Array;
}

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
// a console that dropped off mid-save. it might have written it, so undoing the other side could lose a pokemon
const unsure = (e: unknown) => !!(e as { unsure?: boolean } | null)?.unsure;
const STUCK = "the trade gets sorted out next time Bytte starts";

// gave is the entry this trade put in the bank, took the one it took out. ids are random, so only this upload can put
// gave there. gave there and took gone means it landed, gave missing and took still there means it didn't. both gone
// can't be told apart from another pc moving things out, so that one goes to a person instead of a guess
export interface Marks {
  gave: string;
  took: string;
  receipt?: string;
}

// the receipt goes up with the upload and the server writes it down in the same step, so asking about it is a sure
// answer. null when there's no answer to be had (an older server, a trade from before receipts), undefined when the
// server couldn't be reached
async function receiptSays(cloud: CloudIO, m: Marks): Promise<boolean | null | undefined> {
  if (!m.receipt || !cloud.landed) return null;
  return cloud.landed(m.receipt).catch(() => undefined);
}
const ids = (b: Bank) => new Set([...b.boxes.flatMap((x) => x.slots), ...(b.held ?? [])].map((e) => e?.id).filter(Boolean));
export function outcome(text: string, m: Marks): "landed" | "missed" | "unclear" {
  try {
    const have = ids(readBank(text));
    if (have.has(m.gave) && !have.has(m.took)) return "landed";
    if (!have.has(m.gave) && have.has(m.took)) return "missed";
  } catch {}
  return "unclear";
}
const UNCLEAR = "Your Arca bank changed on another PC at the same time, so Bytte can't tell if the trade went through. Nothing was deleted. Bytte keeps both versions of the save in its save-backups folder";

// clearing the journal gets a few goes, a leftover one only means the next trade sorts it out first
const finish = async (io: Writes) => {
  for (let i = 0; i < 3; i++) {
    try {
      await io.end();
      return;
    } catch {}
  }
};

// both saves get written or neither does. stuck is true when it couldn't even put the first one back,
// then the journal stays and the next start finishes the trade
export async function swapFiles(io: Writes, a: Half, b: Half): Promise<{ error: string | null; stuck?: boolean }> {
  try {
    await io.begin({ a: a.side, b: b.side });
  } catch (e) {
    return { error: said(e) };
  }
  try {
    await io.write(a.file, a.after);
  } catch (e) {
    if (unsure(e)) return { error: `${said(e)} The other side wasn't touched.`, stuck: true };
    await finish(io);
    return { error: said(e) };
  }
  try {
    await io.write(b.file, b.after);
  } catch (e) {
    if (unsure(e)) return { error: `${said(e)} ${a.file.name} already has its new Pokémon. Bytte left both alone.`, stuck: true };
    try {
      await io.write({ ...a.file, data: a.after }, a.before);
    } catch {
      return { error: `${said(e)} Bytte couldn't put ${a.file.name} back either, ${STUCK}.`, stuck: true };
    }
    await finish(io);
    return { error: `${said(e)} ${a.file.name} was put back, so nothing changed.` };
  }
  await finish(io);
  return { error: null };
}

// the save gets written first, then the bank goes up. if the upload's answer got lost on the way it may still have landed,
// so that gets checked before anything is undone
// text and etag on success are the bank as the cloud has it now, which can include changes from other pcs
export async function swapCloud(io: Writes, cloud: CloudIO, a: Half, bank: { number: string; etag: string | null; text: string } & Marks): Promise<{ error: string | null; etag?: string; text?: string; stuck?: boolean }> {
  try {
    await io.begin({ a: a.side, b: { kind: "cloud", number: bank.number, etag: bank.etag, bank: bank.text, gave: bank.gave, took: bank.took, ...(bank.receipt ? { receipt: bank.receipt } : {}) } });
  } catch (e) {
    return { error: said(e) };
  }
  try {
    await io.write(a.file, a.after);
  } catch (e) {
    if (unsure(e)) return { error: `${said(e)} The other side wasn't touched.`, stuck: true };
    await finish(io);
    return { error: said(e) };
  }
  let etag: string;
  try {
    etag = await cloud.put(bank.text, bank.etag, bank.receipt);
  } catch (e) {
    // a conflict is the server saying no for sure. anything else might have landed with only the answer lost
    const says = e instanceof Conflict ? false : await receiptSays(cloud, bank);
    if (says === undefined) return { error: `${said(e)} Bytte couldn't tell whether your Arca bank took it, ${STUCK}.`, stuck: true };
    if (says === true) {
      await finish(io);
      const now = await cloud.get().catch(() => null);
      return { error: null, ...(now ? { etag: now.etag, text: now.text } : {}) };
    }
    if (says === null) {
      const now = await cloud.get().catch(() => undefined);
      if (now === undefined) return { error: `${said(e)} Bytte couldn't tell whether your Arca bank took it, ${STUCK}.`, stuck: true };
      const seen = now ? outcome(now.text, bank) : "unclear";
      if (now && seen === "landed") {
        await finish(io);
        return { error: null, etag: now.etag, text: now.text };
      }
      if (seen === "unclear") return { error: `${UNCLEAR}, ${STUCK}.`, stuck: true };
    }
    try {
      await io.write({ ...a.file, data: a.after }, a.before);
    } catch {
      return { error: `${said(e)} Bytte couldn't put ${a.file.name} back either, ${STUCK}.`, stuck: true };
    }
    await finish(io);
    if (e instanceof Conflict) return { error: "Your Arca bank changed somewhere else since Bytte opened it, so the trade was undone. Open it again and try once more." };
    return { error: `${said(e)} ${a.file.name} was put back, so nothing changed.` };
  }
  await finish(io);
  return { error: null, etag, text: bank.text };
}

// a cloud trade that got cut off: the save already has its half, so finish the bank, or put the save back if the bank moved on
export async function recoverCloud(
  state: "before" | "after" | "changed" | "unknown",
  bank: { etag: string | null; text: string } & Marks,
  cloud: CloudIO,
  undo: () => Promise<boolean>,
  end: () => Promise<unknown>,
): Promise<"nothing" | "finished" | "undone" | "later" | "stuck"> {
  if (state === "before") {
    await end();
    return "nothing";
  }
  if (state !== "after") return "stuck";
  const says = await receiptSays(cloud, bank);
  if (says === undefined) return "later";
  if (says === true) {
    await end();
    return "finished";
  }
  if (says === false) {
    try {
      await cloud.put(bank.text, bank.etag, bank.receipt);
      await end();
      return "finished";
    } catch (e) {
      if (e instanceof Conflict) return (await undo()) ? "undone" : "stuck";
      const again = await receiptSays(cloud, bank);
      if (again === undefined) return "later";
      if (again) {
        await end();
        return "finished";
      }
      const now = await cloud.get().catch(() => undefined);
      if (now === undefined || now?.etag === bank.etag) return "later";
      return (await undo()) ? "undone" : "stuck";
    }
  }
  // no receipt to go on, so the bank itself has to tell. it may have landed already, maybe long ago with only the
  // journal left behind, so look before uploading again
  const first = await cloud.get().catch(() => undefined);
  if (first === undefined) return "later";
  const seen = first ? outcome(first.text, bank) : "unclear";
  if (seen === "landed") {
    await end();
    return "finished";
  }
  if (seen === "unclear") return "stuck";
  try {
    await cloud.put(bank.text, bank.etag, bank.receipt);
    await end();
    return "finished";
  } catch (e) {
    if (e instanceof Conflict) return (await undo()) ? "undone" : "stuck";
    const now = await cloud.get().catch(() => undefined);
    if (now === undefined) return "later";
    const again = now ? outcome(now.text, bank) : "unclear";
    if (again === "landed") {
      await end();
      return "finished";
    }
    if (again === "unclear") return "stuck";
    // the bank hasn't moved, the upload just didn't get through, so try again next time instead of undoing
    if (now!.etag === bank.etag) return "later";
    return (await undo()) ? "undone" : "stuck";
  }
}
