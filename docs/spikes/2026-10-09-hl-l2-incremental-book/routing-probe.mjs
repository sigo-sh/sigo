import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const requireKernel = createRequire(
  new URL("../../../packages/shared-kernel/package.json", import.meta.url),
);
const { SubscriptionClient, WebSocketTransport } = await import(
  requireKernel.resolve("@nktkas/hyperliquid")
);

const socket = new WebSocketTransport({ isTestnet: true, timeout: 3000 });
const client = new SubscriptionClient({ transport: socket });
const events = [];
const log = (entry) => events.push({ receivedAt: Date.now(), ...entry });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
socket.socket.addEventListener("message", ({ data }) =>
  log({ kind: "wire", data: JSON.parse(data) }),
);
socket.socket.addEventListener("close", () => log({ kind: "close" }));
socket.socket.addEventListener("open", () => log({ kind: "open" }));
async function open(payload, phase) {
  log({ kind: "send", method: "subscribe", payload, phase });
  return client.config_.transport.subscribe("l2", payload, () => {});
}
async function close(sub, payload, phase) {
  log({ kind: "send", method: "unsubscribe", payload, phase });
  await sub.unsubscribe();
  log({ kind: "close-confirmed", phase });
}
try {
  const fine = { type: "l2", c: "ETH", s: 5 };
  const coarse = { type: "l2", c: "ETH", s: 3 };
  const first = await open(fine, "overlap-fine");
  await sleep(600);
  const second = await open(coarse, "overlap-coarse");
  await sleep(5000);
  await close(first, fine, "close-overlap-fine");
  await close(second, coarse, "close-overlap-coarse");
  const serialFine = await open(fine, "serial-fine");
  await sleep(1500);
  await close(serialFine, fine, "serial-fine");
  const serialCoarse = await open(coarse, "serial-coarse");
  await sleep(1500);
  log({ kind: "reconnect-requested" });
  socket.socket.reconnect();
  await sleep(4000);
  await close(serialCoarse, coarse, "after-reconnect");
  try {
    await open({ type: "l2", c: "ETH", s: 5, m: 3 }, "invalid-mantissa");
  } catch (error) {
    log({ kind: "subscribe-rejection", message: error.message });
  }
} finally {
  socket.close();
  writeFileSync(new URL("./routing-probe.json", import.meta.url), JSON.stringify(events));
  console.log(
    JSON.stringify({
      events: events.length,
      rejection: events.find((e) => e.kind === "subscribe-rejection"),
      snapshots: events
        .filter((e) => e.data?.channel === "l2" && e.data.data.s)
        .map((e) => ({
          receivedAt: e.receivedAt,
          top: e.data.data.s.levels.map((side) => side[0]?.px),
        })),
    }),
  );
}
