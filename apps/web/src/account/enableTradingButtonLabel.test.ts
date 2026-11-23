import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import { enableTradingButtonLabel } from "./enableTradingButtonLabel";

describe("enableTradingButtonLabel — 计数随连签序列自适应", () => {
  // 空 en-US catalog → msg 回退英文源，断言业务计数/文案不变。
  beforeAll(() => {
    i18n.load("en-US", {});
    i18n.activate("en-US");
  });

  it("只缺 fee 单步序列：builderFee 标「1/1」（非「2/2」），对齐 CONTEXT「1~2 道」", () => {
    expect(
      enableTradingButtonLabel("builderFee", "awaitingSignature", true, ["builderFee"], i18n),
    ).toContain("1/1");
  });

  it("全缺两步序列：agent 标「1/2」、builderFee 标「2/2」；外部钱包提示在钱包确认", () => {
    expect(
      enableTradingButtonLabel("agent", "awaitingSignature", true, ["agent", "builderFee"], i18n),
    ).toContain("1/2");
    expect(
      enableTradingButtonLabel(
        "builderFee",
        "awaitingSignature",
        false,
        ["agent", "builderFee"],
        i18n,
      ),
    ).toContain("Confirm in your wallet (2/2 Approve Builder Fee)");
  });
});
