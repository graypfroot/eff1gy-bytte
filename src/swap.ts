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
  put(text: string, etag: string | null): Promise<string>;
  get(): Promise<{ text: string; etag: string } | null>;
}

export interface Half {
  file: Opened;
  side: JournalSide;
  before: Uint8Array;
  after: Uint8Array;
}

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const STUCK = "the trade gets sorted out next time Bytte starts";

// gave is the entry this trade put in the bank, took the one it took out. ids are random, so the bank having gave, or no
// longer having took, means this trade's upload landed, whatever other pcs did to the bank since
export interface Marks {
  gave: string;
  took: string;
}
const ids = (b: Bank) => new Set([...b.boxes.flatMap((x) => x.slots), ...(b.held ?? [])].map((e) => e?.id).filter(Boolean));
const landed = (text: string, m: Marks) => {
  try {
    const have = ids(readBank(text));
    return have.has(m.gave) || !have.has(m.took);
  } catch {
    return false;
  }
};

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
    await finish(io);
    return { error: said(e) };
  }
  try {
    await io.write(b.file, b.after);
  } catch (e) {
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
export async function swapCloud(io: Writes, cloud: CloudIO, a: Half, bank: { number: string; etag: string | null; text: string } & Marks): Promise<{ error: string | null; etag?: string; stuck?: boolean }> {
  try {
    await io.begin({ a: a.side, b: { kind: "cloud", number: bank.number, etag: bank.etag, bank: bank.text, gave: bank.gave, took: bank.took } });
  } catch (e) {
    return { error: said(e) };
  }
  try {
    await io.write(a.file, a.after);
  } catch (e) {
    await finish(io);
    return { error: said(e) };
  }
  let etag: string;
  try {
    etag = await cloud.put(bank.text, bank.etag);
  } catch (e) {
    const now = await cloud.get().catch(() => undefined);
    if (now === undefined) return { error: `${said(e)} Bytte couldn't tell whether your Arca bank took it, ${STUCK}.`, stuck: true };
    if (now && landed(now.text, bank)) {
      await finish(io);
      return { error: null, etag: now.etag };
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
  return { error: null, etag };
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
  // it may have landed already, maybe long ago with only the journal left behind, so look before uploading again
  const first = await cloud.get().catch(() => undefined);
  if (first && landed(first.text, bank)) {
    await end();
    return "finished";
  }
  try {
    await cloud.put(bank.text, bank.etag);
    await end();
    return "finished";
  } catch (e) {
    const now = await cloud.get().catch(() => undefined);
    if (now === undefined) return "later";
    if (now && landed(now.text, bank)) {
      await end();
      return "finished";
    }
    // the bank hasn't moved, the upload just didn't get through, so try again next time instead of undoing
    if (!(e instanceof Conflict) && now && now.etag === bank.etag) return "later";
    return (await undo()) ? "undone" : "stuck";
  }
}
