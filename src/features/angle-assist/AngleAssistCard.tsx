import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import * as control from "../../device/controller";
import { isPulsarProProtocol } from "../../device/traits";
import type { ControlSnapshot } from "../../device/types";
import {
  StrokeTracker, TARGET_STROKES, advise, measure, usableStrokes,
  type Advice, type Measurement, type Stroke,
} from "./angle-math";
import { loadSign, saveSign } from "./sign-store";
import { angleText, type AngleString } from "./strings";

type Phase = "idle" | "measuring" | "result" | "failed" | "writing" | "written" | "write-failed";

const VIEW_W = 360;
const VIEW_H = 150;
const NOISY_MARGIN = 1.5;

const signed = (value: number): string => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)}°`;
const degrees = (value: number): string => `${Math.abs(value).toFixed(1)}°`;
const signedDegrees = (value: number): string => `${value > 0.05 ? "+" : value < -0.05 ? "−" : ""}${degrees(value)}`;

/** Needs a driver that can both report and write the angle; the brand does not matter. */
export function angleAssistAvailable(snapshot: ControlSnapshot): boolean {
  return snapshot.status?.angleTuning != null && snapshot.capabilities?.angleTuningWritable === true;
}

function modelKey(snapshot: ControlSnapshot): string {
  const device = snapshot.devices?.find((entry) => entry.selected);
  const hex = (value: number): string => value.toString(16).padStart(4, "0");
  return device ? `${hex(device.vendorId)}:${hex(device.productId)}` : snapshot.status?.name ?? "";
}

function Trail({ strokes, angle, label }: { strokes: readonly Stroke[]; angle: number | null; label: string }): ReactNode {
  const widest = strokes.reduce((most, stroke) => Math.max(most, stroke.width), 1);
  const scale = (VIEW_W * 0.78) / widest;
  const radians = ((angle ?? 0) * Math.PI) / 180;
  const dx = Math.cos(radians) * VIEW_W * 0.42;
  const dy = Math.sin(radians) * VIEW_W * 0.42;
  return (
    <svg viewBox={`${-VIEW_W / 2} ${-VIEW_H / 2} ${VIEW_W} ${VIEW_H}`} aria-hidden="true">
      <line stroke="var(--line-3)" strokeDasharray="4 4" x1={-VIEW_W / 2 + 12} x2={VIEW_W / 2 - 12} y1="0" y2="0" />
      <text fill="var(--text-3)" fontSize="10" x={-VIEW_W / 2 + 12} y="14">{label}</text>
      {strokes.map((stroke, index) => (
        <polyline
          key={index}
          fill="none"
          stroke="var(--accent)"
          strokeOpacity="0.38"
          strokeWidth="1.4"
          strokeLinejoin="round"
          points={stroke.shape.map((point) => `${(point.x * scale).toFixed(1)},${(point.y * scale).toFixed(1)}`).join(" ")}
        />
      ))}
      {angle === null ? null : <line stroke="var(--text-1)" strokeWidth="2.4" strokeLinecap="round" x1={-dx} y1={dy} x2={dx} y2={-dy} />}
    </svg>
  );
}

export function AngleAssistCard({ snapshot }: { snapshot: ControlSnapshot }): ReactNode {
  const status = snapshot.status;
  const model = modelKey(snapshot);
  const setting = status?.angleTuning ?? 0;
  const pro = status ? isPulsarProProtocol(status) : false;
  const min = status?.ui?.angleTuningRange?.min ?? -30;
  const max = status?.ui?.angleTuningRange?.max ?? 30;

  const [phase, setPhase] = useState<Phase>("idle");
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [result, setResult] = useState<Measurement | null>(null);
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [failure, setFailure] = useState<AngleString>("tooFew");
  const [accelerated, setAccelerated] = useState(false);
  const pad = useRef<HTMLDivElement>(null);
  const tracker = useRef<StrokeTracker | null>(null);
  const measuring = useRef(false);
  const previous = useRef<{ setting: number; angle: number } | null>(null);
  const context = useRef({ setting, model, min, max });
  context.current = { setting, model, min, max };

  const finish = useCallback((): void => {
    if (!measuring.current) return;
    measuring.current = false;
    if (document.pointerLockElement === pad.current) document.exitPointerLock();
    const all = tracker.current?.strokes ?? [];
    setStrokes(usableStrokes(all));
    const next = measure(all);
    setResult(next);
    if (!next) {
      setFailure("tooFew");
      setPhase("failed");
      return;
    }
    const now = context.current;
    const plan = advise({
      setting: now.setting, angle: next.angle, sign: loadSign(now.model), previous: previous.current, min: now.min, max: now.max,
    });
    saveSign(now.model, plan.sign);
    previous.current = { setting: now.setting, angle: next.angle };
    setAdvice(plan);
    setPhase("result");
  }, []);

  useEffect(() => {
    // Another mouse, or none: nothing measured so far applies to it.
    previous.current = null;
    setPhase("idle");
    setStrokes([]);
    setResult(null);
    setAdvice(null);
  }, [model]);

  useEffect(() => {
    if (phase !== "measuring") return;
    let frame = 0;
    const onMove = (event: MouseEvent): void => {
      const current = tracker.current;
      if (!measuring.current || !current || document.pointerLockElement !== pad.current) return;
      const before = current.strokes.length;
      current.add(event.movementX, event.movementY);
      if (current.strokes.length === before) return;
      const usable = usableStrokes(current.strokes);
      if (usable.length >= TARGET_STROKES) {
        finish();
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setStrokes(usable));
    };
    const onDown = (event: MouseEvent): void => {
      event.preventDefault();
      finish();
    };
    const onLock = (): void => {
      if (document.pointerLockElement !== pad.current) finish();
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("pointerlockchange", onLock);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("pointerlockchange", onLock);
    };
  }, [phase, finish]);

  // Leaving the page must hand the cursor back.
  useEffect(() => {
    const element = pad.current;
    return () => {
      measuring.current = false;
      if (element && document.pointerLockElement === element) document.exitPointerLock();
    };
  }, []);

  if (!status || status.angleTuning == null) return null;
  const locale = snapshot.preferences.locale;
  const text = (key: AngleString, vars?: Record<string, string | number>): string => angleText(locale, key, vars);
  const snapping = status.angleSnapping === true;
  const pending = snapshot.pending.count > 0;
  const busy = phase === "writing" || snapshot.settingInProgress;

  async function start(): Promise<void> {
    const element = pad.current;
    if (!element) return;
    tracker.current = new StrokeTracker();
    setStrokes([]);
    setResult(null);
    setAdvice(null);
    try {
      try {
        // Raw movement, without the Windows pointer speed and acceleration.
        await element.requestPointerLock({ unadjustedMovement: true });
        setAccelerated(false);
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotSupportedError") throw error;
        await element.requestPointerLock();
        setAccelerated(true);
      }
    } catch {
      setFailure("noCapture");
      setPhase("failed");
      return;
    }
    measuring.current = true;
    setPhase("measuring");
  }

  async function write(target: number): Promise<void> {
    setPhase("writing");
    if (pro) control.applyProSetting("angleTuning", target);
    else control.applyAngleTuning(target);
    const outcome = await control.flashPendingChanges().catch(() => "failed" as const);
    setPhase(outcome === "written" || outcome === "unchanged" ? "written" : "write-failed");
  }

  async function turnOffSnapping(): Promise<void> {
    control.applyPulsarToggle("angleSnapping", false);
    await control.flashPendingChanges().catch(() => undefined);
  }

  const showsPlan = phase === "result" && result !== null && advice !== null;
  const canWrite = showsPlan && advice.target !== setting && advice.kind !== "good" && advice.kind !== "not-applied";
  const planText: Record<Advice["kind"], AngleString> = {
    good: "good", try: "try", set: "set", "over-range": "overRange", "not-applied": "notApplied",
  };

  let message = text("how");
  if (phase === "measuring") message = text("stop");
  else if (phase === "failed") message = text(failure);
  else if (phase === "writing") message = text("writing");
  else if (phase === "written") message = text("written", { value: signed(setting) });
  else if (phase === "write-failed") message = text("writeFailed");
  else if (showsPlan) message = text(planText[advice.kind], { value: signed(advice.target) });

  let headline = text("swipe");
  if (phase === "measuring" && strokes.length > 0) headline = text("progress", { n: strokes.length, total: TARGET_STROKES });
  else if (result) {
    headline = Math.abs(result.angle) < 0.05 ? text("flat") : text(result.angle > 0 ? "up" : "down", { deg: degrees(result.angle) });
  }
  const tilt = showsPlan ? advice.tilt : null;

  return (
    <article id="angle-assist-card" className="setting-card">
      <div className="setting-heading compact">
        <div><h2>{text("title")}</h2></div>
        <output>{signed(setting)}</output>
      </div>
      <small className="setting-note">{text("intro")}</small>

      <div ref={pad} className={`angle-assist-pad${phase === "measuring" ? " is-measuring" : ""}`}>
        <strong>{phase === "idle" || phase === "failed" ? "" : headline}</strong>
        <Trail strokes={strokes} angle={phase === "measuring" ? null : result?.angle ?? null} label={text("level")} />
        <small className="setting-note">
          {result && phase !== "measuring" ? text("detail", {
            margin: degrees(result.margin), right: signedDegrees(result.right), left: signedDegrees(result.left), n: result.used,
          }) : ""}
        </small>
      </div>

      {snapping && phase !== "measuring" ? (
        <>
          <small className="setting-note setting-note-warning">{text("snapOn")}</small>
          <button type="button" className="om-btn is-primary" disabled={busy || pending} onClick={() => void turnOffSnapping()}>
            {text("snapOff")}
          </button>
        </>
      ) : (
        <>
          <p className={phase === "failed" || phase === "write-failed" ? "setting-note-warning" : undefined} aria-live="polite">{message}</p>
          {tilt !== null && Math.abs(tilt) >= 0.75 ? (
            <small className="setting-note">{text(tilt > 0 ? "turnedRight" : "turnedLeft", { deg: degrees(tilt) })}</small>
          ) : null}
          {showsPlan && result.margin > NOISY_MARGIN ? <small className="setting-note setting-note-warning">{text("noisy")}</small> : null}
          {accelerated && result ? <small className="setting-note setting-note-warning">{text("accelerated")}</small> : null}
          {phase === "measuring" ? null : (
            <div className="om-about-links">
              {canWrite ? (
                <button type="button" className="om-btn is-primary" disabled={busy || pending} onClick={() => void write(advice.target)}>
                  {text("write", { value: signed(advice.target) })}
                </button>
              ) : null}
              <button type="button" className={`om-btn${canWrite ? "" : " is-primary"}`} disabled={busy || pending} onClick={() => void start()}>
                {text(phase === "written" ? "check" : phase === "idle" ? "start" : "again")}
              </button>
            </div>
          )}
        </>
      )}
      {pending && !busy ? <small className="setting-note setting-note-warning">{text("pending")}</small> : null}
    </article>
  );
}
