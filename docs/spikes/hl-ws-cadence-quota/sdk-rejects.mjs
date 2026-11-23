/* eslint-disable no-console -- spike 探针，结果打到 stdout */
/**
 * Spike（SIG-61）：真 SDK（@nktkas/hyperliquid，仓库钉的版本）下，各类订阅失败 reject 出来的
 * `WebSocketRequestError.message`，对照 `packages/shared-kernel/src/hl-acl/subscriptionFailure.ts` 的判据
 * 归到 `HyperliquidTransport.failChannel` 的 retry=true / retry=false 哪一支。
 *
 * 用法（仓库根执行）：node docs/spikes/hl-ws-cadence-quota/sdk-rejects.mjs
 */
// eslint-disable-next-line import-x/no-extraneous-dependencies -- spike 探针，SDK 由仓库根 hoist 提供，不进依赖
import { SubscriptionClient, WebSocketRequestError, WebSocketTransport } from "@nktkas/hyperliquid";

const WS_URL = "wss://api.hyperliquid-testnet.xyz/ws";
const t0 = Date.now();
const ts = () => `+${((Date.now() - t0) / 1000).toFixed(2)}s`;
/** 订阅回调 / catch 占位：探针只关心 reject。 */
const noop = () => undefined;
const fakeUser = (n) => `0x${n.toString(16).padStart(40, "0")}`;

/** 复刻 subscriptionFailure.ts 的判据（只读对照，不 import 运行时代码以免 TS 构建依赖）。 */
const branch = (e) =>
  e instanceof WebSocketRequestError && e.message.startsWith("WebSocket connection closed")
    ? "retry=true（isTransientSubscriptionFailure）"
    : "retry=false";

async function attempt(label, run) {
  const transport = new WebSocketTransport({ url: WS_URL });
  const client = new SubscriptionClient({ transport });
  const started = Date.now();
  try {
    await run(client);
    console.log(ts(), `${label} → 成功（无失败）`);
  } catch (e) {
    console.log(
      ts(),
      `${label} → ${e?.constructor?.name}: ${JSON.stringify(e?.message)} (${Date.now() - started}ms) ⇒ ${branch(e)}`,
    );
  } finally {
    await Promise.resolve(transport.close()).catch(noop);
  }
}

console.log(ts(), `=== SDK 订阅失败样本 @ ${WS_URL} 起 ${new Date(t0).toISOString()} ===`);

await attempt("l2Book 不存在的 coin", (c) => c.l2Book({ coin: "NOPE_COIN" }, noop));
await attempt("clearinghouseState 非法地址", (c) => c.clearinghouseState({ user: "0x123" }, noop));
await attempt("第 16 个 unique user（SDK 客户端闸 15）", async (c) => {
  for (let i = 1; i <= 16; i++) await c.clearinghouseState({ user: fakeUser(i) }, noop);
});
await attempt("第 11 个 unique user（服务端，逐个 await）", async (c) => {
  for (let i = 1; i <= 11; i++) {
    const s = Date.now();
    await c.clearinghouseState({ user: fakeUser(0x100 + i) }, noop);
    console.log(ts(), `  user#${i} ack ${Date.now() - s}ms`);
  }
});

/**
 * 共享连接上的连坐：健康订阅 l2Book(BTC) 已确认后，同一连接再订一个不存在的 coin。服务端断整条连接
 * （见 quota.mjs rejects），SDK 重连并重订全部已确认订阅——看 30s 内重连几次、健康订阅是否还在推。
 */
{
  const transport = new WebSocketTransport({ url: WS_URL });
  const client = new SubscriptionClient({ transport });
  let book = 0;
  let opens = 0;
  await transport.ready();
  transport.socket.addEventListener("open", () => opens++);
  await client.l2Book({ coin: "BTC" }, () => book++, {
    onError: (e) => console.log(ts(), "l2Book(BTC) onError →", JSON.stringify(e.message)),
  });
  console.log(ts(), "连坐：l2Book(BTC) 已确认，开始订 NOPE_COIN");
  const bad = await client.l2Book({ coin: "NOPE_COIN" }, noop).then(
    () => "成功",
    (e) => JSON.stringify(e.message),
  );
  console.log(ts(), `连坐：NOPE_COIN → ${bad}`);
  const bookAt = book;
  await new Promise((r) => setTimeout(r, 30_000));
  console.log(
    ts(),
    `连坐：之后 30s 重连 open 次数=${opens}，l2Book(BTC) 新帧=${book - bookAt}（坏订阅被 SDK 拒收后不在重订集合里）`,
  );
  await Promise.resolve(transport.close()).catch(noop);
}

process.exit(0);
/* eslint-enable no-console -- 探针结束 */
