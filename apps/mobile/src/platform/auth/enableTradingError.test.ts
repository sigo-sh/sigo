import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import { SigningPolicyRejectedError } from "@sigla/account/testing";
import { KeyVaultError } from "@sigla/wallet/testing";

import { describeEnableTradingError } from "./enableTradingError";

const i18n = setupI18n({ locale: "en-US" });

describe("describeEnableTradingError", () => {
  it("null/undefined → null（无错不显）", () => {
    expect(describeEnableTradingError(i18n, null)).toBeNull();
    expect(describeEnableTradingError(i18n, undefined)).toBeNull();
  });

  it("设备没设锁屏密码 → 金库建不了 agent key，引导先设锁屏（不误报成用户取消）", () => {
    const vault = new KeyVaultError("ERR_VAULT_DEVICE_NOT_SECURE", "device passcode is not set");
    for (const error of [vault, new Error("wrapped", { cause: vault })]) {
      const msg = describeEnableTradingError(i18n, error);
      expect(msg).toContain("screen lock");
      expect(msg).not.toContain("cancelled");
    }
  });

  it("本地钱包金库策略拒签（含 cause 链）→ 固定「被安全策略拦下、什么都没发出」，不落到按原文嗅探的分支", () => {
    // 拒因原文带 chain / deposit 字样也不能被误判成「缺网络 / 未入金」。
    const rejected = new SigningPolicyRejectedError("UnknownChain", {
      cause: new KeyVaultError(
        "ERR_VAULT_POLICY_REJECTED",
        "deposit chain rejected",
        "UnknownChain",
      ),
    });
    for (const error of [rejected, new Error("wrapped", { cause: rejected })]) {
      const msg = describeEnableTradingError(i18n, error);
      expect(msg).toContain("security policy blocked this request");
      expect(msg).not.toContain("network");
    }
  });

  it("用户拒签 → 取消提示", () => {
    expect(describeEnableTradingError(i18n, new Error("User rejected the request"))).toContain(
      "cancelled",
    );
  });

  it("must deposit → 账户未激活提示", () => {
    expect(
      describeEnableTradingError(i18n, new Error("Must deposit before performing actions")),
    ).toContain("not active");
  });

  it("builder 授权满额 → 引导先撤销旧授权，不落通用兜底", () => {
    const limit = new Error(
      "Too many builders approved. Remove a builder by calling approve with max fee of 0.",
    );
    expect(describeEnableTradingError(i18n, limit)).toContain("Revoke an approval");
  });

  it("其它错误 → 本地化通用兜底，不泄露 provider 原文", () => {
    expect(describeEnableTradingError(i18n, new Error("something odd happened"))).toBe(
      "Couldn't enable trading. Please try again.",
    );
  });

  it("深层 cause 链也遍历（不止一层）", () => {
    const deep = new Error("top", {
      cause: new Error("mid", { cause: new Error("Must deposit before performing actions") }),
    });
    expect(describeEnableTradingError(i18n, deep)).toContain("not active");
  });
});
