import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const requireKernel = createRequire(
  new URL("../../../packages/shared-kernel/package.json", import.meta.url),
);
const { SubscriptionClient, WebSocketTransport } = await import(
  requireKernel.resolve("@nktkas/hyperliquid")
);

const socket = new WebSocketTransport({ isTestnet: true });
const client = new SubscriptionClient({ transport: socket });
const events = [];
socket.socket.addEventListener("message", ({ data }) =>
  events.push({ receivedAt: Date.now(), message: JSON.parse(data) }),
);
const full = await client.l2Book({ coin: "ETH" }, () => {});
const grouped = await client.l2Book({ coin: "ETH", nSigFigs: 3 }, () => {});
await new Promise((r) => setTimeout(r, 11000));
await grouped.unsubscribe();
await full.unsubscribe();
socket.close();
writeFileSync(new URL("./slow-routing-probe.json", import.meta.url), JSON.stringify(events));
console.log(
  JSON.stringify(
    events
      .filter((e) => e.message.channel === "l2Book")
      .map((e) => ({
        receivedAt: e.receivedAt,
        time: e.message.data.time,
        top: e.message.data.levels.map((s) => s[0]?.px),
        keys: Object.keys(e.message.data),
      })),
  ),
);
