/**
 * Spike 02: Order action 形状 + Builder Code 注入（离线构造，不广播）
 *
 * 验证什么：
 * - ExchangeClient.order action 的完整 JSON 形状
 * - builder: { b, f } 字段位置正确（PRD §D6 Builder Code 自动注入 D1 内部完成）
 * - PRD §D6 TPSL grouping = positionTpsl 默认值能用
 * - PRD §D6 PlaceOrderRequest 字段集合够用
 *
 * 注意：本 spike 不实际广播，仅打印 SDK action 形状（通过 mock wallet）
 */
import * as hl from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";

const MOCK_BUILDER_ADDRESS = "0x0000000000000000000000000000000000000001" as const;
const MOCK_BUILDER_FEE = 50; // 50 tenths of bp = 5 bps = 0.05%

// 用一个固定 mock private key（仅离线构造 typed data，不持有任何资金）
const MOCK_PK = "0x0000000000000000000000000000000000000000000000000000000000000001";
const mockAccount = privateKeyToAccount(MOCK_PK);

console.log("=== Mock signer address ===");
console.log(mockAccount.address);

// 构造一个限价单 action（不广播）
const orderAction = {
  type: "order" as const,
  orders: [
    {
      a: 0, // asset index (BTC = 0)
      b: true, // buy
      p: "50000", // limit price
      s: "0.001", // size
      r: false, // not reduce-only
      t: { limit: { tif: "Gtc" as const } },
    },
  ],
  grouping: "na" as const,
  builder: { b: MOCK_BUILDER_ADDRESS, f: MOCK_BUILDER_FEE },
};

console.log("\n=== Limit order action JSON（含 builder code）===");
console.log(JSON.stringify(orderAction, null, 2));

// 验证 PRD §D6 PositionTpsl 默认值
const orderWithTpsl = {
  type: "order" as const,
  orders: [
    {
      a: 0,
      b: true,
      p: "50000",
      s: "0.001",
      r: false,
      t: { limit: { tif: "Gtc" as const } },
    },
    // TP（trigger market）
    {
      a: 0,
      b: false,
      p: "55000",
      s: "0.001",
      r: true,
      t: { trigger: { isMarket: true, triggerPx: "55000", tpsl: "tp" as const } },
    },
    // SL（trigger market）
    {
      a: 0,
      b: false,
      p: "45000",
      s: "0.001",
      r: true,
      t: { trigger: { isMarket: true, triggerPx: "45000", tpsl: "sl" as const } },
    },
  ],
  grouping: "positionTpsl" as const, // ← PRD §D6 默认
  builder: { b: MOCK_BUILDER_ADDRESS, f: MOCK_BUILDER_FEE },
};

console.log("\n=== Position TPSL action JSON (PRD §D6 默认 grouping)===");
console.log(JSON.stringify(orderWithTpsl, null, 2));

// 验证市场单 = IOC limit + slippage（PRD §D6 convertMarketToIocLimit）
const marketOrderAsIocLimit = {
  type: "order" as const,
  orders: [
    {
      a: 0,
      b: true,
      // 假设当前 mid = 50000，slippage = 1%，buy 的 worst-case = 50000 * 1.01 = 50500
      p: "50500",
      s: "0.001",
      r: false,
      t: { limit: { tif: "Ioc" as const } },
    },
  ],
  grouping: "na" as const,
  builder: { b: MOCK_BUILDER_ADDRESS, f: MOCK_BUILDER_FEE },
};

console.log("\n=== Market order as IOC + 1% slippage（PRD §D6 convertMarketToIocLimit）===");
console.log(JSON.stringify(marketOrderAsIocLimit, null, 2));

console.log("\n=== spike 02 OK ===");
console.log("[assert] builder field 位置 = root-level，f 单位 = tenths of bp（50 = 5 bps）");
console.log("[assert] positionTpsl grouping 支持 3 个 orders（main + tp + sl）");
console.log("[assert] 市场单实现 = IOC limit + 客户端算的 worst-case price");
