import type { AngleSign } from "./angle-math.ts";

const STORAGE_KEY = "openmouse-angle-assist-v1";

/** Directions measured on real hardware, as `vendor:product`. */
const MEASURED: Readonly<Record<string, AngleSign>> = {
  "37b0:000e": -1, // Lamzu Paro Aurora, 8K receiver
};

type SignStorage = Pick<Storage, "getItem" | "setItem">;

function readAll(storage: SignStorage): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}");
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function loadSign(model: string, storage: SignStorage = localStorage): AngleSign {
  const saved = readAll(storage)[model];
  return saved === 1 || saved === -1 ? saved : MEASURED[model] ?? 0;
}

export function saveSign(model: string, sign: AngleSign, storage: SignStorage = localStorage): void {
  if (sign === 0 || loadSign(model, storage) === sign) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...readAll(storage), [model]: sign }));
  } catch {
    // Without storage the direction is simply worked out again next time.
  }
}
