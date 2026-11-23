// @vitest-environment jsdom
/**
 * useOrderDraft —— 草稿 → 估算 → 下单意图的接线（ADR-0051 集成层：headless hook 渲染 + payload 形状）。
 *
 * 盯死三条协议语义（判官 = docs.polymarket.com）：单位随 orderType 翻转、market 恒估算、限价必落 tick 网格。
 */
import { act, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { useOrderDraft } from "./useOrderDraft";

const bn = (v: string) => new BigNumber(v);

/**
 * 62¢ 的 Yes 侧、1¢ tick 的经典 Yes/No market。
 * `availableBalance: null` = 余额未知 ⇒ 余额门放行，其余用例照旧只考察草稿本身。
 */
const classic = {
  tokenId: "t-yes",
  marketPrice: bn("0.62"),
  tickSize: bn("0.01"),
  availableBalance: null,
};

/** 另一侧（38¢ 的 No）——切侧用例的对照。 */
const otherSide = { ...classic, tokenId: "t-no", marketPrice: bn("0.38") };

describe("useOrderDraft — 默认态", () => {
  it("默认 limit + shares；限价跟随「对齐 tick 后的市价」", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    expect(result.current.orderType).toBe("limit");
    expect(result.current.unit).toBe("shares");
    expect(result.current.limitCentsText).toBe("62");
    expect(result.current.amountText).toBe("");
    // 未填数量 → 不可提交、无意图（CTA 禁用态的唯一真相源）。
    expect(result.current.canSubmit).toBe(false);
    expect(result.current.intent).toBeNull();
  });

  it("市价不在 tick 网格上 → 限价默认值先对齐（不把脏价当默认挂上去）", () => {
    const { result } = renderHook(() => useOrderDraft({ ...classic, marketPrice: bn("0.6234") }));
    expect(result.current.limitCentsText).toBe("62");
  });
});

describe("useOrderDraft — limit 估算与意图", () => {
  it("敲 shares → Total = shares × 限价、To win = shares × $1，且非估算", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.setAmountText("33"));
    expect(result.current.estimate.cost.toString()).toBe("20.46");
    expect(result.current.estimate.payoutIfWin.toString()).toBe("33");
    expect(result.current.estimate.estimated).toBe(false);
  });

  it("意图 = CLOB 线格式（price + size + GTC），tokenId 透传", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.setAmountText("33"));
    expect(result.current.intent).toEqual({
      kind: "limit",
      tokenId: "t-yes",
      side: "BUY",
      price: expect.objectContaining({}),
      size: expect.objectContaining({}),
      orderType: "GTC",
    });
    const intent = result.current.intent!;
    expect(intent.kind === "limit" && intent.price.toString()).toBe("0.62");
    expect(intent.kind === "limit" && intent.size.toString()).toBe("33");
  });
});

describe("useOrderDraft — 单位翻转", () => {
  it("shares → cash：按生效价换算，钱不凭空变", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.setAmountText("33"));
    act(() => result.current.toggleUnit());
    expect(result.current.unit).toBe("cash");
    expect(result.current.amountText).toBe("20.46");
    // 单位变了但这笔单的股数/成本不变。
    expect(result.current.estimate.shares.toString()).toBe("33");
    expect(result.current.estimate.cost.toString()).toBe("20.46");
  });

  it("cash 模式敲金额 → 反推 shares", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.toggleUnit());
    act(() => result.current.setAmountText("100"));
    expect(result.current.estimate.shares.decimalPlaces(4).toString()).toBe("161.2903");
    expect(result.current.estimate.cost.toString()).toBe("100");
  });

  it("空值切单位不塞 0（输入框保持空）", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.toggleUnit());
    expect(result.current.amountText).toBe("");
  });
});

describe("useOrderDraft — market 模式", () => {
  it("market 的数字恒标估算（真实成交吃 ladder，成交前不可知）", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.setOrderType("market"));
    act(() => result.current.setAmountText("33"));
    expect(result.current.estimate.estimated).toBe(true);
  });

  it("market 意图 = amount（USDC 金额）、不带 orderType（FOK/FAK 是提交策略）", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.setOrderType("market"));
    act(() => result.current.toggleUnit());
    act(() => result.current.setAmountText("100"));
    expect(result.current.intent).toEqual({
      kind: "market",
      tokenId: "t-yes",
      side: "BUY",
      amount: expect.objectContaining({}),
    });
    const intent = result.current.intent!;
    expect(intent.kind === "market" && intent.amount.toString()).toBe("100");
  });

  it("market 用市价、不受用户限价影响", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.setLimitCentsText("70"));
    act(() => result.current.setOrderType("market"));
    act(() => result.current.setAmountText("10"));
    expect(result.current.effectivePrice.toString()).toBe("0.62");
    expect(result.current.estimate.cost.toString()).toBe("6.2");
  });
});

describe("useOrderDraft — tick 网格", () => {
  it("stepLimit 走 ±1 tick", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.stepLimit("up"));
    expect(result.current.limitCentsText).toBe("63");
    act(() => result.current.stepLimit("down"));
    act(() => result.current.stepLimit("down"));
    expect(result.current.limitCentsText).toBe("61");
  });

  it("认 0.0025 这类非常规 tick（官方 SDK 类型没覆盖但真实存在）", () => {
    const { result } = renderHook(() =>
      useOrderDraft({ ...classic, marketPrice: bn("0.625"), tickSize: bn("0.0025") }),
    );
    expect(result.current.limitCentsText).toBe("62.5");
    act(() => result.current.stepLimit("up"));
    expect(result.current.limitCentsText).toBe("62.75");
  });

  it("off-tick 输入（小数位数合法但不落网格）→ 不可提交；失焦 snap 回网格后可提交", () => {
    // 0.0025 tick：美分文本许 2 位小数（SIGLA-810 输入闸只挡超精度，不挡满网格），
    // 62.34¢ 精度合法但不是 0.0025 的整数倍 → 仍打得进去、submit 期才拦。
    const { result } = renderHook(() =>
      useOrderDraft({ ...classic, marketPrice: bn("0.625"), tickSize: bn("0.0025") }),
    );
    act(() => result.current.setAmountText("10"));
    act(() => result.current.setLimitCentsText("62.34"));
    expect(result.current.limitCentsText).toBe("62.34");
    expect(result.current.isLimitValid).toBe(false);
    expect(result.current.canSubmit).toBe(false);
    act(() => result.current.snapLimit());
    expect(result.current.limitCentsText).toBe("62.25");
    expect(result.current.canSubmit).toBe(true);
  });

  it("SIGLA-810：tick 已知 → 超精度字符不进 state（视觉静默，无可见错误）", () => {
    const { result } = renderHook(() => useOrderDraft(classic)); // tick = 1¢
    act(() => result.current.setLimitCentsText("62.3"));
    expect(result.current.limitCentsText).toBe("62"); // 没碰过限价的默认值（市价 62¢），字符被吃
  });

  it("SIGLA-810：tick 未知（null）→ 闸不生效，自由输入交提交期裁决", () => {
    const { result } = renderHook(() => useOrderDraft({ ...classic, tickSize: null }));
    act(() => result.current.setLimitCentsText("62.345678"));
    expect(result.current.limitCentsText).toBe("62.345678");
    expect(result.current.isLimitValid).toBe(false);
  });

  it("步进撞边界 → 夹在 [tick, 1 − tick]", () => {
    const { result } = renderHook(() => useOrderDraft({ ...classic, marketPrice: bn("0.99") }));
    act(() => result.current.stepLimit("up"));
    expect(result.current.limitCentsText).toBe("99");
  });

  it("tick 未到位 → 限价不合法、不可提交（绝不回退硬编码 0.01）", () => {
    const { result } = renderHook(() => useOrderDraft({ ...classic, tickSize: null }));
    act(() => result.current.setAmountText("10"));
    expect(result.current.isLimitValid).toBe(false);
    expect(result.current.canSubmit).toBe(false);
    // market 不挂价 → tick 缺席也能提交。
    act(() => result.current.setOrderType("market"));
    expect(result.current.canSubmit).toBe(true);
  });
});

describe("useOrderDraft — 实时价跳动", () => {
  it("用户敲过限价后，实时价再跳也不许打断（mockup 那个 effect 回灌的坑）", () => {
    const { result, rerender } = renderHook(
      (props: Parameters<typeof useOrderDraft>[0]) => useOrderDraft(props),
      { initialProps: classic },
    );
    act(() => result.current.setLimitCentsText("55"));
    rerender({ ...classic, marketPrice: bn("0.71") });
    expect(result.current.limitCentsText).toBe("55");
  });

  it("用户没碰过限价 → 跟随实时价（默认值是派生、不是 state）", () => {
    const { result, rerender } = renderHook(
      (props: Parameters<typeof useOrderDraft>[0]) => useOrderDraft(props),
      { initialProps: classic },
    );
    expect(result.current.limitCentsText).toBe("62");
    rerender({ ...classic, marketPrice: bn("0.71") });
    expect(result.current.limitCentsText).toBe("71");
  });
});

describe("useOrderDraft — 切选中侧", () => {
  it("切侧 → 旧限价立即失效、退回跟随新侧市价（陈旧价漏到另一 token = 买错侧的钱）", () => {
    const { result, rerender } = renderHook(
      (props: Parameters<typeof useOrderDraft>[0]) => useOrderDraft(props),
      { initialProps: classic },
    );
    act(() => result.current.setLimitCentsText("55"));
    expect(result.current.limitCentsText).toBe("55");
    // 切到 No 侧（38¢）——55¢ 是 Yes 的价，绝不能跟过来。
    rerender(otherSide);
    expect(result.current.limitCentsText).toBe("38");
    expect(result.current.intent).toBeNull();
  });

  it("切侧不冲掉用户选的 Market / 单位（那是跨侧的偏好，不是某侧的价）", () => {
    const { result, rerender } = renderHook(
      (props: Parameters<typeof useOrderDraft>[0]) => useOrderDraft(props),
      { initialProps: classic },
    );
    act(() => result.current.setOrderType("market"));
    act(() => result.current.toggleUnit());
    rerender(otherSide);
    expect(result.current.orderType).toBe("market");
    expect(result.current.unit).toBe("cash");
  });

  it("切回原侧 → 原限价回来（同一 token 的草稿不因逛了一圈就丢）", () => {
    const { result, rerender } = renderHook(
      (props: Parameters<typeof useOrderDraft>[0]) => useOrderDraft(props),
      { initialProps: classic },
    );
    act(() => result.current.setLimitCentsText("55"));
    rerender(otherSide);
    rerender(classic);
    expect(result.current.limitCentsText).toBe("55");
  });
});

describe("useOrderDraft — 脏输入", () => {
  it("字母 / 多小数点被拦在输入闸，不泄漏 NaN", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.setAmountText("12abc"));
    expect(result.current.amountText).toBe("12");
    act(() => result.current.setAmountText("1.2.3"));
    expect(result.current.amountText).toBe("1.23");
    expect(result.current.estimate.cost.isNaN()).toBe(false);
  });

  it("步进不会把数量按到负数", () => {
    const { result } = renderHook(() => useOrderDraft(classic));
    act(() => result.current.setAmountText("5"));
    act(() => result.current.stepAmount("-10"));
    expect(result.current.amountText).toBe("");
    expect(result.current.canSubmit).toBe(false);
  });
});

/**
 * 余额门 —— **签名之前**拦下「钱不够」。
 * 回归钉：这道门曾经缺席，用户看着票据上的 Balance $7.44、输入 $10、按钮照亮、签完名，
 * 才等回来一个 400（`not enough balance / allowance: …`）。
 */
describe("useOrderDraft — 余额门", () => {
  /** 事故现场：链上 7.43962，50¢ 限价买 20 股 = $10。 */
  const broke = { ...classic, marketPrice: bn("0.5"), availableBalance: bn("7.43962") };

  it("成本超过余额 → submitBlock=balance，按钮不可提交、无意图", () => {
    const { result } = renderHook(() => useOrderDraft(broke));
    act(() => result.current.setAmountText("20"));
    expect(result.current.estimate.cost.toString()).toBe("10");
    expect(result.current.submitBlock).toBe("balance");
    expect(result.current.canSubmit).toBe(false);
    expect(result.current.intent).toBeNull();
  });

  it("成本在余额之内 → 放行", () => {
    const { result } = renderHook(() => useOrderDraft(broke));
    act(() => result.current.setAmountText("10"));
    expect(result.current.estimate.cost.toString()).toBe("5");
    expect(result.current.submitBlock).toBeNull();
    expect(result.current.canSubmit).toBe(true);
  });

  it("成本恰好等于余额 → 放行（钱是够的，不许把边界判成不够）", () => {
    const { result } = renderHook(() =>
      useOrderDraft({ ...classic, marketPrice: bn("0.5"), availableBalance: bn("10") }),
    );
    act(() => result.current.setAmountText("20"));
    expect(result.current.submitBlock).toBeNull();
  });

  it("🔴 余额未知（加载中 / 读失败）→ 放行，不许拿我们的故障诬告用户没钱", () => {
    const { result } = renderHook(() =>
      useOrderDraft({ ...classic, marketPrice: bn("0.5"), availableBalance: null }),
    );
    act(() => result.current.setAmountText("999999"));
    expect(result.current.submitBlock).toBeNull();
    expect(result.current.canSubmit).toBe(true);
  });

  it("阻塞有序：没填数量时先报 amount，不先甩一句余额不足", () => {
    const { result } = renderHook(() => useOrderDraft(broke));
    expect(result.current.submitBlock).toBe("amount");
  });

  it("阻塞有序：限价不合法优先于余额（先纠正价，再谈钱）", () => {
    // tick 0.0025：精度闸许 2 位小数，"50.7" 打得进去但不在网格上 → submit 期拦。
    const { result } = renderHook(() => useOrderDraft({ ...broke, tickSize: bn("0.0025") }));
    act(() => result.current.setAmountText("20"));
    act(() => result.current.setLimitCentsText("50.7"));
    expect(result.current.isLimitValid).toBe(false);
    expect(result.current.submitBlock).toBe("limit");
  });

  it("market 单同样受门约束（cost 是估算门，拦明显不够）", () => {
    const { result } = renderHook(() => useOrderDraft(broke));
    act(() => result.current.setOrderType("market"));
    act(() => result.current.toggleUnit());
    act(() => result.current.setAmountText("50"));
    expect(result.current.submitBlock).toBe("balance");
  });
});
