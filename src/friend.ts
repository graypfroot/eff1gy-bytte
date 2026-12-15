import type { Entry } from "./bank";
import { CLOUD } from "./cloud";

export interface Room {
  code: string;
  seat: string;
}
export interface RoomView {
  seat: number;
  partner: boolean;
  state: "open" | "done";
  mine: { sum: string } | null;
  theirs: Entry | null;
  theirsSum: string | null;
  confirmed: { me: boolean; them: boolean };
}

export class Gone extends Error {}
export class Late extends Error {}

export const cleanCode = (s: string) => {
  const c = s.toUpperCase().replace(/[^0-9A-Z]/g, "");
  return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(c) ? c : null;
};

// rooms on the arca server. nothing in them is kept once both sides have their pokemon
export function friends(base = CLOUD) {
  const call = async (path: string, init: { method?: string; seat?: string; body?: string } = {}) => {
    let res: Response;
    try {
      res = await fetch(base + path, { method: init.method, body: init.body, headers: { ...(init.seat ? { authorization: `Bearer ${init.seat}` } : {}), ...(init.body ? { "content-type": "application/json" } : {}) } });
    } catch {
      throw new Error("Couldn't reach the trade server");
    }
    const body = await res.json().catch(() => ({}));
    const why = (body as { error?: string }).error;
    if (res.status === 404) throw new Gone(why ? why[0].toUpperCase() + why.slice(1) : "That trade is over");
    if (res.status === 409 && why === "this trade already happened") throw new Late(why);
    if (!res.ok) throw new Error(why ? why[0].toUpperCase() + why.slice(1) : `The trade server said ${res.status}`);
    return body;
  };
  return {
    open: (): Promise<Room> => call("/v1/trades", { method: "POST" }),
    join: async (code: string): Promise<Room> => ({ code, ...(await call(`/v1/trades/${code}/join`, { method: "POST" })) }),
    look: (r: Room): Promise<RoomView> => call(`/v1/trades/${r.code}`, { seat: r.seat }),
    offer: (r: Room, e: Entry): Promise<{ sum: string }> => call(`/v1/trades/${r.code}/offer`, { method: "PUT", seat: r.seat, body: JSON.stringify(e) }),
    confirm: (r: Room, theirs: string): Promise<RoomView> => call(`/v1/trades/${r.code}/confirm`, { method: "POST", seat: r.seat, body: JSON.stringify({ theirs }) }),
    got: (r: Room) => call(`/v1/trades/${r.code}/got`, { method: "POST", seat: r.seat }),
    leave: (r: Room) => call(`/v1/trades/${r.code}`, { method: "DELETE", seat: r.seat }),
  };
}
