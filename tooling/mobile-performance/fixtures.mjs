import { readFileSync } from "node:fs";

const directory = new URL("../../apps/web/e2e/mocks/recordings/", import.meta.url);
const load = (name) => JSON.parse(readFileSync(new URL(name, directory), "utf8"));
const perps = load("info-metaAndAssetCtxs.json");
const spot = load("info-spotMetaAndAssetCtxs.json");
const book = load("ws-l2Book-BTC.json").data;
const account = { ...load("info-clearinghouseState.json"), assetPositions: [] };
const frozenFill = load("ws-userFills.json").data.fills[0];
const ctx = load("ws-activeAssetCtx-BTC.json").data.ctx;
// Metadata 沿用冻结的 testnet 输入；时间线与价格为 synthetic，不宣称市场实录。
export const fixtureIdentity = {
  revision: 2,
  provenance: "synthetic timeline / frozen testnet metadata",
  markets: ["BTC", "@1035"],
  intervalMs: 100,
  ticks: 1200,
};
export function frame(subscription, tick = 0, snapshot = tick === 0) {
  const coin = subscription.coin ?? "BTC";
  const price = coin === "@1035" ? (tick % 2 ? "25.1" : "25") : tick % 2 ? "58631" : "58630";
  switch (subscription.type) {
    case "l2Book":
      return {
        channel: "l2Book",
        data: {
          ...book,
          coin,
          time: 1788900000000 + tick,
          levels: [
            [{ px: price, sz: "2", n: 1 }],
            [
              {
                px:
                  coin === "@1035"
                    ? tick === 1200
                      ? "25.3"
                      : "25.2"
                    : tick === 1200
                      ? "58650"
                      : "58649",
                sz: "3",
                n: 1,
              },
            ],
          ],
        },
      };
    case "bbo":
      return {
        channel: "bbo",
        data: {
          coin,
          time: 1788900000000 + tick,
          bbo: frame({ type: "l2Book", coin }, tick).data.levels.map((levels) => levels[0]),
        },
      };
    case "activeAssetCtx":
      return {
        channel: "activeAssetCtx",
        data: { coin, ctx: { ...ctx, midPx: price, markPx: price } },
      };
    case "allMids":
      return { channel: "allMids", data: { mids: { BTC: price, "@1035": "25" } } };
    case "trades":
      return {
        channel: "trades",
        data: [
          {
            coin,
            side: "B",
            px: price,
            sz: "1",
            hash: "0x" + "0".repeat(64),
            time: 1788900000000 + tick,
            tid: tick,
            users: ["0x" + "1".repeat(40), "0x" + "2".repeat(40)],
          },
        ],
      };
    case "activeSpotAssetCtx":
      return {
        channel: "activeSpotAssetCtx",
        data: {
          coin,
          ctx: {
            midPx: price,
            markPx: price,
            prevDayPx: "24",
            dayNtlVlm: "100",
            circulatingSupply: "1000",
          },
        },
      };
    case "webData2":
      return {
        channel: "webData2",
        data: {
          spotState: {
            balances: [{ coin: "USDC", token: 0, total: "10000", hold: "0", entryNtl: "0" }],
          },
        },
      };
    case "spotAssetCtxs":
      return { channel: "spotAssetCtxs", data: spot[1] };
    case "openOrders":
      return { channel: "openOrders", data: { user: subscription.user, orders: [] } };
    case "clearinghouseState":
      return {
        channel: "clearinghouseState",
        data: { user: subscription.user, clearinghouseState: account },
      };
    case "spotState":
      return {
        channel: "spotState",
        data: {
          user: subscription.user,
          spotState: {
            balances: [{ coin: "USDC", token: 0, total: "10000", hold: "0", entryNtl: "0" }],
          },
        },
      };
    case "userFills": {
      // 沿用现有追加流：只有稀疏事件到达才发增量，重订阅发送完整快照。
      if (!snapshot && tick !== 20 && tick !== 30) return null;
      const fill = {
        ...frozenFill,
        coin: "BTC",
        px: "58630",
        sz: "0.001",
        side: "B",
        time: 1788900000020,
        startPosition: "0",
        dir: "Open Long",
        closedPnl: "0",
        hash: "0x" + "0".repeat(64),
        oid: 571,
        tid: 571,
        fee: "0",
        feeToken: "USDC",
      };
      return {
        channel: "userFills",
        data: {
          user: subscription.user,
          isSnapshot: snapshot,
          fills:
            tick >= 20
              ? [
                  fill,
                  { ...fill, coin: "@1035", px: "25", sz: "1", dir: "Buy", oid: 572, tid: 572 },
                ]
              : [],
        },
      };
    }
    case "userFundings":
      return {
        channel: "userFundings",
        data: { user: subscription.user, isSnapshot: true, fundings: [] },
      };
    case "activeAssetData":
      return {
        channel: "activeAssetData",
        data: {
          user: subscription.user,
          coin,
          leverage: { type: "cross", value: 10 },
          maxTradeSzs: ["1", "1"],
          availableToTrade: ["10000", "10000"],
        },
      };
    case "allDexsAssetCtxs":
      // 全 dex ctx 单订阅（ADR-0152，SIGLA-894）。HL 约 15s 推一帧全量快照，回放只在订阅/重订阅时给快照：
      // 主 DEX `""` 一项，ctx 数组下标对齐 `allPerpMetas` 的 universe。参考价走 allMids / activeAssetCtx。
      // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
      return snapshot ? { channel: "allDexsAssetCtxs", data: { ctxs: [["", perps[1]]] } } : null;
    case "candle":
    case "twapStates":
      return null;
    default:
      throw new Error(`未支持订阅 ${subscription.type}`);
  }
}
export function info(request) {
  switch (request.type) {
    case "meta":
      return perps[0];
    case "metaAndAssetCtxs":
      return perps;
    case "allPerpMetas":
      return [{ ...perps[0], collateralToken: 0 }];
    case "perpDexs":
      return [null];
    case "spotMeta":
      return spot[0];
    case "spotMetaAndAssetCtxs":
      return spot;
    case "allMids":
      return { BTC: "58630", "@1035": "25" };
    case "l2Book":
      return frame({ type: "l2Book", coin: request.coin }).data;
    case "recentTrades":
      return frame({ type: "trades", coin: request.coin }).data;
    case "allBorrowLendReserveStates":
    case "perpConciseAnnotations":
    case "perpCategories":
    case "candleSnapshot":
      return [];
    case "clearinghouseState":
      return account;
    case "spotClearinghouseState":
      return { balances: [{ coin: "USDC", token: 0, total: "10000", hold: "0", entryNtl: "0" }] };
    // SIGLA-661：VaultTab 场景要过 useVaultDiscovery，它按登录态查每 vault 的持仓权益（userVaultEquities）。
    // 列表本身来自 stats-data（replayBootstrap 不拦、走真实网络），这里只需给一个空的登录态权益，
    // 否则 fixture 抛「未支持 info」→ 整个 discovery query 失败 → 列表渲染成 "No vaults found"。
    case "frontendOpenOrders":
    case "userVaultEquities":
    case "userFills":
    case "userFunding":
    case "userTwapHistory":
    case "userTwapSliceFills":
    case "extraAgents":
      return [];
    case "approvedBuilders":
      return ["0x1924b8561eef20e70ede628a296175d358be80e5"];
    case "webData2":
      return {
        spotState: {
          balances: [{ coin: "USDC", token: 0, total: "10000", hold: "0", entryNtl: "0" }],
        },
      };
    case "userAbstraction":
      return "disabled";
    case "userRole":
      return { role: "user" };
    case "maxBuilderFee":
      return 50;
    case "userFees":
      return {
        userCrossRate: "0.00045",
        userAddRate: "0.00015",
        userSpotCrossRate: "0.0007",
        userSpotAddRate: "0.0004",
      };
    case "outcomeMeta":
      return { outcomes: [], questions: [] };
    // 交易壳常驻的账户读（lending / staking / portfolio / outcome 模板）：回放账户在这些面上为空。
    case "outcomeTemplates":
    case "portfolio":
      return [];
    case "borrowLendUserState":
      return { tokenToState: [], healthFactor: null };
    case "delegatorSummary":
      return {
        delegated: "0.0",
        undelegated: "0.0",
        totalPendingWithdrawal: "0.0",
        nPendingWithdrawals: 0,
      };
    default:
      throw new Error(`未支持 info ${request.type}`);
  }
}
