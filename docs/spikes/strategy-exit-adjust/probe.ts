import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import {
  CancelRequest,
  OrderRequest,
  UpdateLeverageRequest,
} from "@nktkas/hyperliquid/api/exchange";
import { canonicalize, signL1Action } from "@nktkas/hyperliquid/signing";
import BigNumber from "bignumber.js";
import { privateKeyToAccount } from "viem/accounts";

import {
  emptyLiveLedger,
  ensureLiveExitOrders,
  evaluate,
  LiveLedger,
  plan,
  protect,
  roundPriceAgainstUser,
  selfTest,
  withPosition,
  type LivePlannedAction,
  type MarketSpec,
} from "./strategy";

// SIG-199 testnet 实测：离场单管理规则调整后，交易所上的仓位级止盈止损（positionTpsl）随之改变。
// 策略侧全走产品代码：结构化定义 → 编译 → 信号运行时（`strategy.adjust_exits`）→ `LiveLedger.declare` → `ensureLiveExitOrders`
// 算出要发的写（撤旧单 + 新的 position_tpsl）。只有最后一步按 Bot 写管线的 wire 口径翻成 HL action（触发腿 s "0"、r true、
// 市价触发、保护价 = 触发价 × (1 − 10%) 按 tick 取整，grouping positionTpsl；HlPositionTpslPipeline / quotePositionTpsl）。
// 只连 testnet、只动一个币（缺省 SOL）、名义约 $12；结束时撤掉本实验的单、只减仓平掉该币，并核对其他仓位与挂单没动。

const API_URL = "https://api.hyperliquid-testnet.xyz";
const directory = new URL("./", import.meta.url);
const mode = process.argv[2] ?? "self-test";
assert(["self-test", "read", "run"].includes(mode), "模式只有 self-test / read / run");
// 测试账户由几个会话共用：2026-11-19 首跑时另有会话同时在 BTC 上挂触发单并平掉了本实验的仓位，所以缺省换到 SOL
const COIN = process.argv[3] ?? "SOL";
assert(["SOL", "AVAX", "BTC"].includes(COIN), "只允许 SOL / AVAX / BTC");

const transport = new HttpTransport({ isTestnet: true, apiUrl: API_URL, timeout: 15_000 });
const info = new InfoClient({ transport });
const output = new URL(
  `results/${new Date().toISOString().replaceAll(":", "-")}-${mode}.jsonl`,
  directory,
);
const ownedOids = new Set<number>();

function redact(value: unknown): string {
  return JSON.stringify(value)
    .replace(/(?:0x)?[\da-f]{64}/gi, "<redacted-64-hex>")
    .replace(/0x[\da-f]{40}/gi, "<address>");
}

function record(label: string, value: unknown): void {
  if (mode === "self-test") return;
  mkdirSync(new URL("results/", directory), { recursive: true });
  appendFileSync(output, redact({ time: new Date().toISOString(), label, value }) + "\n");
  process.stdout.write(label + "\n");
}

// ── HL 侧 ───────────────────────────────────────────────────────────────────────────

interface Market extends MarketSpec {
  readonly asset: number;
  readonly mark: string;
}

async function market(): Promise<Market> {
  const [meta, contexts] = await info.metaAndAssetCtxs();
  const asset = meta.universe.findIndex((entry) => entry.name === COIN);
  const metadata = meta.universe[asset];
  const context = contexts[asset];
  assert(metadata && context && !metadata.isDelisted, "找不到市场");
  return {
    coin: COIN,
    asset,
    szDecimals: metadata.szDecimals,
    maxLeverage: metadata.maxLeverage,
    mark: context.markPx,
  } as Market;
}

interface ExchangeReply {
  readonly status: string;
  readonly response:
    | string
    | {
        readonly type: string;
        readonly data?: {
          readonly statuses?: readonly (
            | string
            | {
                readonly error?: string;
                readonly resting?: { readonly oid: number };
                readonly filled?: {
                  readonly totalSz: string;
                  readonly avgPx: string;
                  readonly oid: number;
                };
              }
          )[];
        };
      };
}

function credentials() {
  const file =
    process.env["HL_ENV_FILE"] ?? fileURLToPath(new URL("../../../.env.local", directory));
  const key = parseEnv(readFileSync(file, "utf8"))["HL_TESTNET_TEST_PRIVATE_KEY"];
  assert(
    typeof key === "string" && /^0x[\da-f]{64}$/i.test(key),
    "缺少 HL_TESTNET_TEST_PRIVATE_KEY",
  );
  const wallet = privateKeyToAccount(key as `0x${string}`);
  return { wallet, user: wallet.address };
}
type Credentials = ReturnType<typeof credentials>;

async function exchange(
  auth: Credentials,
  label: string,
  action: Record<string, unknown>,
): Promise<ExchangeReply> {
  assert(transport.isTestnet && transport.apiUrl === API_URL, "禁止非 testnet 请求");
  const nonce = Date.now();
  const expiresAfter = nonce + 30_000;
  const signature = await signL1Action({
    wallet: auth.wallet,
    action,
    nonce,
    expiresAfter,
    isTestnet: true,
  });
  record(`${label}.request`, { action, nonce, expiresAfter });
  let reply: ExchangeReply;
  try {
    reply = await transport.request<ExchangeReply>("exchange", {
      action,
      nonce,
      signature,
      expiresAfter,
    });
  } catch (error) {
    record(`${label}.transportError`, { message: error instanceof Error ? error.message : "?" });
    // 回执丢失不代表没执行：等 action 过期再清理
    await delay(Math.max(0, expiresAfter - Date.now()) + 1_500);
    throw new Error("exchange 回执未知，已等过期后转入清理");
  }
  record(`${label}.response`, reply);
  if (typeof reply.response === "object") {
    for (const entry of reply.response.data?.statuses ?? []) {
      if (typeof entry !== "object") continue;
      const oid = entry.resting?.oid ?? entry.filled?.oid;
      if (oid !== undefined) ownedOids.add(oid);
    }
  }
  return reply;
}

function accepted(reply: ExchangeReply) {
  assert(reply.status === "ok" && typeof reply.response !== "string", "exchange 拒绝，见回执");
  const statuses = reply.response.data?.statuses ?? [];
  assert(
    statuses.every((entry) => (typeof entry === "string" ? true : entry.error === undefined)),
    "订单被拒，见回执",
  );
  return statuses;
}

async function snapshot(user: `0x${string}`, label: string) {
  const [state, spot, openOrders, frontendOpenOrders] = await Promise.all([
    info.clearinghouseState({ user }),
    info.spotClearinghouseState({ user }),
    info.openOrders({ user }),
    info.frontendOpenOrders({ user }),
  ]);
  record(label, { clearinghouseState: state, openOrders, frontendOpenOrders });
  return { state, spot, openOrders, frontendOpenOrders };
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;

const coinPosition = (value: Snapshot) =>
  value.state.assetPositions.find((entry) => entry.position.coin === COIN)?.position;

/** 交易所上该币的仓位级止盈止损：按触发方向分 tp / sl。 */
function positionTpsl(value: Snapshot) {
  const orders = value.frontendOpenOrders.filter(
    (order) => order.coin === COIN && order.isPositionTpsl,
  );
  for (const order of orders) ownedOids.add(order.oid);
  const role = (orderType: string): "tp" | "sl" =>
    orderType.startsWith("Take Profit") ? "tp" : "sl";
  return orders.map((order) => ({
    oid: order.oid,
    role: role(order.orderType),
    triggerPx: new BigNumber(order.triggerPx).toFixed(),
    orderType: order.orderType,
    sz: order.sz,
  }));
}

/** Bot 写管线的 wire 口径（`quotePositionTpsl`）：平多 = 卖，保护价 = 触发价 × 0.9 向下取 tick。 */
function toHlAction(action: LivePlannedAction["action"], current: Market): Record<string, unknown> {
  if (action.kind === "cancel") {
    return canonicalize(CancelRequest.entries.action, {
      type: "cancel",
      cancels: action.oids.map((oid) => ({ a: current.asset, o: oid })),
    });
  }
  assert(action.kind === "position_tpsl", `本实验不发 ${action.kind}`);
  const legs = (["tp", "sl"] as const).flatMap((tpsl) => {
    const triggerPx = tpsl === "tp" ? action.tpTriggerPx : action.slTriggerPx;
    if (triggerPx === null) return [];
    const p = roundPriceAgainstUser(
      new BigNumber(triggerPx).times("0.9"),
      current.szDecimals,
      "sell",
    ).toFixed();
    return [
      {
        a: current.asset,
        b: false,
        p,
        s: "0",
        r: true,
        t: { trigger: { isMarket: true, triggerPx, tpsl } },
      },
    ];
  });
  return canonicalize(OrderRequest.entries.action, {
    type: "order",
    orders: legs,
    grouping: "positionTpsl",
  });
}

async function submit(
  auth: Credentials,
  label: string,
  actions: readonly LivePlannedAction[],
  current: Market,
) {
  // 产品先挂新的、再撤旧的（撤单带 afterProtection）：撤之前记一次交易所上的挂单，看两对并存
  let between: Snapshot | null = null;
  for (const [index, planned] of actions.entries()) {
    accepted(
      await exchange(
        auth,
        `${label}.${index}.${planned.action.kind}`,
        toHlAction(planned.action, current),
      ),
    );
    if (actions[index + 1]?.afterProtection !== undefined) {
      await delay(1_500);
      between = await snapshot(auth.user, `${label}.${index}.beforeCancel`);
    }
  }
  await delay(1_500);
  return { after: await snapshot(auth.user, `${label}.after`), between };
}

async function cleanup(auth: Credentials, baseline: Snapshot) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await snapshot(auth.user, `cleanup.${attempt}.before`);
    const current = await market();
    const mine = [...before.openOrders, ...before.frontendOpenOrders].filter(
      (order) => order.coin === COIN && ownedOids.has(order.oid),
    );
    const oids = [...new Set(mine.map((order) => order.oid))];
    if (oids.length > 0) {
      try {
        accepted(
          await exchange(
            auth,
            `cleanup.${attempt}.cancel`,
            toHlAction({ kind: "cancel", coin: COIN, oids }, current),
          ),
        );
      } catch (error) {
        record("cleanup.cancelError", { message: error instanceof Error ? error.message : "?" });
      }
    }
    const position = coinPosition(before);
    if (position !== undefined && !new BigNumber(position.szi).isZero()) {
      const size = new BigNumber(position.szi).abs().toFixed();
      const px = roundPriceAgainstUser(
        new BigNumber(current.mark).times("0.97"),
        current.szDecimals,
        "sell",
      ).toFixed();
      accepted(
        await exchange(
          auth,
          `cleanup.${attempt}.close`,
          canonicalize(OrderRequest.entries.action, {
            type: "order",
            orders: [
              { a: current.asset, b: false, p: px, s: size, r: true, t: { limit: { tif: "Ioc" } } },
            ],
            grouping: "na",
          }),
        ),
      );
    }
    await delay(1_500);
    const after = await snapshot(auth.user, `cleanup.${attempt}.after`);
    const left =
      coinPosition(after) !== undefined ||
      after.openOrders.some((order) => order.coin === COIN) ||
      after.frontendOpenOrders.some((order) => order.coin === COIN);
    if (left) continue;
    const others = (value: Snapshot) =>
      value.state.assetPositions
        .filter((entry) => entry.position.coin !== COIN)
        .map(({ position }) => ({
          coin: position.coin,
          szi: position.szi,
          entryPx: position.entryPx,
        }));
    assert.deepEqual(others(after), others(baseline), "非实验仓位发生变化");
    assert.deepEqual(
      after.openOrders.filter((order) => order.coin !== COIN),
      baseline.openOrders.filter((order) => order.coin !== COIN),
      "非实验挂单发生变化",
    );
    record("cleanup.verified", {
      coin: COIN,
      position: 0,
      openOrders: 0,
      preserved: others(after),
    });
    return;
  }
  throw new Error("清理未完成，检查最后的 clearinghouseState / openOrders");
}

/** 共用账户上别的会话可能动同一个币：仓位没了就停，不把后面的断言算成产品问题。 */
async function requireHeld(auth: Credentials, label: string) {
  const held = coinPosition(await snapshot(auth.user, `${label}.held`));
  assert(held !== undefined && !new BigNumber(held.szi).isZero(), `${label} 之后仓位不在了`);
}

// ── 编排 ────────────────────────────────────────────────────────────────────────────

async function run() {
  const auth = credentials();
  const role = await info.userRole({ user: auth.user });
  record("account.role", role);
  assert(role.role === "user", "测试账户应是主账户（signer = master）");
  const abstraction = await info.userAbstraction({ user: auth.user });
  record("account.abstraction", abstraction);
  const baseline = await snapshot(auth.user, "baseline");
  assert(coinPosition(baseline) === undefined, `${COIN} 已有仓位，先人工确认`);
  assert(!baseline.frontendOpenOrders.some((order) => order.coin === COIN), `${COIN} 已有挂单`);
  const usdc = baseline.spot.balances.find((entry) => entry.coin === "USDC");
  const available =
    abstraction === "unifiedAccount" && usdc !== undefined
      ? new BigNumber(usdc.total).minus(usdc.hold)
      : new BigNumber(baseline.state.withdrawable);
  assert(available.gte(20), "需至少 20 testnet USDC");

  try {
    let current = await market();
    record("market", current);
    accepted(
      await exchange(
        auth,
        "leverage.isolated5x",
        canonicalize(UpdateLeverageRequest.entries.action, {
          type: "updateLeverage",
          asset: current.asset,
          isCross: false,
          leverage: 5,
        }),
      ),
    );

    // 第 1 根：空仓，开仓动作发出 entry + 离场声明（以这根收盘 = 当前 mark 为基准）
    let ledger = new LiveLedger(emptyLiveLedger("1000"));
    const opened = evaluate(Number(current.mark), ledger);
    record("bar1.intents", opened);
    for (const intent of opened) if (intent.kind === "exit") ledger.declare(intent);
    const size = new BigNumber(12)
      .div(current.mark)
      .decimalPlaces(current.szDecimals, BigNumber.ROUND_UP)
      .toFixed();
    const notional = new BigNumber(size).times(current.mark);
    assert(notional.gte(10) && notional.lte(30), "名义须在 $10–$30");
    const px = roundPriceAgainstUser(
      new BigNumber(current.mark).times("1.03"),
      current.szDecimals,
      "buy",
    ).toFixed();
    const fill = accepted(
      await exchange(
        auth,
        "bar1.open",
        canonicalize(OrderRequest.entries.action, {
          type: "order",
          orders: [
            { a: current.asset, b: true, p: px, s: size, r: false, t: { limit: { tif: "Ioc" } } },
          ],
          grouping: "na",
        }),
      ),
    )[0];
    assert(typeof fill === "object" && fill.filled !== undefined, "开仓没成交");
    const held = coinPosition(await snapshot(auth.user, "bar1.position"));
    assert(held !== undefined && held.entryPx !== null, "没读到仓位");
    ledger = new LiveLedger(
      withPosition(ledger.snapshot(), new BigNumber(held.szi).abs().toFixed(), held.entryPx),
    );

    const first = ensureLiveExitOrders(ledger.snapshot(), current, null);
    record("bar1.plan", first.actions);
    const placed = positionTpsl((await submit(auth, "bar1.protect", first.actions, current)).after);
    await requireHeld(auth, "bar1");
    record("bar1.exchangeTpsl", placed);
    const firstTpsl = first.actions.at(-1)!.action;
    assert(firstTpsl.kind === "position_tpsl");
    assert.deepEqual(
      placed.map(({ role, triggerPx }) => [role, triggerPx]).sort(),
      [
        ["sl", firstTpsl.slTriggerPx],
        ["tp", firstTpsl.tpTriggerPx],
      ].sort(),
    );
    ledger = new LiveLedger(protect(ledger.snapshot(), first.actions.at(-1)!, placed));

    // 第 2 根：离场单管理规则「止损收紧到均价下方 1%」成立
    current = await market();
    const tightenIntents = evaluate(Number(current.mark), ledger);
    record("bar2.intents", tightenIntents);
    const tightened = plan(ledger, tightenIntents, current);
    record("bar2.plan", tightened.actions);
    assert.deepEqual(
      tightened.actions.map(({ action }) => action.kind),
      ["position_tpsl", "cancel"],
    );
    const tightening = await submit(auth, "bar2.adjust", tightened.actions, current);
    // 撤旧的之前，新旧两对并存在交易所上
    assert.equal(positionTpsl(tightening.between!).length, 4, "撤旧单之前应有两对并存");
    const afterTighten = positionTpsl(tightening.after);
    await requireHeld(auth, "bar2");
    record("bar2.exchangeTpsl", afterTighten);
    const tightenTpsl = tightened.actions[0]!.action;
    assert(tightenTpsl.kind === "position_tpsl");
    assert.deepEqual(
      afterTighten.map(({ role, triggerPx }) => [role, triggerPx]).sort(),
      [
        ["sl", tightenTpsl.slTriggerPx],
        ["tp", tightenTpsl.tpTriggerPx],
      ].sort(),
    );
    assert(
      placed.every(({ oid }) => !afterTighten.some((order) => order.oid === oid)),
      "旧单还在",
    );
    ledger = new LiveLedger(protect(ledger.snapshot(), tightened.actions[0]!, afterTighten));

    // 第 3 根：止损规则不成立（参数覆盖），「止盈改到均价上方 2%」成立
    current = await market();
    const targetIntents = evaluate(Number(current.mark), ledger, { "Stop trigger": 1e9 });
    record("bar3.intents", targetIntents);
    const target = plan(ledger, targetIntents, current);
    record("bar3.plan", target.actions);
    const targeting = await submit(auth, "bar3.adjust", target.actions, current);
    assert.equal(positionTpsl(targeting.between!).length, 4, "撤旧单之前应有两对并存");
    const afterTarget = positionTpsl(targeting.after);
    await requireHeld(auth, "bar3");
    record("bar3.exchangeTpsl", afterTarget);
    const targetTpsl = target.actions[0]!.action;
    assert(targetTpsl.kind === "position_tpsl");
    assert.deepEqual(
      afterTarget.map(({ role, triggerPx }) => [role, triggerPx]).sort(),
      [
        ["sl", targetTpsl.slTriggerPx],
        ["tp", targetTpsl.tpTriggerPx],
      ].sort(),
    );
    ledger = new LiveLedger(protect(ledger.snapshot(), target.actions[0]!, afterTarget));

    // 第 4 根：止损规则再次成立但止损已在原位（只收紧）——不发单
    current = await market();
    const unchanged = plan(ledger, evaluate(Number(current.mark), ledger), current);
    record("bar4.plan", unchanged.actions);
    assert.equal(unchanged.actions.length, 0, "没变化不应发单");
    record("result", { verified: true, exits: ledger.snapshot().exits });
  } finally {
    await cleanup(auth, baseline);
  }
}

async function main() {
  if (mode === "self-test") return selfTest();
  record("market", await market());
  if (mode === "run") await run();
}

main()
  .catch((error: unknown) => {
    record("fatal", { message: error instanceof Error ? error.message : String(error) });
    if (mode === "self-test") throw error;
    process.exitCode = 1;
  })
  .finally(() => {
    if (mode !== "self-test") process.stdout.write(`evidence: ${fileURLToPath(output)}\n`);
  });
