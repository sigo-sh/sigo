/**
 * submitWithRepository —— 已裁决 vars 坍缩成仓储写参数的直测：市价单 tif 与保护价。
 * createSpotTicketExecutor —— 提交编排（ADR-0187）：离线 / 写口未就绪 / 抛错 / chase 全折进回执。
 */
import { describe, expect, it, vi } from "vitest";

import { L1ActionError, type Address } from "@sigla/shared-kernel";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotExchangeRepository } from "../../infrastructure/SpotExchangeRepository";
import type { SpotOrderTicketVars } from "./resolveSpotOrderTicket";
import { createSpotTicketExecutor, submitWithRepository } from "./submitSpotTicket";

const market = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
  isCanonical: true,
  isStrict: false,
});

function repoStub() {
  const submitOrder = vi.fn<SpotExchangeRepository["submitOrder"]>().mockResolvedValue({
    cloid: "0x00000000000000000000000000000001",
    status: "filled",
  });
  return { repo: { submitOrder } as unknown as SpotExchangeRepository, submitOrder };
}

describe("submitWithRepository", () => {
  // 官方 spot 市价单 wire 为 FrontendMarket（SIGLA-1081 testnet 两站对拍：PURR/USDC Buy/Sell 3）。
  it.each(["buy", "sell"] as const)(
    "市价 %s 发 tif=FrontendMarket，保护价 = mid × (1 ± 滑点)",
    async (side) => {
      const { repo, submitOrder } = repoStub();
      await submitWithRepository(repo, {
        kind: "market",
        market,
        side,
        size: "3",
        mid: "4.6025",
        slippageBps: 800,
      });
      expect(submitOrder).toHaveBeenCalledWith(market, {
        side,
        size: "3",
        price: side === "buy" ? "4.9707" : "4.2343",
        tif: "FrontendMarket",
      });
    },
  );

  it.each(["Gtc", "Ioc", "Alo"] as const)("限价单 tif=%s 原样透传", async (tif) => {
    const { repo, submitOrder } = repoStub();
    await submitWithRepository(repo, {
      kind: "limit",
      market,
      side: "buy",
      size: "3",
      price: "4.5",
      tif,
    });
    expect(submitOrder).toHaveBeenCalledWith(market, {
      side: "buy",
      size: "3",
      price: "4.5",
      tif,
    });
  });
});

const AGENT = "0x00000000000000000000000000000000000000aa" as Address;
const LIMIT: SpotOrderTicketVars = {
  kind: "limit",
  market,
  side: "buy",
  size: "3",
  price: "4.5",
  tif: "Gtc",
};
const CHASE = {
  kind: "chase",
  market,
  side: "sell",
  size: "3",
  reduceOnly: false,
  boundaryPrice: null,
} as unknown as SpotOrderTicketVars;

function executor(
  overrides: Partial<Parameters<typeof createSpotTicketExecutor>[0]> & {
    readonly submitOrder?: SpotExchangeRepository["submitOrder"];
  } = {},
) {
  const submitOrder = vi.fn<SpotExchangeRepository["submitOrder"]>(
    overrides.submitOrder ??
      (() => Promise.resolve({ cloid: "0x00000000000000000000000000000001", status: "resting" })),
  );
  const repo = {
    submitOrder,
    signerAddress: () => Promise.resolve(AGENT),
  } as unknown as SpotExchangeRepository;
  const start = vi.fn(() => Promise.resolve("chase-1"));
  const { execute } = createSpotTicketExecutor({
    repo,
    runner: { start } as never,
    readAuthority: () => Promise.resolve({ status: "unknown" }),
    isOnline: () => true,
    ...overrides,
  });
  return { execute, submitOrder, start };
}

describe("createSpotTicketExecutor（ADR-0187）", () => {
  it("离线：不调写口，回 notSent / spot.offline", async () => {
    const { execute, submitOrder, start } = executor({ isOnline: () => false });
    expect(await execute(LIMIT)).toMatchObject({ status: "notSent", code: "spot.offline" });
    expect(await execute(CHASE)).toMatchObject({ status: "notSent", code: "spot.offline" });
    expect(submitOrder).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("写口未就绪（repo / runner 缺席）→ notSent", async () => {
    expect(await executor({ repo: undefined }).execute(LIMIT)).toMatchObject({
      status: "notSent",
      code: "spot.notSent",
    });
    expect(await executor({ runner: null }).execute(CHASE)).toMatchObject({
      status: "notSent",
      code: "spot.notSent",
    });
  });

  it("chase 已启动 → accepted（两壳同一 status）", async () => {
    expect(await executor().execute(CHASE)).toMatchObject({
      status: "accepted",
      code: "spot.chasePlaced",
    });
  });

  it.each([
    ["preDispatch", "notSent", "spot.notSent"],
    ["rejected", "rejected", "spot.error"],
    ["ambiguous", "unknown", "spot.unknown"],
  ] as const)("chase 启动抛 %s → %s", async (kind, status, code) => {
    const { execute } = executor({
      runner: { start: () => Promise.reject(new L1ActionError(kind, "boom")) } as never,
    });
    expect(await execute(CHASE)).toMatchObject({ status, code });
  });

  it("写口抛错按 classifyL1ActionFailure 归类，不向壳抛", async () => {
    const { execute } = executor({
      submitOrder: () => Promise.reject(new L1ActionError("preDispatch", "sign failed")),
    });
    expect(await execute(LIMIT)).toMatchObject({
      status: "notSent",
      code: "spot.notSent",
      errors: ["sign failed"],
    });
    const unknown = executor({ submitOrder: () => Promise.reject(new TypeError("fetch failed")) });
    expect(await unknown.execute(LIMIT)).toMatchObject({ status: "unknown" });
  });

  it("本次签名 agent 失效由 repo 报出签名者 → invalidateAgent", async () => {
    const { execute } = executor({
      submitOrder: () =>
        Promise.reject(
          new L1ActionError("rejected", `User or API Wallet ${AGENT} does not exist.`),
        ),
    });
    expect(await execute(LIMIT)).toMatchObject({
      status: "rejected",
      code: "spot.agentInvalid",
      effect: { kind: "invalidateAgent", agentAddress: AGENT },
    });
  });

  it("回包分类：受理 → accepted", async () => {
    expect(await executor().execute(LIMIT)).toMatchObject({
      status: "accepted",
      code: "spot.resting",
      params: { side: "buy", coin: market.baseDisplayName },
    });
  });
});
