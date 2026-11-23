import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import BigNumber from "bignumber.js";

const requireKernel = createRequire(
  new URL("../../../packages/shared-kernel/package.json", import.meta.url),
);
const { HttpTransport, InfoClient, SubscriptionClient, WebSocketTransport } = await import(
  requireKernel.resolve("@nktkas/hyperliquid")
);
const { inflateSync, strFromU8 } = requireKernel("fflate");

const output = fileURLToPath(new URL("./capture.ndjson", import.meta.url));
writeFileSync(output, "");
const record = (entry) =>
  appendFileSync(output, JSON.stringify({ receivedAt: Date.now(), ...entry }) + "\n");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const info = new InfoClient({ transport: new HttpTransport({ isTestnet: true }) });
const socket = new WebSocketTransport({ isTestnet: true });
const client = new SubscriptionClient({ transport: socket });
socket.socket.addEventListener("message", (event) => {
  if (typeof event.data === "string") record({ kind: "wire", message: JSON.parse(event.data) });
});
const coins = ["ETH", "BTC", "@1035", "#230880"];
const groupings = [{}, { s: 5 }, { s: 5, m: 2 }, { s: 5, m: 5 }, { s: 4 }, { s: 3 }, { s: 2 }];
const normalize = (value) => {
  assert.equal(typeof value, "string");
  const parsed = new BigNumber(value);
  assert(parsed.isFinite() && parsed.gte(0));
  return parsed.toFixed();
};
function reconstruct(previous, frame) {
  if (frame.s)
    return {
      ...frame.s,
      levels: frame.s.levels.map((side) =>
        side.map(({ px, sz }) => ({ px: normalize(px), sz: normalize(sz) })),
      ),
    };
  const delta = frame.u ?? JSON.parse(strFromU8(inflateSync(Buffer.from(frame.c, "base64"))));
  assert(previous, "delta before snapshot");
  assert.equal(previous.coin, delta.c);
  assert(delta.t >= previous.time, "backward timestamp");
  const levels = previous.levels.map((side, sideIndex) => {
    const removed = new Set(delta.r[sideIndex]);
    for (const index of removed)
      assert(Number.isInteger(index) && index >= 0 && index < side.length, "invalid removal index");
    const remaining = new Map(
      side.filter((_, index) => !removed.has(index)).map((level) => [level.px, level]),
    );
    for (const { p, s } of delta.l[sideIndex])
      remaining.set(normalize(p), { px: normalize(p), sz: normalize(s) });
    return [...remaining.values()].sort(
      (a, b) => new BigNumber(a.px).comparedTo(b.px) * (sideIndex === 0 ? -1 : 1),
    );
  });
  return { coin: delta.c, time: delta.t, levels, spread: delta.s };
}

try {
  for (const grouping of groupings) {
    const id = !grouping.s
      ? "full"
      : `sig:${grouping.s}${grouping.s === 5 ? `:m:${grouping.m ?? 1}` : ""}`;
    const states = new Map();
    const subs = [];
    record({ kind: "round-start", id, coins, grouping });
    for (const coin of coins) {
      const payload = { type: "l2", c: coin, ...grouping };
      record({ kind: "send", payload });
      subs.push(
        await client.config_.transport.subscribe("l2", payload, ({ detail }) => {
          const decoded = detail.c
            ? { u: JSON.parse(strFromU8(inflateSync(Buffer.from(detail.c, "base64")))) }
            : detail;
          const frameCoin = decoded.s?.coin ?? decoded.u?.c;
          if (frameCoin !== coin) return;
          try {
            const state = reconstruct(states.get(coin), decoded);
            states.set(coin, state);
            record({ kind: "book", id, coin, frame: detail, state });
          } catch (error) {
            record({ kind: "codec-error", id, coin, error: error.message, frame: detail });
          }
        }),
      );
    }
    const started = Date.now();
    while (Date.now() - started < 20_000) {
      await Promise.all(
        coins.map(async (coin) => {
          const request = {
            coin,
            ...(grouping.s ? { nSigFigs: grouping.s } : {}),
            ...(grouping.m ? { mantissa: grouping.m } : {}),
          };
          const requestAt = Date.now();
          try {
            const response = await info.l2Book(request);
            record({ kind: "rest", id, coin, requestAt, request, response });
          } catch (error) {
            record({ kind: "rest-error", id, coin, request, error: error.message });
          }
        }),
      );
      await sleep(750);
    }
    for (const sub of subs) await sub.unsubscribe();
    record({ kind: "round-end", id });
    console.log(
      id,
      [...states].map(([coin, state]) => ({
        coin,
        levels: state.levels.map((side) => side.length),
      })),
    );
  }
} finally {
  socket.close();
}
