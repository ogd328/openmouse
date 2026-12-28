import type {
  MchoseKeyTravel, MchoseLayoutKey, MchoseLighting, MchosePerformance,
} from "@openmouse/keyboard-protocol/mchose";
import type { KeyboardClient } from "./keyboard-client.ts";
import type { KeyboardCommand, KeyboardWorkspace } from "./keyboard-workspace.ts";
import type { KeyboardIdentityView } from "./types.ts";

/**
 * Luminkey Magger68, read only.
 *
 * It answers the same 64-byte `55`/`AA` frames as MCHOSE's "glw" keyboards, on the same usage
 * 0x0001:0x0000 collection, with every profile at the same offsets (checked on a Magger68,
 * 19f5:fe24, on 2026-12-28). The app only shows the settings, so this file has no way to write
 * them: `send` refuses any command that is not in `READ`.
 */
export const MAGGER68_FILTER = { vendorId: 0x19f5, productId: 0xfe24, usagePage: 0x0001, usage: 0x0000 } as const;

const READ = { base: 0x04, config: 0x05, defaults: 0x07, travel: 0xa0 } as const;
const READS: ReadonlySet<number> = new Set(Object.values(READ));
const REQUEST_FLAG = 0x55;
const CONFIG_SIZE = 64;
const KEY_SLOTS = 128;
const TRAVEL_SIZE = 8 * KEY_SLOTS;
const REPLY_TIMEOUT_MS = 600;
const ATTEMPTS = 3;

export interface MaggerWorkspace {
  /** Active on-board profile, 0-based; everything below belongs to it. */
  profile: number;
  profileCount: number;
  performance: MchosePerformance;
  /** The active profile sends its Mac layer instead of the Windows one. */
  macLayer: boolean;
  lighting: MchoseLighting;
  /** Keys with the slots this keyboard's own factory keymap gives them; -1 when it names none. */
  layout: readonly MchoseLayoutKey[];
  travel: readonly MchoseKeyTravel[];
}

/** 65% layout in key units: `[usage, label, width]`, row by row from the left. */
const ROWS: readonly (readonly (readonly [usage: number, label: string, width?: number])[])[] = [
  [[0x29, "Esc"], [0x1e, "1"], [0x1f, "2"], [0x20, "3"], [0x21, "4"], [0x22, "5"], [0x23, "6"], [0x24, "7"], [0x25, "8"], [0x26, "9"], [0x27, "0"], [0x2d, "-"], [0x2e, "="], [0x2a, "Backspace", 2], [0x35, "`"]],
  [[0x2b, "Tab", 1.5], [0x14, "Q"], [0x1a, "W"], [0x08, "E"], [0x15, "R"], [0x17, "T"], [0x1c, "Y"], [0x18, "U"], [0x0c, "I"], [0x12, "O"], [0x13, "P"], [0x2f, "["], [0x30, "]"], [0x31, "\\", 1.5], [0x4c, "Delete"]],
  [[0x39, "Caps", 1.75], [0x04, "A"], [0x16, "S"], [0x07, "D"], [0x09, "F"], [0x0a, "G"], [0x0b, "H"], [0x0d, "J"], [0x0e, "K"], [0x0f, "L"], [0x33, ";"], [0x34, "'"], [0x28, "Enter", 2.25], [0x4b, "PgUp"]],
  [[0xe1, "LShift", 2.25], [0x1d, "Z"], [0x1b, "X"], [0x06, "C"], [0x19, "V"], [0x05, "B"], [0x11, "N"], [0x10, "M"], [0x36, ","], [0x37, "."], [0x38, "/"], [0xe5, "Right Shift", 1.75], [0x52, "Up"], [0x4e, "PgDn"]],
  [[0xe0, "LCtrl", 1.25], [0xe3, "Win", 1.25], [0xe2, "LAlt", 1.25], [0x2c, "Space", 6.25], [0xe6, "Right Alt"], [0xff, "Fn"], [0xe4, "Right Ctrl"], [0x50, "Left"], [0x51, "Down"], [0x4f, "Right"]],
];

export const MAGGER68_LAYOUT: readonly MchoseLayoutKey[] = ROWS.flatMap((keys, row) => {
  let x = 0;
  return keys.map(([usage, label, width = 1]) => {
    const key = { index: -1, usage, label, row, x, width };
    x += width;
    return key;
  });
});

// The device list sits in the main bundle; the codec loads once this keyboard is in use.
const loadCodec = () => import("@openmouse/keyboard-protocol/mchose");

export class MaggerKeyboardClient implements KeyboardClient {
  readonly family = "magger";
  readonly brand = "Luminkey";
  readonly name = "Magger68";
  readonly device: HIDDevice;
  private latest: MaggerWorkspace | null = null;
  private fresh = false;
  private queue: Promise<unknown> = Promise.resolve();
  private waiting: ((frame: Uint8Array) => void) | null = null;

  constructor(device: HIDDevice) { this.device = device; }

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === MAGGER68_FILTER.vendorId && device.productId === MAGGER68_FILTER.productId
      && device.collections.some((entry) => entry.usagePage === MAGGER68_FILTER.usagePage && entry.usage === MAGGER68_FILTER.usage);
  }

  private readonly onReport = (event: HIDInputReportEvent): void => {
    this.waiting?.(new Uint8Array(event.data.buffer.slice(event.data.byteOffset, event.data.byteOffset + event.data.byteLength)));
  };

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
    this.device.removeEventListener("inputreport", this.onReport);
    this.device.addEventListener("inputreport", this.onReport);
  }

  async close(): Promise<void> {
    this.device.removeEventListener("inputreport", this.onReport);
    this.waiting = null;
    if (this.device.opened) await this.device.close();
  }

  /** The only place that sends anything to the keyboard. */
  private async send(frame: Uint8Array): Promise<void> {
    if (frame[0] !== REQUEST_FLAG || !READS.has(frame[1] ?? 0)) throw new Error("Only reads are allowed on the Magger68.");
    await this.device.sendReport(0, frame as Uint8Array<ArrayBuffer>);
  }

  private read(command: typeof READ[keyof typeof READ], offset: number, size: number): Promise<Uint8Array> {
    const run = async (): Promise<Uint8Array> => {
      const { mchoseReadFrames } = await loadCodec();
      const data = new Uint8Array(size);
      let at = 0;
      for (const frame of mchoseReadFrames(command, offset, size)) {
        const part = await this.exchange(Uint8Array.from(frame));
        data.set(part, at);
        at += part.length;
      }
      return data;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async exchange(request: Uint8Array): Promise<Uint8Array> {
    const { decodeMchoseReply, mchoseReplyMatches } = await loadCodec();
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const data = await new Promise<Uint8Array | null>((resolve, reject) => {
        const finish = (value: Uint8Array | null): void => {
          clearTimeout(timer);
          this.waiting = null;
          resolve(value);
        };
        const timer = setTimeout(() => finish(null), REPLY_TIMEOUT_MS);
        this.waiting = (frame) => {
          const reply = decodeMchoseReply(frame);
          // A short reply would leave gaps that look like real zeros.
          if (reply && mchoseReplyMatches(request, reply) && reply.size === request[4]) finish(Uint8Array.from(reply.data));
        };
        this.send(request).catch((error: unknown) => {
          clearTimeout(timer);
          this.waiting = null;
          reject(error instanceof Error ? error : new Error(String(error)));
        });
      });
      if (data) return data;
    }
    throw new Error("The keyboard did not answer. Close the LUMINKEY driver, reconnect the cable and try again.");
  }

  private async readAll(): Promise<MaggerWorkspace> {
    const codec = await loadCodec();
    const base = codec.decodeMchoseBase(await this.read(READ.base, 0, 16));
    if (!base) throw new Error("The keyboard reported an unreadable profile table.");
    const profile = base.activeProfile;
    const config = await this.read(READ.config, CONFIG_SIZE * profile, CONFIG_SIZE);
    const performance = codec.decodeMchosePerformance(config);
    if (!performance) throw new Error("The keyboard reported unreadable settings.");
    const defaults = codec.decodeMchoseKeymap(await this.read(READ.defaults, 0, KEY_SLOTS * codec.MCHOSE_ACTION_SIZE), KEY_SLOTS);
    const travel = codec.decodeMchoseKeyTravelTable(await this.read(READ.travel, TRAVEL_SIZE * profile, TRAVEL_SIZE));
    return {
      profile,
      profileCount: base.profileCount,
      performance,
      macLayer: performance.layerMode - 4 * profile === 2,
      lighting: codec.decodeMchoseLighting(config),
      layout: codec.mchoseLayoutFromDefaults(defaults, MAGGER68_LAYOUT),
      travel,
    };
  }

  async readIdentity(): Promise<KeyboardIdentityView> {
    this.latest = await this.readAll();
    this.fresh = true;
    return {
      brand: this.brand, name: this.name, boardId: null, capabilities: null,
      firmwareVersion: null, appVersion: null, pcbVersion: null, serial: null,
    };
  }

  /** Every command but a refresh is ignored: there is nothing to write yet. */
  async command(command: KeyboardCommand): Promise<Partial<KeyboardWorkspace>> {
    if (command.kind === "refresh" && !this.fresh) this.latest = await this.readAll();
    this.fresh = false;
    return this.latest ? { magger: this.latest } : {};
  }
}
