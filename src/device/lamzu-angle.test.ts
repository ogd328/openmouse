import assert from "node:assert/strict";
import test from "node:test";
import { LamzuHidClient } from "@openmouse/protocol/drivers/lamzu/hid";
import { enableLamzuAngle } from "./lamzu-angle.ts";

(globalThis as { window?: unknown }).window ??= globalThis;
enableLamzuAngle(LamzuHidClient);
enableLamzuAngle(LamzuHidClient); // a second call must not wrap it twice

/** Answers the way a Paro Aurora did over its 8K receiver. */
function paro({ vendorId = 0x37b0, productId = 0x000e, angle = -6 as number | null, stuck = false } = {}) {
  const writes: number[][] = [];
  let reply = new Uint8Array(64);
  let current = angle;
  const values: Record<string, number[]> = {
    "0:81": [1, 0, 0, 1], "0:83": [0, 80], "0:85": [1], "0:87": [1, 0, 60], "0:88": [1, 2],
    "1:80": [1, 0x40], "1:81": [1, 2, 0x03, 0x20, 0x03, 0x20, 0x06, 0x40, 0x06, 0x40], "1:82": [1, 1], "1:84": [1, 1], "1:88": [1, 1],
    "1:89": [1, 1], "1:8a": [1, 0], "1:8b": [1, 0], "1:8d": [1, 0], "1:93": [1, 0],
  };
  const device = {
    vendorId, productId, productName: "LAMZU PARO 8K Receiver", opened: true,
    collections: [{ usagePage: 0xffff, usage: 0, featureReports: [{ reportId: 0 }], inputReports: [], outputReports: [], children: [] }],
    open: async () => undefined, close: async () => undefined, addEventListener() {}, removeEventListener() {},
    sendFeatureReport: async (_id: number, data: Uint8Array) => {
      const packet = new Uint8Array(data);
      const page = packet[4]!;
      const command = packet[5]!;
      if (command < 0x80) {
        writes.push([page, command, ...packet.slice(6, 6 + packet[3]!)]);
        if (page === 1 && command === 0x14 && !stuck) current = packet[7]! > 127 ? packet[7]! - 256 : packet[7]!;
      }
      const isAngle = page === 1 && command === 0x94;
      const value = isAngle ? current === null ? undefined : [1, current & 0xff] : command < 0x80 ? [1] : values[`${page}:${command.toString(16)}`];
      reply = new Uint8Array(64);
      reply.set(value ? [0xa1, 0, packet[2]!, value.length, page, command, ...value] : [0xa2, 0, packet[2]!, 0, page, command]);
    },
    receiveFeatureReport: async () => new DataView(reply.buffer.slice(0)),
  };
  return { client: new LamzuHidClient(device as unknown as HIDDevice), writes };
}

test("a Paro reports its sensor angle", async () => {
  const { client, writes } = paro();
  const status = await client.readStatus();
  assert.equal(status.brand, "Lamzu");
  assert.equal(status.angleTuning, -6);
  assert.equal((await client.readStatus(true)).angleTuning, -6);
  assert.deepEqual(writes, [], "reading must not write");
});

test("writes one angle command and confirms it", async () => {
  const { client, writes } = paro();
  await client.readStatus();
  assert.equal(await client.setAngleTuning(-9), -9);
  assert.deepEqual(writes, [[1, 0x14, 1, 0xf7]]);
  assert.equal((await client.readStatus()).angleTuning, -9);
});

test("refuses values the mouse can't take and reports a write that did not land", async () => {
  const { client, writes } = paro();
  await assert.rejects(client.setAngleTuning(31));
  await assert.rejects(client.setAngleTuning(1.5));
  assert.deepEqual(writes, []);
  await assert.rejects(paro({ stuck: true }).client.setAngleTuning(4), /did not confirm/);
});

test("a mouse that does not know the command shows no angle", async () => {
  const status = await paro({ angle: null }).client.readStatus();
  assert.equal(status.angleTuning ?? null, null);
  assert.equal(status.dpi, 800);
});

test("mice on the older shared vendor id stay as they were", async () => {
  const { client, writes } = paro({ vendorId: 0x373e, productId: 0x001c });
  await assert.rejects(client.setAngleTuning(4));
  assert.deepEqual(writes, []);
});
