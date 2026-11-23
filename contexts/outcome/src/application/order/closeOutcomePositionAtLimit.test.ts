import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { UnresolvedWriteAttempts } from "@sigla/account/testing";

import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import {
  assessOutcomeCloseLimitDraft,
  closeOutcomePositionAtLimit,
} from "./closeOutcomePositionAtLimit";
import { outcomePositionWriteTarget } from "./outcomeUnresolvedAttempt";

const market = new OutcomeMarket({
  outcomeId: 7177,
  name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  questionName: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  quoteToken: "USDC",
  szDecimals: 0,
  minNotional: 1,
});

describe("assessOutcomeCloseLimitDraft", () => {
  it("合法价格 → 可提交，vars 为 Gtc 限价卖单（availableSize 整笔）", () => {
    const draft = assessOutcomeCloseLimitDraft(market, "yes", new BigNumber(18), "0.54");

    expect(draft.issue).toBeNull();
    expect(draft.vars).toEqual({
      kind: "limit",
      market,
      side: "sell",
      outcomeSide: "yes",
      size: "18",
      price: "0.54",
      tif: "Gtc",
    });
  });

  it("空价格 → 不可提交，但不提示问题（只驱动 disabled）", () => {
    const draft = assessOutcomeCloseLimitDraft(market, "yes", new BigNumber(18), "");

    expect(draft.vars).toBeNull();
    expect(draft.issue).toBeNull();
  });

  it("越界价格（≥1）→ invalidPrice，不可提交", () => {
    const draft = assessOutcomeCloseLimitDraft(market, "yes", new BigNumber(18), "1.5");

    expect(draft.issue).toBe("invalidPrice");
    expect(draft.vars).toBeNull();
  });

  it("非数字输入（BigNumber NaN）→ invalidPrice，不可提交（用户输入路径挡 NaN）", () => {
    const draft = assessOutcomeCloseLimitDraft(market, "yes", new BigNumber(18), "abc");

    expect(draft.issue).toBe("invalidPrice");
    expect(draft.vars).toBeNull();
  });

  it("availableSize 取整后为 0 → 不可提交，不提示问题（size 非用户输入）", () => {
    const draft = assessOutcomeCloseLimitDraft(market, "yes", new BigNumber(0), "0.5");

    expect(draft.vars).toBeNull();
    expect(draft.issue).toBeNull();
  });
});

describe("closeOutcomePositionAtLimit", () => {
  it("提交 Gtc 限价卖单", async () => {
    const submitOrder = vi.fn().mockResolvedValue({ status: "resting", oid: 42 });

    const result = await closeOutcomePositionAtLimit(
      {
        submitter: { submitOrder, signerAddress: vi.fn(), resolveOrderAuthority: vi.fn() },
        isOnline: () => true,
      },
      {
        kind: "limit",
        market,
        side: "sell",
        outcomeSide: "yes",
        size: "18",
        price: "0.54",
        tif: "Gtc",
      },
    );

    expect(submitOrder).toHaveBeenCalledWith(market, {
      side: "sell",
      outcomeSide: "yes",
      size: "18",
      price: "0.54",
      tif: "Gtc",
    });
    expect(result).toMatchObject({
      status: "accepted",
      code: "closeLimit.placed",
      params: { entry: "limit" },
    });
  });

  it("结果不明 ⇒ 登记该持仓的未决写尝试，回读得出结论即解锁（ADR-0204）", async () => {
    const cloid = "0x00000000000000000000000000000001";
    const ledger = new UnresolvedWriteAttempts(undefined);
    vi.spyOn(ledger, "register");
    const read = vi.fn().mockResolvedValue({ status: "rejected", reason: "tickRejected" });

    const result = await closeOutcomePositionAtLimit(
      {
        submitter: {
          submitOrder: vi.fn().mockResolvedValue({ cloid, status: "unknown" }),
          signerAddress: vi.fn(),
          resolveOrderAuthority: vi.fn(),
        },
        isOnline: () => true,
        unresolved: { ledger, readAuthority: read },
      },
      {
        kind: "limit",
        market,
        side: "sell",
        outcomeSide: "no",
        size: "18",
        price: "0.54",
        tif: "Gtc",
      },
    );

    expect(result).toMatchObject({ status: "unknown", code: "close.unknown" });
    const target = outcomePositionWriteTarget(market, "no");
    expect(ledger.register).toHaveBeenCalledWith(target, { cloids: [cloid] });
    await vi.waitFor(() => expect(ledger.isUnresolved(target)).toBe(false));
  });
});
