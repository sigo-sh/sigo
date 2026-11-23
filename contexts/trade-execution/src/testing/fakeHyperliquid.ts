import { recoverTypedDataAddress } from "viem";

import { recoverL1ActionSigner } from "@sigla/shared-kernel/testing";

import {
  APPROVE_AGENT_TYPES,
  hlUserSignedDomain,
} from "../venues/hl/infrastructure/hlAgentApproval";
import { RECORDED_HL_ACTIVITY_INFO } from "./fakeHyperliquidActivity";
import { FAKE_HL_NOW, FAKE_HL_USER, fill } from "./fakeHyperliquidBase";

// HL mainnet `/info` 的预录替身（SIGLA-1657）：contexts/bot 的研究 tool 集成测与 apps/bot 的 workerd 测共用。
//
// 字段形状取自 mainnet `/info` 实录（2026-10-24，同 `tooling/server-gate-probe` 的录制），数值**钉在 App 现有
// 单测夹具上**，于是 tool 输出与 App 同一份公式逐字可比（对账用例见 `ResearchService.integration.test.ts`）：
// - BTC funding `-0.000443`/h → 年化 `-3.88068`（`FundingComparisonCalculator.test` 五档换算夹具）；
// - BTC mark `81726` / liq `73553.4` → 强平距离 `0.1`（`LiquidationCalculator.test` 同一组数）；
// - ETH 0.1 long @ 50000、10x、mark 55000 → 未实现 `500`、初始保证金 `500`（`PnLCalculator.test` long-profit）；
// - 主 DEX 风险切片 = `AccountModeSummary.test` 的 `PERPS_RISK[0]`（cross mm 4.5 / cross 净值 90）→ manual 保证金率 `0.05`。

export { FAKE_HL_NOW, FAKE_HL_USER } from "./fakeHyperliquidBase";
export const FAKE_HL_INFO_URL = "https://api.hyperliquid.xyz/info";
/** testnet `/info`：同一套预录响应（bot 读网络跟部署 Worker，本地 / staging = testnet，SIGLA-1821）。 */
export const FAKE_HL_TESTNET_INFO_URL = "https://api.hyperliquid-testnet.xyz/info";
export const FAKE_HL_EXCHANGE_URL = "https://api.hyperliquid.xyz/exchange";
export const FAKE_HL_TESTNET_EXCHANGE_URL = "https://api.hyperliquid-testnet.xyz/exchange";

const HOUR = 3_600_000;

const META_AND_ASSET_CTXS = [
  {
    universe: [
      { szDecimals: 5, name: "BTC", maxLeverage: 40, marginTableId: 56 },
      { szDecimals: 4, name: "ETH", maxLeverage: 25, marginTableId: 55 },
      { szDecimals: 0, name: "kPEPE", maxLeverage: 10, marginTableId: 10 },
      { szDecimals: 2, name: "OLD", maxLeverage: 3, marginTableId: 3, isDelisted: true },
    ],
    marginTables: [],
    collateralToken: 0,
  },
  [
    {
      funding: "-0.000443",
      openInterest: "45263.53468",
      prevDayPx: "81261.0",
      dayNtlVlm: "2133430216.1020102501",
      premium: "0.0000734152",
      oraclePx: "81727.0",
      markPx: "81726.0",
      midPx: "81733.5",
      impactPxs: ["81733.0", "81734.2"],
      dayBaseVlm: "26158.31996",
    },
    {
      funding: "0.0000125",
      openInterest: "1083916.6404000004",
      prevDayPx: "50000.0",
      dayNtlVlm: "584641995.2878793478",
      premium: "-0.0002367139",
      oraclePx: "55001.0",
      markPx: "55000.0",
      midPx: "55000.5",
      impactPxs: ["55000.0", "55001.0"],
      dayBaseVlm: "244117.5324000001",
    },
    {
      funding: "0.0000375",
      openInterest: "9000000",
      prevDayPx: "0.0100",
      dayNtlVlm: "1500000.0",
      premium: null,
      oraclePx: "0.0095",
      markPx: "0.0095",
      midPx: null,
      impactPxs: null,
      dayBaseVlm: "150000000",
    },
    {
      funding: "0.0",
      openInterest: "0.0",
      prevDayPx: "1.0",
      dayNtlVlm: "0.0",
      premium: null,
      oraclePx: "1.0",
      markPx: "1.0",
      midPx: null,
      impactPxs: null,
      dayBaseVlm: "0.0",
    },
  ],
];

const CLEARINGHOUSE_STATE = {
  marginSummary: {
    accountValue: "100.25",
    totalNtlPos: "80.5",
    totalRawUsd: "19.75",
    totalMarginUsed: "18.5",
  },
  crossMarginSummary: {
    accountValue: "90",
    totalNtlPos: "70",
    totalRawUsd: "20",
    totalMarginUsed: "8",
  },
  crossMaintenanceMarginUsed: "4.5",
  withdrawable: "200",
  assetPositions: [
    {
      type: "oneWay",
      position: {
        coin: "BTC",
        szi: "0.00085",
        leverage: { type: "cross", value: 10 },
        entryPx: "80255.0",
        positionValue: "69.4671",
        unrealizedPnl: "1.25",
        returnOnEquity: "0.156",
        liquidationPx: "73553.4",
        marginUsed: "8",
        maxLeverage: 40,
        cumFunding: { allTime: "0.01", sinceOpen: "0.01", sinceChange: "0.01" },
      },
    },
    {
      type: "oneWay",
      position: {
        coin: "ETH",
        szi: "0.1",
        leverage: { type: "cross", value: 10 },
        entryPx: "50000.0",
        positionValue: "5500.0",
        unrealizedPnl: "-0.25",
        returnOnEquity: "-0.023",
        liquidationPx: null,
        marginUsed: "10.5",
        maxLeverage: 25,
        cumFunding: { allTime: "-0.4", sinceOpen: "-0.4", sinceChange: "0.0" },
      },
    },
  ],
  time: FAKE_HL_NOW,
};

const SPOT_CLEARINGHOUSE_STATE = {
  balances: [
    { coin: "USDC", token: 0, hold: "0.0", total: "25", entryNtl: "0.0" },
    { coin: "HYPE", token: 150, hold: "0.5", total: "2.0", entryNtl: "70.0" },
  ],
};

const SPOT_META_AND_ASSET_CTXS = [
  {
    tokens: [
      {
        name: "USDC",
        szDecimals: 8,
        weiDecimals: 8,
        index: 0,
        tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
        isCanonical: true,
        evmContract: null,
        fullName: null,
      },
      {
        name: "HYPE",
        szDecimals: 2,
        weiDecimals: 8,
        index: 150,
        tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
        isCanonical: false,
        evmContract: null,
        fullName: "Hyperliquid",
      },
    ],
    universe: [{ name: "@107", tokens: [150, 0], index: 107, isCanonical: false }],
  },
  // mainnet 的 ctxs 与 universe 不按下标对齐（多出 outcome 等条目）：首条故意放一个无关市场，按下标取价必错。
  [
    {
      coin: "@105",
      markPx: "0.082745",
      prevDayPx: "0.08",
      dayNtlVlm: "100.0",
      midPx: "0.0827",
      circulatingSupply: "1000000.0",
      totalSupply: "1000000.0",
      dayBaseVlm: "1000.0",
    },
    {
      coin: "@107",
      markPx: "40.5",
      prevDayPx: "39.0",
      dayNtlVlm: "1000000.0",
      midPx: "40.505",
      circulatingSupply: "333000000.0",
      totalSupply: "999000000.0",
      dayBaseVlm: "25000.0",
    },
  ],
];

const PORTFOLIO = [
  [
    "day",
    {
      accountValueHistory: [
        [FAKE_HL_NOW - 24 * HOUR, "100.0"],
        [FAKE_HL_NOW - 12 * HOUR, "96.0"],
        [FAKE_HL_NOW, "100.25"],
      ],
      pnlHistory: [
        [FAKE_HL_NOW - 24 * HOUR, "0.0"],
        [FAKE_HL_NOW - 12 * HOUR, "-4.0"],
        [FAKE_HL_NOW, "1.0"],
      ],
      vlm: "150.5",
    },
  ],
  [
    "week",
    {
      accountValueHistory: [
        [FAKE_HL_NOW - 168 * HOUR, "80.0"],
        [FAKE_HL_NOW, "100.25"],
      ],
      pnlHistory: [
        [FAKE_HL_NOW - 168 * HOUR, "0.0"],
        [FAKE_HL_NOW, "5.25"],
      ],
      vlm: "900.0",
    },
  ],
  [
    "month",
    {
      accountValueHistory: [[FAKE_HL_NOW, "100.25"]],
      pnlHistory: [[FAKE_HL_NOW, "5.25"]],
      vlm: "900.0",
    },
  ],
  // 从零起步的账户：起点账户价值 0 ⇒ 盈亏百分比不可算（PortfolioHistory.test 同口径）。
  [
    "allTime",
    {
      accountValueHistory: [
        [FAKE_HL_NOW - 720 * HOUR, "0.0"],
        [FAKE_HL_NOW, "100.25"],
      ],
      pnlHistory: [
        [FAKE_HL_NOW - 720 * HOUR, "0.0"],
        [FAKE_HL_NOW, "5.25"],
      ],
      vlm: "1200.0",
    },
  ],
];

const FUNDING_HISTORY_BTC = [
  { coin: "BTC", fundingRate: "0.00002", premium: "0.0001", time: FAKE_HL_NOW - 30 * HOUR },
  { coin: "BTC", fundingRate: "0.0000125", premium: "0.0001", time: FAKE_HL_NOW - 2 * HOUR },
  { coin: "BTC", fundingRate: "-0.000005", premium: "-0.0001", time: FAKE_HL_NOW - HOUR },
];

const L2_BOOK_BTC = {
  coin: "BTC",
  time: FAKE_HL_NOW,
  levels: [[{ px: "81733.0", sz: "1.2", n: 3 }], [{ px: "81734.0", sz: "0.5", n: 2 }]],
};

const CANDLES_BTC = [
  {
    t: FAKE_HL_NOW - 3 * HOUR,
    T: FAKE_HL_NOW - 2 * HOUR - 1,
    s: "BTC",
    i: "1h",
    o: "80000.0",
    c: "80500.0",
    h: "80800.0",
    l: "79900.0",
    v: "120.5",
    n: 3400,
  },
  {
    t: FAKE_HL_NOW - 2 * HOUR,
    T: FAKE_HL_NOW - HOUR - 1,
    s: "BTC",
    i: "1h",
    o: "80500.0",
    c: "81900.0",
    h: "82100.0",
    l: "80400.0",
    v: "210.25",
    n: 5100,
  },
  {
    t: FAKE_HL_NOW - HOUR,
    T: FAKE_HL_NOW - 1,
    s: "BTC",
    i: "1h",
    o: "81900.0",
    c: "81726.0",
    h: "82000.0",
    l: "81500.0",
    v: "98.0",
    n: 2800,
  },
];

const FRONTEND_OPEN_ORDERS = [
  {
    coin: "BTC",
    side: "A",
    limitPx: "90000.0",
    sz: "0.00085",
    oid: 4211,
    timestamp: FAKE_HL_NOW - 5 * HOUR,
    origSz: "0.00085",
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0.0",
    children: [
      {
        orderType: "Stop Market",
        triggerCondition: "Price below 76000",
        triggerPx: "76000.0",
        limitPx: "68400.0",
        sz: "0.00085",
      },
    ],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: "Limit",
    tif: "Gtc",
    cloid: null,
  },
  {
    coin: "ETH",
    side: "A",
    limitPx: "47500.0",
    sz: "0.1",
    oid: 4212,
    timestamp: FAKE_HL_NOW - 4 * HOUR,
    origSz: "0.1",
    triggerCondition: "Price below 48000",
    isTrigger: true,
    triggerPx: "48000.0",
    children: [],
    isPositionTpsl: true,
    reduceOnly: true,
    orderType: "Stop Market",
    tif: null,
    cloid: null,
  },
  {
    coin: "@107",
    side: "B",
    limitPx: "38.0",
    sz: "2.0",
    oid: 4214,
    timestamp: FAKE_HL_NOW - 2 * HOUR,
    origSz: "2.0",
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0.0",
    children: [],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: "Limit",
    tif: "Alo",
    cloid: "0xbe270000000000000000000000001823",
  },
  {
    coin: "xyz:NVDA",
    side: "B",
    limitPx: "150.0",
    sz: "1.0",
    oid: 4213,
    timestamp: FAKE_HL_NOW - 3 * HOUR,
    origSz: "1.0",
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0.0",
    children: [],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: "Limit",
    tif: "Gtc",
    cloid: null,
  },
];

const USER_FILLS_BY_TIME = [
  fill("BTC", "B", "80000.5", "0.01", "0.28", "0.0", 9001, FAKE_HL_NOW - 50 * HOUR),
  fill("BTC", "A", "81000.0", "0.01", "0.29", "9.995", 9002, FAKE_HL_NOW - 20 * HOUR),
  fill("ETH", "A", "2400.1", "0.5", "-0.01", "-3.2", 9003, FAKE_HL_NOW - 10 * HOUR),
  fill("@107", "B", "40.0", "1.0", "0.01", "0.0", 9004, FAKE_HL_NOW - 9 * HOUR),
  fill("xyz:NVDA", "B", "150.0", "1.0", "0.05", "0.0", 9005, FAKE_HL_NOW - 8 * HOUR),
];

function funding(coin: string, usdc: string, time: number) {
  return {
    time,
    hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
    delta: { type: "funding", coin, usdc, szi: "0.01", fundingRate: "0.0000125", nSamples: null },
  };
}

const USER_FUNDING = [
  funding("BTC", "-0.12", FAKE_HL_NOW - 30 * HOUR),
  funding("BTC", "0.02", FAKE_HL_NOW - 2 * HOUR),
  funding("SOL", "0.5", FAKE_HL_NOW - HOUR),
  funding("xyz:NVDA", "-9.0", FAKE_HL_NOW - HOUR),
];

/**
 * 所有者在 BTC 上的 `activeAssetData`（形状同 info endpoint / perpetuals「Retrieve User's Active Asset Data」示例）：与
 * clearinghouseState 一致的 cross 10x；买卖两侧额度不等（减仓侧含现有仓释放的保证金，`TradeCapacity` 头注）。
 */
const ACTIVE_ASSET_DATA_BTC = {
  user: FAKE_HL_USER,
  coin: "BTC",
  leverage: { type: "cross", value: 10 },
  maxTradeSzs: ["0.01226", "0.01311"],
  availableToTrade: ["100.25", "107.1"],
  markPx: "81726.0",
};

/** 按 `/info` 的 `type` 回的预录响应。HL weight 计价所需的条目数（fills / funding / candles）也来自这里。 */
export const RECORDED_HL_INFO: Readonly<Record<string, unknown>> = {
  metaAndAssetCtxs: META_AND_ASSET_CTXS,
  clearinghouseState: CLEARINGHOUSE_STATE,
  spotClearinghouseState: SPOT_CLEARINGHOUSE_STATE,
  spotMetaAndAssetCtxs: SPOT_META_AND_ASSET_CTXS,
  userAbstraction: "default",
  portfolio: PORTFOLIO,
  fundingHistory: FUNDING_HISTORY_BTC,
  l2Book: L2_BOOK_BTC,
  activeAssetData: ACTIVE_ASSET_DATA_BTC,
  candleSnapshot: CANDLES_BTC,
  frontendOpenOrders: FRONTEND_OPEN_ORDERS,
  userFills: USER_FILLS_BY_TIME,
  userFillsByTime: USER_FILLS_BY_TIME,
  userFunding: USER_FUNDING,
  ...RECORDED_HL_ACTIVITY_INFO,
};

/**
 * `POST https://api.hyperliquid.xyz/info`（及 testnet 同路径）的替身：按请求体 `type` 回预录响应；没录的 type 回 500
 *（漏录的读不会悄悄打到真上游）。`record` 另收打到的网络，测试据此断言读网络。别的主机回 null，交给调用方继续分发。
 */
export async function handleFakeHyperliquidRequest(
  request: Request,
  record?: (type: string, network: "mainnet" | "testnet") => void,
): Promise<Response | null> {
  const exchangeNetwork =
    request.url === FAKE_HL_EXCHANGE_URL
      ? "mainnet"
      : request.url === FAKE_HL_TESTNET_EXCHANGE_URL
        ? "testnet"
        : null;
  if (exchangeNetwork !== null) return fakeExchange(exchangeNetwork, await request.json());
  const network =
    request.url === FAKE_HL_INFO_URL
      ? "mainnet"
      : request.url === FAKE_HL_TESTNET_INFO_URL
        ? "testnet"
        : null;
  if (network === null) return null;
  const body = (await request.json()) as { readonly type?: string; readonly user?: string };
  const type = body.type ?? "?";
  record?.(type, network);
  if (type === "userRole") return json(fakeUserRole(network, body.user ?? ""));
  if (type === "extraAgents") return json(fakeExtraAgents(network, body.user ?? ""));
  if (type === "orderStatus") {
    const id = `${network}:${String((body as { oid?: unknown }).oid)}`;
    const placed = fakeOrders.get(id) ?? fakeCancelled.get(id);
    if (placed !== undefined) return json(placed);
  }
  const recorded = RECORDED_HL_INFO[type];
  if (recorded === undefined) return new Response(`unrecorded info type ${type}`, { status: 500 });
  return json(recorded);
}

/** 本 isolate 的 agent 名册（`userRole`）：`<网络>:<agent 地址>` → master。被同名顶替即注销（替身不模拟注销时延）。 */
const fakeAgents = new Map<string, string>();
/** 批过的地址：永不能再批（「Extra agent already used」，S4）。 */
const fakeUsedAgents = new Set<string>();
/** 本 isolate 每个 master 名下的 named agent：`<网络>:<master>` → 基名 → { 地址, validUntil }（同基名顶替，S4）。 */
const fakeNamedAgents = new Map<
  string,
  Map<string, { readonly address: string; readonly validUntil: number | null }>
>();

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function fakeUserRole(network: "mainnet" | "testnet", user: string) {
  const master = fakeAgents.get(`${network}:${user.toLowerCase()}`);
  return master === undefined ? { role: "missing" } : { role: "agent", data: { user: master } };
}

function fakeExtraAgents(network: "mainnet" | "testnet", master: string) {
  return [...(fakeNamedAgents.get(`${network}:${master.toLowerCase()}`) ?? [])].map(
    ([name, agent]) => ({ address: agent.address, name, validUntil: agent.validUntil }),
  );
}

/**
 * `/exchange` 替身（SIGLA-1827）：只认 user-signed `approveAgent`。真 ecrecover 出 master，记进本 isolate 的 agent 名册（按网络）；
 * 对已批过的地址再批回 HL 原文 `Extra agent already used.`（ADR-0188 S4）。L1 `order` / `cancel` 见 {@link fakeOrder} /
 * {@link fakeCancel}，别的 action 一律 err。
 * `userRole` 按名册回 `agent` / `missing`（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint）；
 * `extraAgents` 回 master 名下按基名顶替后的 named agent（SIGLA-1829：撤销 / 续签顶替同名 `sigla-bot`）。
 */
/** 本 isolate 经 `order` 收下的单：`<网络>:<cloid>` → `orderStatus` 响应（SIGLA-1832 回读）。 */
const fakeOrders = new Map<string, unknown>();
let fakeOid = 90_000;

/**
 * L1 `order` 替身（SIGLA-1832）：真 ecrecover 出签名者，须是本 isolate 名册里的 agent（否则回 HL 原文
 * `User or API Wallet 0x… does not exist.`）且带 builder；主单 IOC 即按限价全成、Gtc / Alo 挂单，TP / SL 腿回 `waitingForTrigger`。
 * 收下的主单按 cloid 记成 `orderStatus` 响应。
 */
async function fakeOrder(
  network: "mainnet" | "testnet",
  body: {
    action: {
      type: "order";
      orders: {
        a: number;
        b: boolean;
        p: string;
        s: string;
        r: boolean;
        t: Record<string, { tif?: string }>;
        c?: string;
      }[];
      grouping: string;
      builder?: unknown;
    };
    nonce: number;
    signature: { r: `0x${string}`; s: `0x${string}`; v: number };
    expiresAfter?: number;
  },
): Promise<Response> {
  const signer = (
    await recoverL1ActionSigner({
      action: body.action,
      nonce: body.nonce,
      signature: body.signature,
      isTestnet: network === "testnet",
      ...(body.expiresAfter === undefined ? {} : { expiresAfter: body.expiresAfter }),
    })
  ).toLowerCase();
  if (!fakeAgents.has(`${network}:${signer}`))
    return json({ status: "err", response: `User or API Wallet ${signer} does not exist.` });
  if (body.action.builder === undefined)
    return json({ status: "err", response: "fake exchange: order without builder" });
  const [main, ...triggers] = body.action.orders;
  if (main === undefined) return json({ status: "err", response: "fake exchange: no orders" });
  const oid = (fakeOid += 1);
  const tif = main.t["limit"]?.tif;
  const filled = tif === "Ioc";
  if (main.c !== undefined)
    fakeOrders.set(`${network}:${main.c}`, {
      status: "order",
      order: {
        order: {
          coin: "BTC",
          side: main.b ? "B" : "A",
          limitPx: main.p,
          sz: filled ? "0.0" : main.s,
          oid,
          timestamp: FAKE_HL_NOW,
          triggerCondition: "N/A",
          isTrigger: false,
          triggerPx: "0.0",
          children: [],
          isPositionTpsl: false,
          reduceOnly: main.r,
          orderType: "Limit",
          origSz: main.s,
          tif: tif ?? "Gtc",
          cloid: main.c,
        },
        status: filled ? "filled" : "open",
        statusTimestamp: FAKE_HL_NOW,
      },
    });
  return json({
    status: "ok",
    response: {
      type: "order",
      data: {
        statuses: [
          filled ? { filled: { totalSz: main.s, avgPx: main.p, oid } } : { resting: { oid } },
          ...triggers.map(() => "waitingForTrigger"),
        ],
      },
    },
  });
}

/** 本 isolate 经 `cancel` 撤掉的预录挂单：`<网络>:<oid>` → `orderStatus` 响应（SIGLA-1836 回读）。 */
const fakeCancelled = new Map<string, unknown>();

/**
 * L1 `cancel` 替身（SIGLA-1836）：真 ecrecover 出签名者须是名册里的 agent；预录挂单（`frontendOpenOrders`）按 oid 撤掉并记成
 * `orderStatus` 的 canceled，查无 / 已撤回 HL 原句。判官：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-order-s
 */
async function fakeCancel(
  network: "mainnet" | "testnet",
  body: {
    action: { type: "cancel"; cancels: { a: number; o: number }[] };
    nonce: number;
    signature: { r: `0x${string}`; s: `0x${string}`; v: number };
    expiresAfter?: number;
  },
): Promise<Response> {
  const signer = (
    await recoverL1ActionSigner({
      action: body.action,
      nonce: body.nonce,
      signature: body.signature,
      isTestnet: network === "testnet",
      ...(body.expiresAfter === undefined ? {} : { expiresAfter: body.expiresAfter }),
    })
  ).toLowerCase();
  if (!fakeAgents.has(`${network}:${signer}`))
    return json({ status: "err", response: `User or API Wallet ${signer} does not exist.` });
  const statuses = body.action.cancels.map(({ o }) => {
    const key = `${network}:${String(o)}`;
    const open = FRONTEND_OPEN_ORDERS.find((order) => order.oid === o);
    if (open === undefined || fakeCancelled.has(key))
      return { error: "Order was never placed, already canceled, or filled." };
    fakeCancelled.set(key, {
      status: "order",
      order: { order: open, status: "canceled", statusTimestamp: Date.now() },
    });
    return "success";
  });
  return json({ status: "ok", response: { type: "cancel", data: { statuses } } });
}

/**
 * 测试替身的名额满标记：签名 nonce 模 10000 等于它时，`/exchange` 回官方名额满原文且不登记 agent。
 * workerd 集成测与这份替身不在同一个 isolate，不能共享内存开关，只能把触发条件编进请求本身（SIGLA-1861）。
 */
export const FAKE_EXCHANGE_AGENT_LIMIT_MARK = 1861;
const FAKE_AGENT_LIMIT_MESSAGE =
  "Too many extra agents for cumulative volume traded. Current limit is 3. Agent 0xabcDEF0123456789";

async function fakeExchange(network: "mainnet" | "testnet", body: unknown): Promise<Response> {
  const type = (body as { action?: { type?: string } }).action?.type;
  if (type === "order") return fakeOrder(network, body as Parameters<typeof fakeOrder>[1]);
  if (type === "cancel") return fakeCancel(network, body as Parameters<typeof fakeCancel>[1]);
  const { action, signature } = body as {
    action: {
      type: string;
      signatureChainId: string;
      hyperliquidChain: string;
      agentAddress: string;
      agentName: string;
      nonce: number;
    };
    signature: { r: `0x${string}`; s: `0x${string}`; v: number };
  };
  if (action?.type !== "approveAgent")
    return json({ status: "err", response: `fake exchange: unsupported ${String(action?.type)}` });
  if (action.nonce % 10_000 === FAKE_EXCHANGE_AGENT_LIMIT_MARK)
    return json({ status: "err", response: FAKE_AGENT_LIMIT_MESSAGE });
  const key = `${network}:${action.agentAddress.toLowerCase()}`;
  if (fakeUsedAgents.has(key))
    return json({ status: "err", response: "Extra agent already used." });
  const master = await recoverTypedDataAddress({
    domain: hlUserSignedDomain(action.signatureChainId),
    types: APPROVE_AGENT_TYPES,
    primaryType: "HyperliquidTransaction:ApproveAgent",
    message: {
      hyperliquidChain: action.hyperliquidChain,
      agentAddress: action.agentAddress as `0x${string}`,
      agentName: action.agentName,
      nonce: BigInt(action.nonce),
    },
    signature: { r: signature.r, s: signature.s, v: BigInt(signature.v) },
  });
  fakeUsedAgents.add(key);
  fakeAgents.set(key, master.toLowerCase());
  const [name = action.agentName, suffix] = action.agentName.split(" valid_until ");
  const ownerKey = `${network}:${master.toLowerCase()}`;
  const named =
    fakeNamedAgents.get(ownerKey) ??
    new Map<string, { readonly address: string; readonly validUntil: number | null }>();
  const displaced = named.get(name);
  if (displaced !== undefined) fakeAgents.delete(`${network}:${displaced.address}`);
  named.set(name, {
    address: action.agentAddress.toLowerCase(),
    validUntil: suffix === undefined ? null : Number(suffix),
  });
  fakeNamedAgents.set(ownerKey, named);
  return json({ status: "ok", response: { type: "default" } });
}
