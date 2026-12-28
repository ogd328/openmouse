/**
 * Angle tuning for Lamzu's own mice (vendor id 0x37b0).
 *
 * `@openmouse/protocol` 0.93.0 only reads and writes the sensor angle on LunaFury mice, although
 * Lamzu's firmware answers the same two commands. Read confirmed on a Paro Aurora behind its 8K
 * receiver (37b0:000e, 2026-12-28): the reply held the angle set in Lamzu's own software.
 *
 * The control appears only when the mouse answers the read, and every write is read back.
 */
import { LAMZU_INCA_VENDOR_ID, LUNAFURY_READ, LUNAFURY_WRITE, lunafuryDecodeAngle } from "@openmouse/protocol/lamzu";
import type { MouseStatus } from "@openmouse/protocol/drivers/mouse-types";

type AngleRequest = ReturnType<typeof LUNAFURY_READ.angle> & { attempts?: number };

/** The parts of `LamzuHidClient` used here; most are private in its type declarations. */
interface LamzuInternals {
  readonly device: { readonly vendorId: number };
  activeProfile: number;
  lastStatus: MouseStatus | null;
  deviceBrand(): string;
  currentProfile(): Promise<number>;
  request(spec: AngleRequest): Promise<Uint8Array>;
  readLunaFury(spec: AngleRequest): Promise<Uint8Array>;
  readStatusNow(live?: boolean): Promise<MouseStatus>;
  setAngleTuning(degrees: number): Promise<number>;
}

const patched = new WeakSet<object>();

function isLamzuOwn(client: LamzuInternals): boolean {
  return client.device.vendorId === LAMZU_INCA_VENDOR_ID && client.deviceBrand() === "Lamzu";
}

export function enableLamzuAngle(driver: { prototype: unknown }): void {
  const proto = driver.prototype as LamzuInternals;
  if (patched.has(proto)) return;
  patched.add(proto);
  const readStatusNow = proto.readStatusNow;
  const setAngleTuning = proto.setAngleTuning;

  proto.readStatusNow = async function (this: LamzuInternals, live = false): Promise<MouseStatus> {
    // A live refresh carries the previous status over, angle included.
    const carried = live && this.lastStatus !== null;
    const status = await readStatusNow.call(this, live);
    if (carried || !isLamzuOwn(this)) return status;
    const reply = await this.readLunaFury({ ...LUNAFURY_READ.angle(this.activeProfile), attempts: 3 }).catch(() => null);
    const angle = lunafuryDecodeAngle(reply);
    if (angle === null) return status;
    this.lastStatus = { ...status, angleTuning: angle };
    return this.lastStatus;
  };

  proto.setAngleTuning = async function (this: LamzuInternals, degrees: number): Promise<number> {
    if (!isLamzuOwn(this)) return setAngleTuning.call(this, degrees);
    LUNAFURY_WRITE.angle(1, degrees); // throws on anything but a whole number from -30 to 30
    const profile = await this.currentProfile();
    await this.request(LUNAFURY_WRITE.angle(profile, degrees));
    const confirmed = lunafuryDecodeAngle(await this.readLunaFury(LUNAFURY_READ.angle(profile)));
    if (confirmed !== degrees) throw new Error(`The mouse did not confirm the ${degrees}° sensor angle.`);
    if (this.lastStatus) this.lastStatus = { ...this.lastStatus, angleTuning: confirmed };
    return confirmed;
  };
}
