/**
 * Works out the sensor angle from side-to-side swipes.
 * Angles are positive when a swipe to the right goes up. Mouse Y grows downwards.
 */
export interface Point { x: number; y: number }

export interface Stroke {
  /** 1 = to the right, -1 = to the left. */
  dir: 1 | -1;
  width: number;
  angle: number;
  /** For drawing, centred on the stroke's middle. */
  shape: Point[];
}

export interface Measurement {
  angle: number;
  /** About 95% of repeat measurements with the same grip should land within ± this. */
  margin: number;
  right: number;
  left: number;
  used: number;
}

/** 1 = a higher setting tilts swipes up to the right, -1 = down, 0 = not known yet. */
export type AngleSign = 1 | -1 | 0;

export interface Advice {
  kind: "good" | "try" | "set" | "over-range" | "not-applied";
  target: number;
  sign: AngleSign;
  /** Angle at a setting of 0: positive = the mouse is held turned to the right. Null when unknown. */
  tilt: number | null;
}

export const TARGET_STROKES = 24;
export const MIN_STROKES_PER_SIDE = 3;
const LEVEL = 0.75;
const STORE_STEP = 4;
const MIN_TURN = 30;
const MIN_WIDTH = 200;

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Slope in a frame turned by `angle`. Skips 10% at both ends, where the hand turns round. */
function slopeAt(points: readonly Point[], angle: number): number {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const origin = points[0]!;
  const turned = points.map((point) => {
    const x = point.x - origin.x;
    const y = point.y - origin.y;
    return { x: x * cos + y * sin, y: y * cos - x * sin };
  });
  const end = turned[turned.length - 1]!.x;
  const dir = Math.sign(end);
  const samples = 33;
  let index = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < samples; i += 1) {
    const x = end * (0.1 + (0.8 * i) / (samples - 1));
    while (index < turned.length - 2 && (turned[index + 1]!.x - x) * dir < 0) index += 1;
    const from = turned[index]!;
    const to = turned[index + 1]!;
    const span = to.x - from.x;
    const y = from.y + (to.y - from.y) * (span === 0 ? 0 : (x - from.x) / span);
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  return (samples * sxy - sx * sy) / (samples * sxx - sx * sx);
}

/**
 * Swipes from the wrist are arcs. Refitting in a frame turned by the angle found so far keeps
 * the bulge symmetric, so it does not pull the answer to one side.
 */
export function fitStroke(points: readonly Point[], dir: 1 | -1): Stroke | null {
  if (points.length < 5) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const width = Math.abs(last.x - first.x);
  if (width < MIN_WIDTH) return null;
  let angle = Math.atan((last.y - first.y) / (last.x - first.x));
  for (let i = 0; i < 5; i += 1) angle += Math.atan(slopeAt(points, angle));
  const cx = (first.x + last.x) / 2;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const step = Math.max(1, Math.floor(points.length / 40));
  return {
    dir,
    width,
    angle: (-angle * 180) / Math.PI,
    shape: points.filter((_, index) => index % step === 0).map((point) => ({ x: point.x - cx, y: point.y - cy })),
  };
}

/** Joins mouse deltas and cuts them into strokes wherever the hand turns round. */
export class StrokeTracker {
  readonly strokes: Stroke[] = [];
  private points: Point[] = [{ x: 0, y: 0 }];
  private x = 0;
  private y = 0;
  private extreme = 0;
  private extremeCount = 0;
  private dir: 1 | -1 | 0 = 0;
  private skippedFirst = false;

  add(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.x += dx;
    this.y += dy;
    const last = this.points[this.points.length - 1]!;
    if (Math.abs(this.x - last.x) + Math.abs(this.y - last.y) >= STORE_STEP) this.points.push({ x: this.x, y: this.y });
    const turn = Math.max(MIN_TURN, 0.1 * median(this.strokes.map((stroke) => stroke.width)));
    if (this.dir === 0) {
      const moved = this.x - this.points[0]!.x;
      if (Math.abs(moved) > turn) {
        this.dir = moved > 0 ? 1 : -1;
        this.extreme = this.x;
        this.extremeCount = this.points.length;
      }
      return;
    }
    if ((this.x - this.extreme) * this.dir > 0) {
      this.extreme = this.x;
      this.extremeCount = this.points.length;
    } else if ((this.extreme - this.x) * this.dir > turn) {
      this.close(this.points.slice(0, this.extremeCount), this.dir);
      this.points = this.points.slice(this.extremeCount - 1);
      this.dir = this.dir === 1 ? -1 : 1;
      this.extreme = this.x;
      this.extremeCount = this.points.length;
    }
  }

  private close(points: readonly Point[], dir: 1 | -1): void {
    // The first stroke starts mid-movement, right after the click.
    if (!this.skippedFirst) {
      this.skippedFirst = true;
      return;
    }
    const stroke = fitStroke(points, dir);
    if (stroke) this.strokes.push(stroke);
  }
}

/** Leaves out strokes much shorter than usual and near-vertical movement. */
export function usableStrokes(strokes: readonly Stroke[]): Stroke[] {
  const shortest = 0.4 * median(strokes.map((stroke) => stroke.width));
  return strokes.filter((stroke) => stroke.width >= shortest && Math.abs(stroke.angle) <= 60);
}

function withoutOutliers(values: readonly number[]): number[] {
  const middle = median(values);
  const limit = Math.max(2, 3 * 1.4826 * median(values.map((value) => Math.abs(value - middle))));
  return values.filter((value) => Math.abs(value - middle) <= limit);
}

function meanAndError(values: readonly number[]): { mean: number; variance: number } {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (values.length < 2) return { mean, variance: 0 };
  const squares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  return { mean, variance: squares / (values.length - 1) / values.length };
}

export function measure(strokes: readonly Stroke[]): Measurement | null {
  const usable = usableStrokes(strokes);
  const side = (dir: 1 | -1): number[] => usable.filter((stroke) => stroke.dir === dir).map((stroke) => stroke.angle);
  const rights = side(1);
  const lefts = side(-1);
  if (rights.length < MIN_STROKES_PER_SIDE || lefts.length < MIN_STROKES_PER_SIDE) return null;
  const keptRight = withoutOutliers(rights);
  const keptLeft = withoutOutliers(lefts);
  const right = meanAndError(keptRight);
  const left = meanAndError(keptLeft);
  return {
    // Out and back swipes differ, so each side counts for half whatever its number of strokes.
    angle: (right.mean + left.mean) / 2,
    margin: Math.max(0.1, (1.96 * Math.sqrt(right.variance + left.variance)) / 2),
    right: right.mean,
    left: left.mean,
    used: keptRight.length + keptLeft.length,
  };
}

/** Compares measurements at two settings. "ignored" = the setting changed but the swipes did not. */
export function detectSign(
  before: { setting: number; angle: number },
  after: { setting: number; angle: number },
): AngleSign | "ignored" {
  const change = after.setting - before.setting;
  if (Math.abs(change) < 2) return 0;
  const ratio = (after.angle - before.angle) / change;
  if (Math.abs(ratio) >= 0.5 && Math.abs(ratio) <= 1.6) return ratio > 0 ? 1 : -1;
  if (Math.abs(change) >= 4 && Math.abs(ratio) < 0.3) return "ignored";
  return 0;
}

export function advise({ setting, angle, sign, previous, min = -30, max = 30 }: {
  setting: number;
  angle: number;
  sign: AngleSign;
  previous: { setting: number; angle: number } | null;
  min?: number;
  max?: number;
}): Advice {
  const detected = previous ? detectSign(previous, { setting, angle }) : 0;
  if (detected === "ignored") return { kind: "not-applied", target: setting, sign, tilt: null };
  const known = detected || sign;
  const tilt = known !== 0 || setting === 0 ? angle - known * setting : null;
  if (Math.abs(angle) < LEVEL) return { kind: "good", target: setting, sign: known, tilt };
  // Until the direction is known, try the most common one: a higher value levels a mouse held turned right.
  const wanted = Math.round(setting - angle / (known || -1));
  const target = Math.max(min, Math.min(max, wanted));
  if (known === 0) return { kind: "try", target, sign: known, tilt };
  return { kind: target === wanted ? "set" : "over-range", target, sign: known, tilt };
}
