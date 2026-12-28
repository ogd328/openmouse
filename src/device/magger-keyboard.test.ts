import assert from "node:assert/strict";
import test from "node:test";
import { MAGGER68_LAYOUT, MaggerKeyboardClient } from "./magger-keyboard.ts";
import type { KeyboardCommand } from "./keyboard-workspace.ts";

const bytes = (text: string): number[] => text.split("-").map((byte) => parseInt(byte, 16));
/** Read from a real Magger68 on 2026-12-28. */
const CONFIG = bytes("50-02-AA-BB-01-01-00-40-03-64-03-00-00-00-02-A6-D0-00-00-00-00-00-00-00-00-32-02-00-01-10-10-10");
const BASE = bytes("00-04-AA-BB-A2-A2-A2-A2-A2-A2-A2-A2-A2-A2-A2-A2");
const TRAVEL = bytes("A2-00-4A-00-0E-0A-0E-0A");
const DEFAULTS = bytes("10-00-87-10-00-4F-10-00-1D-10-00-15-10-00-0B-10-00-13-10-00-4B-10-00-1B-10-00-0E-10-20-00");

function fakeKeyboard({ silent = false, corrupt = 0, profile = 0 } = {}) {
  const regions: Record<number, Uint8Array> = {
    0x04: new Uint8Array(64), 0x05: new Uint8Array(256), 0x07: new Uint8Array(512), 0xa0: new Uint8Array(4096),
  };
  regions[0x04]!.set(BASE);
  regions[0x04]![0] = profile;
  for (let slot = 0; slot < 4; slot += 1) {
    regions[0x05]!.set(CONFIG, 64 * slot);
    if (slot > 0) regions[0x05]![64 * slot + 1] = 4 * slot;
  }
  regions[0x07]!.set(DEFAULTS, 16 * 3);
  for (let at = 17 * 8; at < 30 * 8; at += 8) regions[0xa0]!.set(TRAVEL, at);
  const sent: Uint8Array[] = [];
  const listeners = new Set<(event: HIDInputReportEvent) => void>();
  let spoil = corrupt;
  const device = {
    vendorId: 0x19f5, productId: 0xfe24, productName: "Magger68", opened: false,
    collections: [{ usagePage: 1, usage: 0 }],
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    addEventListener: (_: string, listener: (event: HIDInputReportEvent) => void) => void listeners.add(listener),
    removeEventListener: (_: string, listener: (event: HIDInputReportEvent) => void) => void listeners.delete(listener),
    async sendReport(id: number, data: Uint8Array) {
      assert.equal(id, 0);
      sent.push(new Uint8Array(data));
      if (silent) return;
      const size = data[4]!;
      const at = data[5]! | (data[6]! << 8);
      const reply = new Uint8Array(64);
      reply.set([0xaa, data[1]!, 0, 0, size, data[5]!, data[6]!, 0]);
      reply.set(regions[data[1]!]!.slice(at, at + size), 8);
      reply[3] = reply.slice(4).reduce((sum, byte) => sum + byte, 0) & 0xff;
      if (spoil > 0) { spoil -= 1; reply[3] = (reply[3]! + 1) & 0xff; }
      queueMicrotask(() => listeners.forEach((listener) => listener({ data: new DataView(reply.buffer) } as HIDInputReportEvent)));
    },
  };
  return { device: device as unknown as HIDDevice, sent, listeners };
}

test("only a Magger68's settings interface is claimed", () => {
  const { device } = fakeKeyboard();
  assert.equal(MaggerKeyboardClient.isSupported(device), true);
  assert.equal(MaggerKeyboardClient.isSupported({ ...device, collections: [{ usagePage: 1, usage: 6 }] } as unknown as HIDDevice), false);
  assert.equal(MaggerKeyboardClient.isSupported({ ...device, vendorId: 0x19f5, productId: 0x3246, collections: device.collections } as HIDDevice), false);
});

test("reads the settings the real keyboard reported", async () => {
  const { device } = fakeKeyboard();
  const client = new MaggerKeyboardClient(device);
  await client.open();
  assert.equal((await client.readIdentity()).name, "Magger68");
  const magger = (await client.command({ kind: "refresh" })).magger!;
  assert.equal(magger.profile, 0);
  assert.equal(magger.profileCount, 4);
  assert.equal(magger.macLayer, true);
  assert.equal(magger.performance.pollingHz, 8000);
  assert.equal(magger.lighting.main.brightness, 100);
  const slot = magger.layout.find((key) => key.label === "Z")!.index;
  assert.equal(slot, 18);
  assert.equal(magger.layout.find((key) => key.label === "Right Shift")!.index, 25);
  const travel = magger.travel[slot]!;
  assert.deepEqual([travel.actuation, travel.rapidTriggerPress, travel.pressDeadzone, travel.keyMode], [75, 15, 5, 0]);
});

test("follows the active profile and its own layer", async () => {
  const { device, sent } = fakeKeyboard({ profile: 2 });
  const client = new MaggerKeyboardClient(device);
  await client.open();
  await client.readIdentity();
  const magger = (await client.command({ kind: "refresh" })).magger!;
  assert.equal(magger.profile, 2);
  assert.equal(magger.macLayer, false);
  assert.ok(sent.some((frame) => frame[1] === 0x05 && (frame[5]! | (frame[6]! << 8)) === 128));
  assert.ok(sent.some((frame) => frame[1] === 0xa0 && (frame[5]! | (frame[6]! << 8)) === 2048));
});

test("never sends anything but the four reads, whatever the app asks for", async () => {
  const { device, sent } = fakeKeyboard();
  const client = new MaggerKeyboardClient(device);
  await client.open();
  await client.readIdentity();
  const writes = [
    { kind: "mchosePolling", hz: 1000 }, { kind: "mchoseWinLock", locked: true }, { kind: "mchoseProfile", profile: 1 },
    { kind: "holtekFactoryReset" }, { kind: "refresh" }, { kind: "refresh" },
  ] as KeyboardCommand[];
  for (const command of writes) await client.command(command);
  assert.ok(sent.length > 0);
  for (const frame of sent) {
    assert.equal(frame[0], 0x55);
    assert.ok([0x04, 0x05, 0x07, 0xa0].includes(frame[1]!), `sent ${frame[1]!.toString(16)}`);
    assert.ok(frame.slice(8).every((byte) => byte === 0), "a read carries no data");
  }
  const send = (client as unknown as { send(frame: Uint8Array): Promise<void> }).send.bind(client);
  for (const command of [0x01, 0x02, 0x06, 0x09, 0x0b, 0x0d, 0x0e, 0xa1, 0xa3, 0xa5, 0xa7, 0xaa, 0xdd, 0xde, 0xee, 0x5f, 0x80]) {
    const before = sent.length;
    await assert.rejects(send(Uint8Array.of(0x55, command)), /Only reads/);
    assert.equal(sent.length, before);
  }
});

test("asks again after a damaged reply and gives up on silence", async () => {
  const damaged = new MaggerKeyboardClient(fakeKeyboard({ corrupt: 1 }).device);
  await damaged.open();
  await damaged.readIdentity();
  const silent = fakeKeyboard({ silent: true });
  const client = new MaggerKeyboardClient(silent.device);
  await client.open();
  await assert.rejects(client.readIdentity(), /did not answer/);
  assert.equal(silent.sent.length, 3);
  await client.close();
  assert.equal(silent.listeners.size, 0);
});

test("the drawing has the keyboard's 68 keys, each row 16 units wide", () => {
  assert.equal(MAGGER68_LAYOUT.length, 68);
  assert.equal(new Set(MAGGER68_LAYOUT.map((key) => key.usage)).size, 68);
  for (let row = 0; row < 5; row += 1) {
    assert.equal(MAGGER68_LAYOUT.filter((key) => key.row === row).reduce((sum, key) => sum + key.width, 0), 16);
  }
});
