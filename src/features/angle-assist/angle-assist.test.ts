import assert from "node:assert/strict";
import test from "node:test";
import { StrokeTracker, advise, detectSign, measure, type AngleSign, type Measurement } from "./angle-math.ts";
import { loadSign, saveSign } from "./sign-store.ts";

/** Repeatable noise, so a failure can be reproduced. */
function noise(seed: number): () => number {
  let state = seed;
  const next = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
}

/** Hand swipes: `angle` positive = up to the right, `arc` = bulge as a share of the width. */
function swipe(angle: number, { width = 5000, strokes = 27, arc = 0.05, jitter = 1, steps = 60, seed = 7 } = {}): StrokeTracker {
  const tracker = new StrokeTracker();
  const random = noise(seed);
  let hand = { x: 0, y: 0 };
  let sent = { x: 0, y: 0 };
  let dir = 1;
  for (let stroke = 0; stroke < strokes; stroke += 1) {
    const length = width * (1 + 0.12 * random());
    const turn = ((angle + jitter * random()) * Math.PI) / 180;
    const from = hand;
    for (let step = 1; step <= steps; step += 1) {
      const t = 0.5 - 0.5 * Math.cos((Math.PI * step) / steps);
      const along = dir * length * t;
      const across = arc * length * 4 * t * (1 - t);
      hand = {
        x: from.x + along * Math.cos(turn) - across * Math.sin(turn),
        y: from.y + along * Math.sin(turn) + across * Math.cos(turn),
      };
      const dx = Math.round(hand.x - sent.x);
      const dy = Math.round(hand.y - sent.y);
      sent = { x: sent.x + dx, y: sent.y + dy };
      tracker.add(dx, -dy);
    }
    dir = -dir;
  }
  return tracker;
}

function angleOf(angle: number, options?: Parameters<typeof swipe>[1]): Measurement {
  const result = measure(swipe(angle, options).strokes);
  assert.ok(result, "expected a result");
  return result;
}

test("finds the angle across the whole range", () => {
  for (const angle of [0, 1, -3, 6.8, -12, 25, -30]) {
    assert.ok(Math.abs(angleOf(angle).angle - angle) < 0.8, `${angle} gave ${angleOf(angle).angle}`);
  }
});

test("low and high resolution mice agree", () => {
  assert.ok(Math.abs(angleOf(7, { width: 1200, steps: 25 }).angle - 7) < 0.8);
  assert.ok(Math.abs(angleOf(7, { width: 20000, steps: 1600 }).angle - 7) < 0.8);
});

test("a big wrist arc does not pull the answer", () => {
  assert.ok(Math.abs(angleOf(7, { arc: 0.2 }).angle - 7) < 0.8);
});

test("gives no result from too few swipes", () => {
  assert.equal(measure(swipe(5, { strokes: 4 }).strokes), null);
  assert.equal(measure([]), null);
});

test("tells which way a mouse counts, or that the setting did nothing", () => {
  assert.equal(detectSign({ setting: 0, angle: 7 }, { setting: 7, angle: 0.2 }), -1);
  assert.equal(detectSign({ setting: 0, angle: 7 }, { setting: 7, angle: 13.8 }), 1);
  assert.equal(detectSign({ setting: 0, angle: 7 }, { setting: 7, angle: 7.1 }), "ignored");
  assert.equal(detectSign({ setting: 0, angle: 7 }, { setting: 1, angle: 0 }), 0);
});

test("following the advice levels any mouse", () => {
  for (const device of [1, -1] as const) {
    for (const [tilt, start] of [[2, 0], [7, 0], [-11, 0], [24, 0], [-8, 12]] as const) {
      let setting: number = start;
      let sign: AngleSign = 0;
      let previous: { setting: number; angle: number } | null = null;
      let level = false;
      for (let round = 0; round < 5 && !level; round += 1) {
        const { angle } = angleOf(tilt + device * setting, { seed: 11 + round });
        const plan = advise({ setting, angle, sign, previous });
        previous = { setting, angle };
        sign = plan.sign;
        level = plan.kind === "good";
        if (!level) setting = plan.target;
      }
      assert.ok(level && Math.abs(tilt + device * setting) <= 1.3, `tilt ${tilt}, direction ${device}, ended at ${setting}`);
    }
  }
});

test("a known direction needs no trial, and the range is respected", () => {
  assert.deepEqual(advise({ setting: 0, angle: -6.2, sign: -1, previous: null }), { kind: "set", target: -6, sign: -1, tilt: -6.2 });
  const far = advise({ setting: 0, angle: 38, sign: -1, previous: null });
  assert.equal(far.kind, "over-range");
  assert.equal(far.target, 30);
  assert.equal(advise({ setting: 0, angle: 25, sign: -1, previous: null, min: -20, max: 20 }).target, 20);
});

test("remembers the direction per model and survives broken storage", () => {
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
  assert.equal(loadSign("37b0:000e", storage), -1);
  assert.equal(loadSign("1234:5678", storage), 0);
  saveSign("1234:5678", 1, storage);
  assert.equal(loadSign("1234:5678", storage), 1);
  data.set("openmouse-angle-assist-v1", "not json");
  assert.equal(loadSign("1234:5678", storage), 0);
});
