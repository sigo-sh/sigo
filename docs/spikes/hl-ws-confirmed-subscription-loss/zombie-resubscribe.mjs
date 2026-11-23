/* eslint-disable no-console -- spike 探针，结果打到 stdout */
// 真 SDK + testnet：已确认的订阅在重连后重订失败（超时）时，帧是否静默停止。
// 用法（仓库根执行）: node docs/spikes/hl-ws-confirmed-subscription-loss/zombie-resubscribe.mjs <withOnError:0|1>
// eslint-disable-next-line import-x/no-extraneous-dependencies -- spike 探针，SDK 由仓库根 hoist 提供，不进依赖
import { SubscriptionClient, WebSocketTransport } from "@nktkas/hyperliquid";

const withOnError = process.argv[2] === "1";
const t0 = Date.now();
const ts = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
const transport = new WebSocketTransport({ url: "wss://api.hyperliquid-testnet.xyz/ws" });
const client = new SubscriptionClient({ transport });
const user = "0x0000000000000000000000000000000000000001";
let spot = 0,
  book = 0,
  armed = false;
const opts = withOnError
  ? { onError: (e) => console.log(ts(), "spotState onError →", e.message) }
  : undefined;
await client.spotState({ user }, () => spot++, opts);
await client.l2Book({ coin: "BTC" }, () => book++);
console.log(ts(), "confirmed spotState + l2Book(BTC)");
// 重连后吞掉一次 spotState 重订报文：服务器永不 ack ⇒ SDK 默认 10s 超时（等价于 ack 丢失 / 慢于 10s）。
const rawSend = transport.socket.send.bind(transport.socket);
transport.socket.send = (data) => {
  if (
    armed &&
    typeof data === "string" &&
    data.includes('"subscribe"') &&
    data.includes('"spotState"')
  ) {
    armed = false;
    console.log(ts(), "dropped spotState resubscribe frame");
    return;
  }
  rawSend(data);
};
const tick = setInterval(
  () => console.log(ts(), `spotState=${spot} l2Book=${book} socket=${transport.socket.readyState}`),
  5000,
);
setTimeout(() => {
  console.log(ts(), ">>> reconnect");
  armed = true;
  transport.socket.reconnect();
}, 11000);
setTimeout(() => {
  clearInterval(tick);
  console.log(ts(), `final spotState=${spot} l2Book=${book}`);
  transport.close();
  process.exit(0);
}, 50000);
/* eslint-enable no-console -- 探针结束 */
