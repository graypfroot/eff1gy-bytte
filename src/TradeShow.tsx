import { useEffect, useMemo, useRef, useState } from "react";
import { isStill } from "../eff1gy/src/access";
import { Sprite } from "../eff1gy/src/components/Sprite";
import { useModal } from "../eff1gy/src/focus";

export interface Look {
  species: number;
  form?: string;
  shiny?: boolean;
  egg?: boolean;
  name: string;
}

interface Props {
  left: Look;
  right: Look;
  // what each side ends up with, and what it was before it evolved on arrival
  intoLeft: { now: Look; was?: Look };
  intoRight: { now: Look; was?: Look };
  leftLabel: string;
  rightLabel: string;
  result: Promise<string | null>;
  onClose: (error: string | null) => void;
}

type Stage = "intro" | "lift" | "orb" | "fly" | "hold" | "burst" | "evolve" | "done" | "back" | "failed";

const T = (ms: number) => (isStill() ? Math.min(ms, 120) : ms);

function Sparks({ n, seed }: { n: number; seed: number }) {
  const bits = useMemo(
    () =>
      Array.from({ length: n }, (_, i) => {
        const a = ((i * 137.5 + seed * 53) % 360) * (Math.PI / 180);
        const d = 70 + ((i * 29 + seed * 7) % 60);
        return { x: Math.cos(a) * d, y: Math.sin(a) * d, delay: (i % 5) * 30, size: 4 + (i % 3) * 2 };
      }),
    [n, seed],
  );
  return (
    <div className="sparks">
      {bits.map((b, i) => (
        <i key={i} style={{ "--x": `${b.x}px`, "--y": `${b.y}px`, "--s": `${b.size}px`, animationDelay: `${b.delay}ms` } as React.CSSProperties} />
      ))}
    </div>
  );
}

function Pad({ side, look, label, stage, arriving, was }: { side: "l" | "r"; look: Look; label: string; stage: Stage; arriving: Look; was?: Look }) {
  const leaving = stage === "intro" || stage === "lift" || stage === "orb" || stage === "back" || stage === "failed";
  const shown = leaving ? look : stage === "burst" && was ? was : stage === "evolve" && was ? was : arriving;
  const visible = !(stage === "fly" || stage === "hold") && !(stage === "orb");
  return (
    <div className={`pad pad-${side} st-${stage}${was ? " evolving" : ""}`}>
      <div className="pad-ring" />
      <div className={"pad-mon" + (visible ? " on" : "")} key={leaving ? "out" : "in"}>
        <Sprite species={shown.species} form={shown.form} shiny={shown.shiny} egg={shown.egg} />
      </div>
      {stage === "evolve" && was && (
        <div className="pad-mon evo" key="evo">
          <Sprite species={arriving.species} form={arriving.form} shiny={arriving.shiny} />
        </div>
      )}
      {(stage === "burst" || (stage === "done" && was)) && <Sparks n={18} seed={side === "l" ? 1 : 2} />}
      <div className="pad-label">
        <span>{label}</span>
        <b>{leaving ? look.name : arriving.name}</b>
      </div>
    </div>
  );
}

function Orb({ dir, stage }: { dir: "lr" | "rl"; stage: Stage }) {
  const on = stage === "orb" || stage === "fly" || stage === "hold" || stage === "back";
  if (!on) return null;
  return (
    <div className={`orb-wrap orb-${dir} st-${stage}`}>
      {Array.from({ length: 7 }, (_, i) => (
        <span key={i} className="trail" style={{ animationDelay: `${(i + 1) * 45}ms`, "--k": 1 - (i + 1) / 9 } as React.CSSProperties} />
      ))}
      <span className="orb" />
    </div>
  );
}

// the whole trade plays here: both rise, melt into light, cross over, and land. if a write fails they fly home again
export function TradeShow({ left, right, intoLeft, intoRight, leftLabel, rightLabel, result, onClose }: Props) {
  const [stage, setStage] = useState<Stage>("intro");
  const [error, setError] = useState<string | null>(null);
  const outcome = useRef<{ error: string | null } | null>(null);
  const arrived = useRef(false);
  const evolves = !!(intoLeft.was || intoRight.was);

  useEffect(() => {
    let live = true;
    void result.then(
      (e) => (outcome.current = { error: e }),
      (e) => (outcome.current = { error: e instanceof Error ? e.message : String(e) }),
    );
    const at = (ms: number, s: Stage) => setTimeout(() => live && setStage(s), T(ms));
    const timers = [at(450, "lift"), at(1100, "orb"), at(1500, "fly")];
    timers.push(
      setTimeout(() => {
        arrived.current = true;
        if (live) setStage("hold");
      }, T(2900)),
    );
    return () => {
      live = false;
      timers.forEach(clearTimeout);
    };
  }, [result]);

  // the orbs wait over their new homes until both saves are safely written
  useEffect(() => {
    if (stage !== "hold") return;
    const tick = setInterval(() => {
      const o = outcome.current;
      if (!o) return;
      clearInterval(tick);
      if (o.error) {
        setError(o.error);
        setStage("back");
        setTimeout(() => setStage("failed"), T(1400));
      } else {
        setStage("burst");
        setTimeout(() => setStage(evolves ? "evolve" : "done"), T(900));
        if (evolves) setTimeout(() => setStage("done"), T(900 + 2200));
      }
    }, 60);
    return () => clearInterval(tick);
  }, [stage, evolves]);

  const box = useModal<HTMLDivElement>();
  const finished = stage === "done" || stage === "failed";
  const [down, setDown] = useState(false);
  const closing = useRef(false);
  // the key goes down first so you see it pressed, then the screen closes
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    setDown(true);
    setTimeout(() => onClose(stage === "failed" ? error : null), 160);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!finished) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === "Escape" || e.key === " ") {
        e.preventDefault();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [finished]);
  const caption =
    stage === "failed" ? error
    : stage === "evolve" ? [intoLeft, intoRight].filter((x) => x.was).map((x) => `${x.was!.name} is evolving…`).join("  ")
    : stage === "done" ? [intoLeft, intoRight].filter((x) => x.was).map((x) => `${x.was!.name} evolved into ${x.now.name}!`).join("  ") || "Trade complete!"
    : stage === "hold" ? "Saving…"
    : "";

  return (
    <div className={`scrim show-scrim st-${stage}`}>
      <div className="show" ref={box} tabIndex={-1} role="dialog" aria-modal aria-label="Trade">
        <div className="bridge" />
        <Pad side="l" look={left} label={leftLabel} stage={stage} arriving={intoLeft.now} was={intoLeft.was} />
        <Orb dir="lr" stage={stage} />
        <Orb dir="rl" stage={stage} />
        <Pad side="r" look={right} label={rightLabel} stage={stage} arriving={intoRight.now} was={intoRight.was} />
        <div className="show-foot">
          <div className="says" aria-live="assertive"><div className={"caption" + (stage === "failed" ? " bad" : "") + (stage === "done" ? " good" : "")} key={stage}>{caption}</div></div>
          {finished && (
            <button autoFocus className={"show-close" + (stage === "failed" ? " bad" : "") + (down ? " down" : "")} onClick={close}>
              <span className="cap">
                <i className="led" />
                <span>{stage === "failed" ? "Close" : "Done"}</span>
                <kbd aria-hidden>↵</kbd>
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
