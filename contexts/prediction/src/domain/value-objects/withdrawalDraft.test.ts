/**
 * 提现表单判据——**CTA 文案阶梯的顺序本身就是被测对象**：用户从上往下填，报错必须按同一个顺序出现。
 * 另外两条是钱的安全线：地址非法立刻拦（填错不可逆）、余额不足立刻拦（别发起注定失败的提现）。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { withdrawalDraft } from "./withdrawalDraft";

const VALID = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const ACCOUNT = "0x7f25d6b5842b495d2955e62e088bcfb560b36d04";
const bn = (v: string) => new BigNumber(v);

const draft = (over: Partial<Parameters<typeof withdrawalDraft>[0]> = {}) =>
  withdrawalDraft({
    recipient: VALID,
    amount: bn("1"),
    balance: bn("10"),
    account: ACCOUNT,
    selection: { symbol: "USDC", chainId: "137" },
    ...over,
  });

describe("withdrawalDraft", () => {
  it("四项齐了即可提交，且吐出校验过的收款地址", () => {
    const result = draft();
    expect(result.block).toBeNull();
    expect(result.canSubmit).toBe(true);
    expect(result.recipient).toBe(VALID);
  });

  it("阶梯顺序补两级：未选币 → 未选链（初始即未选，去向由用户主动决定）", () => {
    expect(draft({ selection: { symbol: null, chainId: null } }).block).toBe("token");
    expect(draft({ selection: { symbol: "USDC", chainId: null } }).block).toBe("chain");
    // 金额问题压过目的地问题——用户从上往下填。
    expect(draft({ amount: bn("0"), selection: { symbol: null, chainId: null } }).block).toBe(
      "amount",
    );
  });

  it("阶梯顺序：空地址 → 非法地址 → 空金额 → 余额不足", () => {
    expect(draft({ recipient: "" }).block).toBe("recipient");
    expect(draft({ recipient: "   " }).block).toBe("recipient");
    // 地址非法压过「金额也没填」——用户先填地址，先报它。
    expect(draft({ recipient: "0xnope", amount: bn("0") }).block).toBe("recipient-invalid");
    expect(draft({ amount: bn("0") }).block).toBe("amount");
    expect(draft({ amount: bn("10.01"), balance: bn("10") }).block).toBe("balance");
    // 恰好等于余额 = 可提（Max 按钮填的就是它，gasless 无需留 gas）。
    expect(draft({ amount: bn("10"), balance: bn("10") }).block).toBeNull();
  });

  it("🔴 EIP-55：校验和不匹配的混合大小写地址被拒；全小写合法", () => {
    // 全大写 = 混合大小写形态但校验和必然不匹配（EIP-55 的大小写本身就是校验位）。
    expect(draft({ recipient: `0x${VALID.slice(2).toUpperCase()}` }).block).toBe(
      "recipient-invalid",
    );
    expect(draft({ recipient: VALID.toLowerCase() }).block).toBeNull();
    // 长度不对 / 非 hex / 缺 0x 一律拒。
    expect(draft({ recipient: "0x123" }).block).toBe("recipient-invalid");
    expect(draft({ recipient: VALID.slice(2) }).block).toBe("recipient-invalid");
  });

  it("余额还没读到 → **不判**余额不足（读不到不等于没钱）", () => {
    expect(draft({ amount: bn("999999"), balance: undefined }).block).toBeNull();
  });

  it("提给自己的 Polymarket 账户 → 软警告，但**不拦**（它不是错误，只是几乎肯定不是本意）", () => {
    const result = draft({ recipient: ACCOUNT });
    expect(result.isSelfTransfer).toBe(true);
    expect(result.canSubmit).toBe(true);
    expect(draft().isSelfTransfer).toBe(false);
  });
});
