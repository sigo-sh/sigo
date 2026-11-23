/**
 * OutcomeExchangeRepository — Convert 写动作族（HL `userOutcome` L1 action，HIP-4）。
 *
 * wire 形状以 `@nktkas/hyperliquid` SDK 的 `userOutcome` 类型声明为判官（锚定官方
 * exchange-endpoint 文档 #split-outcome / #merge-outcome / #merge-question / #negate-outcome）：
 * 四变体同判别字段 `type: "userOutcome"`，`splitOutcome`/`mergeOutcome`/`mergeQuestion`/
 * `negateOutcome` 四择一。本仓储把 amount 收口在 `market.formatSize`（与份额精度同源，
 * BigNumber 安全：非法输入 / 0 / 过小一律抛错，不吞进 wire）——split 的「X quote token」在
 * HIP-4 下等价铸出 X 份 Yes + X 份 No，故与份额同精度（SIGLA-1384 判定依据见 Linear 证据评论）。
 */
import { ApiRequestError, TransportError, type ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { OutcomeMarket } from "../domain/entities/OutcomeMarket";
import { OutcomeOrderSession } from "../domain/order/OutcomeOrderSession";
import { classifyPlacementFailure, OutcomeExchangeRepository } from "./OutcomeExchangeRepository";

const OK_RESPONSE = { status: "ok" as const, response: { type: "default" as const } };

function makeHarness(responses: ReadonlyArray<unknown>) {
  const userOutcome = vi.fn();
  for (const response of responses) {
    if (response instanceof Error) userOutcome.mockRejectedValueOnce(response);
    else userOutcome.mockResolvedValueOnce(response);
  }
  const client = { userOutcome } as unknown as ExchangeClient;
  const session = new OutcomeOrderSession({ cloidGen: { next: () => "0x00" as never } });
  const repo = new OutcomeExchangeRepository({
    client,
    session,
    network: {} as never,

    agentAddress: "0x2222222222222222222222222222222222222222" as never,
  });
  return { repo, userOutcome };
}

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Yes",
  questionName: "Will it happen?",
  quoteToken: "USDC",
  szDecimals: 1,
  minNotional: 1,
});

describe("OutcomeExchangeRepository.splitOutcome", () => {
  it("把 X quote token 拆成 wire splitOutcome（outcome = market.outcomeId）", async () => {
    const { repo, userOutcome } = makeHarness([OK_RESPONSE]);

    await repo.splitOutcome(market, "10");

    expect(userOutcome).toHaveBeenCalledWith({
      splitOutcome: { outcome: 7003, amount: "10" },
    });
  });

  it("amount 非法（非数字） → 抛错，不发 action", async () => {
    const { repo, userOutcome } = makeHarness([OK_RESPONSE]);

    await expect(repo.splitOutcome(market, "abc")).rejects.toThrow();
    expect(userOutcome).not.toHaveBeenCalled();
  });

  it("amount <= 0 → 抛错，不发 action", async () => {
    const { repo, userOutcome } = makeHarness([OK_RESPONSE]);

    await expect(repo.splitOutcome(market, "0")).rejects.toThrow();
    expect(userOutcome).not.toHaveBeenCalled();
  });
});

describe("OutcomeExchangeRepository.mergeOutcome", () => {
  it("把 X 对 Yes/No 合并回 wire mergeOutcome", async () => {
    const { repo, userOutcome } = makeHarness([OK_RESPONSE]);

    await repo.mergeOutcome(market, "10");

    expect(userOutcome).toHaveBeenCalledWith({
      mergeOutcome: { outcome: 7003, amount: "10" },
    });
  });
});

describe("OutcomeExchangeRepository.mergeQuestion", () => {
  it("按 questionId 发 wire mergeQuestion（与 market 的 outcomeId 无关）", async () => {
    const { repo, userOutcome } = makeHarness([OK_RESPONSE]);

    await repo.mergeQuestion(market, 42, "5");

    expect(userOutcome).toHaveBeenCalledWith({
      mergeQuestion: { question: 42, amount: "5" },
    });
  });
});

describe("OutcomeExchangeRepository.negateOutcome", () => {
  it("按 questionId + market.outcomeId 发 wire negateOutcome", async () => {
    const { repo, userOutcome } = makeHarness([OK_RESPONSE]);

    await repo.negateOutcome(market, 42, "1");

    expect(userOutcome).toHaveBeenCalledWith({
      negateOutcome: { question: 42, outcome: 7003, amount: "1" },
    });
  });
});

describe("OutcomeExchangeRepository convert — 不自行重放（nonce 冲突重试归 signer 的 client，ADR-0323 §4）", () => {
  it("错误直接上抛，只发一次", async () => {
    const error = new Error("nonce conflict");
    const { repo, userOutcome } = makeHarness([error]);

    await expect(repo.mergeOutcome(market, "10")).rejects.toBe(error);
    expect(userOutcome).toHaveBeenCalledOnce();
  });
});

describe("classifyPlacementFailure — Convert 反馈的二分口径", () => {
  it("HL 明确拒绝 → rejected", () => {
    expect(
      classifyPlacementFailure(new ApiRequestError({ status: "err" }, "Insufficient balance")),
    ).toBe("rejected");
  });

  it("传输异常 → unknown（可能已上链，不得重发）", () => {
    expect(classifyPlacementFailure(new TransportError("timeout"))).toBe("unknown");
  });
});
