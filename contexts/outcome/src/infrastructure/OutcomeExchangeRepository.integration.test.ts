import { ApiRequestError, type ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import {
  L1ActionError,
  type Address,
  type Cloid,
  type CloidGenerator,
  type NetworkConfig,
} from "@sigla/shared-kernel";

import { OutcomeMarket } from "../domain/entities/OutcomeMarket";
import { OutcomeOrderSession } from "../domain/order/OutcomeOrderSession";
import { OutcomeExchangeRepository } from "./OutcomeExchangeRepository";

const CLOID = "0x00000000000000000000000000000001" as Cloid;

const { USER_CANCELLED } = vi.hoisted(() => ({ USER_CANCELLED: new Error("User cancelled") }));
vi.mock("@sigla/account/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/account/server")>();
  return {
    ...actual,
    classifyWalletError: (error: unknown) =>
      error === USER_CANCELLED ? "userRejected" : actual.classifyWalletError(error),
  };
});
const RESTING_RESPONSE = {
  response: { data: { statuses: [{ resting: { oid: 77 } }] } },
};

function makeHarness(responses: ReadonlyArray<unknown>) {
  const order = vi.fn();
  for (const response of responses) {
    if (response instanceof Error) order.mockRejectedValueOnce(response);
    else order.mockResolvedValueOnce(response);
  }
  const client = { order } as unknown as ExchangeClient;
  const cloidGen = { next: vi.fn(() => CLOID) } satisfies CloidGenerator;
  const session = new OutcomeOrderSession({ cloidGen });
  const network = {
    getBuilderAddress: () => "0x1111111111111111111111111111111111111111",
    getBuilderFeeTenthsOfBp: () => 10,
  } as unknown as NetworkConfig;
  const repo = new OutcomeExchangeRepository({
    client,
    session,
    network,
    agentAddress: "0x2222222222222222222222222222222222222222" as Address,
  });
  return { repo, session, order, cloidGen };
}

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Yes",
  questionName: "Will it happen?",
  quoteToken: "USDC",
  szDecimals: 1,
  minNotional: 10,
});

const orderParams = {
  side: "buy" as const,
  outcomeSide: "yes" as const,
  size: "10",
  price: "0.5",
  tif: "Gtc" as const,
};

// infrastructure 只断言不规整（ADR-0134 决策 3 / SIGLA-744）：本层不 clamp、不舍入。
// szDecimals=1 ⇒ outcome 价 maxDp = 8 − 1 = 7 且 ≤5 sig figs；且必须严格落在 (0,1)。
describe("OutcomeExchangeRepository — wire price 只断言不规整", () => {
  it("价超 5 sig figs → 抛 preDispatch（请求未发出），不发 action、不留 in-flight cloid", async () => {
    const { repo, session, order } = makeHarness([RESTING_RESPONSE]);

    await expect(
      repo.submitOrder(market, { ...orderParams, side: "sell", price: "0.123456" }),
    ).rejects.toMatchObject({ kind: "preDispatch" } satisfies Partial<L1ActionError>);

    expect(order).not.toHaveBeenCalled();
    expect(session.inFlight()).toEqual([]);
  });

  it("价越出 (0,1) → 抛 preDispatch，本层不 clamp（clamp 归 application 的 roundToValidTick）", async () => {
    const { repo, order } = makeHarness([RESTING_RESPONSE]);

    await expect(
      repo.submitOrder(market, { ...orderParams, side: "sell", price: "1.2" }),
    ).rejects.toMatchObject({ kind: "preDispatch" } satisfies Partial<L1ActionError>);

    expect(order).not.toHaveBeenCalled();
  });
});

describe("OutcomeExchangeRepository 签名被取消", () => {
  it("用户取消签名 → 抛 preDispatch（请求未发出），cloid 标 rejected", async () => {
    // 取消形状（viem 拒签 / 金库认证面取消）由 account `classifyWalletError` 认定，本 context 不直依赖
    // viem / @sigla/wallet，故经下方替身让分类器对这个错误判 userRejected。
    const { repo, session } = makeHarness([USER_CANCELLED]);

    await expect(repo.submitOrder(market, orderParams)).rejects.toMatchObject({
      kind: "preDispatch",
    } satisfies Partial<L1ActionError>);
    expect(session.get(CLOID)?.status).toBe("rejected");
  });
});

describe("OutcomeExchangeRepository 写失败（nonce 冲突重试归 signer 的 client，ADR-0323 §4）", () => {
  it("repo 不自行重放：nonce 冲突拒绝 → 只发一次、只登记一个 cloid、如实 rejected", async () => {
    const error = new ApiRequestError(
      { status: "err", response: "nonce already used" },
      "nonce already used",
    );
    const { repo, session, order, cloidGen } = makeHarness([error]);

    await expect(repo.submitOrder(market, orderParams)).resolves.toMatchObject({
      status: "error",
      error: "nonce already used",
    });

    expect(order).toHaveBeenCalledOnce();
    expect(cloidGen.next).toHaveBeenCalledOnce();
    expect(session.get(CLOID)?.status).toBe("rejected");
  });

  it("非 nonce 错误不重试并把同一 cloid 标为 rejected", async () => {
    const error = new ApiRequestError({ status: "err" }, "Insufficient margin");
    const { repo, session, order } = makeHarness([error]);

    await expect(repo.submitOrder(market, orderParams)).resolves.toMatchObject({
      status: "error",
      error: "Insufficient margin",
    });

    expect(order).toHaveBeenCalledOnce();
    expect(session.get(CLOID)?.status).toBe("rejected");
  });
});

// 官方 outcome 市价开 / 平的 wire 为 `FrontendMarket`（SIGLA-1081 testnet 实测 + bundle）。
describe("OutcomeExchangeRepository — 市价单的 FrontendMarket wire", () => {
  it("tif=FrontendMarket 原样上 wire，a = 1e8 + outcomeId×10 + side", async () => {
    const { repo, order } = makeHarness([RESTING_RESPONSE]);

    await repo.submitOrder(market, { ...orderParams, side: "sell", tif: "FrontendMarket" });

    expect(order).toHaveBeenCalledWith({
      orders: [
        {
          a: 100070030,
          b: false,
          p: "0.5",
          s: "10",
          r: false,
          c: CLOID,
          t: { limit: { tif: "FrontendMarket" } },
        },
      ],
      grouping: "na",
      builder: { b: "0x1111111111111111111111111111111111111111", f: 10 },
    });
  });
});

describe("Outcome 传输态不明与权威回灌", () => {
  it("超时 → unknown 且 session 标 unknown；权威回灌收敛 session，缺证据不解除", async () => {
    const { repo, session } = makeHarness([new Error("timed out")]);
    const first = await repo.submitOrder(market, orderParams);
    expect(first.status).toBe("unknown");
    expect(session.get(first.cloid)?.status).toBe("unknown");
    repo.resolveOrderAuthority(first.cloid, { status: "unknown" });
    session.reconcile(new Set());
    expect(session.get(first.cloid)?.status).toBe("unknown");
    repo.resolveOrderAuthority(first.cloid, { status: "existing", orderStatus: "filled", oid: 77 });
    expect(session.get(first.cloid)?.status).toBe("filled");
  });
});
