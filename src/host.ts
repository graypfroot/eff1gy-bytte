import type { UpdateStatus } from "../eff1gy/src/desktop";
import type { LinkTarget } from "../eff1gy/src/components/ConsoleSaves";
import { desktop } from "../eff1gy/src/desktop";
import { links } from "../eff1gy/src/lib/link";

export interface Opened {
  path: string;
  name: string;
  data: Uint8Array;
  link?: LinkTarget;
}

// what both halves of a trade are about to become, so a crash in the middle can be finished or undone
export interface JournalSide {
  name: string;
  path?: string;
  before: string;
  after: string;
  beforeHash: string;
  afterHash: string;
}
export interface Journal {
  a: JournalSide;
  b: JournalSide | { kind: "cloud"; number: string; etag: string | null; bank: string; gave: string; took: string; receipt?: string } | { kind: "friend"; code: string; seat: string; done?: boolean };
}
export type Recovered =
  | null
  | { kind: "files"; result: "done" | "nothing" | "finished" | "stuck"; name?: string; names?: string[] }
  | { kind: "cloud" | "friend"; a: "before" | "after" | "changed" | "unknown"; entry: Journal };

interface Bridge {
  openSave(): Promise<Opened | null>;
  writeSave(file: string, data: Uint8Array): Promise<boolean>;
  setDirty(on: boolean): void;
  tradeBegin(entry: Journal): Promise<boolean>;
  tradeEnd(): Promise<boolean>;
  tradeRecover(): Promise<Recovered>;
  tradeUndo(): Promise<boolean>;
  tradeRedo(): Promise<boolean>;
  tradeShelve(): Promise<boolean>;
  tradeMark(): Promise<boolean>;
  getCloud(): Promise<string | null>;
  setCloud(number: string | null): Promise<boolean>;
  onUpdate(fn: (s: UpdateStatus) => void): void;
  installUpdate(): Promise<void>;
  checkUpdates(): Promise<UpdateStatus>;
  updateState(): Promise<UpdateStatus>;
  version(): Promise<string>;
}

const bridge = (window as unknown as { bytte?: Bridge }).bytte;
const CLOUD_KEY = "eff1gy-bytte-cloud";

const pick = () =>
  new Promise<Opened | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { path: "", name: f.name, data: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    input.click();
  });

const download = (name: string, data: Uint8Array) => {
  const url = URL.createObjectURL(new Blob([data as BlobPart]));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const b64 = (data: Uint8Array) => {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
};

export const hashBytes = async (data: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>)), (x) => x.toString(16).padStart(2, "0")).join("");

export async function journalSide(file: Opened, before: Uint8Array, after: Uint8Array): Promise<JournalSide> {
  return { name: file.name, ...(file.path ? { path: file.path } : {}), before: b64(before), after: b64(after), beforeHash: await hashBytes(before), afterHash: await hashBytes(after) };
}

// the browser build is only for trying the window out, it downloads instead of writing
export const host = {
  desktop: !!bridge,
  openSave: () => (bridge ? bridge.openSave() : pick()),
  consoles: !!desktop?.linkGet,
  readFound: (path: string) => desktop!.read(path) as Promise<Opened>,
  linkGet: (t: LinkTarget) => links.get(t),
  linkPut: (t: LinkTarget, data: Uint8Array) => links.put(t, data),
  writeSave: (file: Opened, data: Uint8Array) => (bridge && file.path ? bridge.writeSave(file.path, data) : Promise.resolve((download(file.name, data), true))),
  setDirty: (on: boolean) => {
    if (bridge) bridge.setDirty(on);
    else window.onbeforeunload = on ? (e) => e.preventDefault() : null;
  },
  tradeBegin: (entry: Journal) => (bridge ? bridge.tradeBegin(entry) : Promise.resolve(true)),
  tradeEnd: () => (bridge ? bridge.tradeEnd() : Promise.resolve(true)),
  tradeRecover: (): Promise<Recovered> => (bridge ? bridge.tradeRecover() : Promise.resolve(null)),
  tradeUndo: () => (bridge ? bridge.tradeUndo() : Promise.resolve(false)),
  tradeRedo: () => (bridge ? bridge.tradeRedo() : Promise.resolve(false)),
  tradeShelve: () => (bridge ? bridge.tradeShelve() : Promise.resolve(false)),
  tradeMark: () => (bridge ? bridge.tradeMark() : Promise.resolve(false)),
  getCloud: async (): Promise<string | null> => (bridge ? bridge.getCloud() : localStorage.getItem(CLOUD_KEY)),
  setCloud: (number: string | null) => (bridge ? bridge.setCloud(number) : Promise.resolve((number ? localStorage.setItem(CLOUD_KEY, number) : localStorage.removeItem(CLOUD_KEY), true))),
  onUpdate: (fn: (s: UpdateStatus) => void) => bridge?.onUpdate(fn),
  checkUpdates: async (): Promise<UpdateStatus> => (bridge ? bridge.checkUpdates() : { state: "unavailable" }),
  updateState: async (): Promise<UpdateStatus> => (bridge ? bridge.updateState() : { state: "unavailable" }),
  version: async () => (bridge ? bridge.version() : ""),
  installUpdate: () => bridge?.installUpdate(),
};
