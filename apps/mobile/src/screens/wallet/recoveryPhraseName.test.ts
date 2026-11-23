// 助记词名展示：默认名走 i18n（Lingui 消息），自定义名原样。
import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import { localWalletViewOf } from "@sigla/wallet/testing";

import { recoveryPhraseName } from "./recoveryPhraseName";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

/** 生产同口径：默认名序号取自 wallet 读模型。 */
function phrase(name: string) {
  const { defaultNumber } = localWalletViewOf({
    kind: "seed",
    name,
    vaultId: `0x${"a".repeat(40)}` as Address,
    accounts: [],
    backup: "unbacked",
    backupUpdatedAt: undefined,
    createdAt: 0,
  });
  return { name, defaultNumber };
}

describe("recoveryPhraseName", () => {
  it("默认名「Recovery phrase N」经 i18n 渲染，编号带过去", () => {
    expect(recoveryPhraseName(i18n, phrase("Recovery phrase 3"))).toBe("Recovery phrase 3");
  });

  it("用户改过的名字原样显示", () => {
    expect(recoveryPhraseName(i18n, phrase("Savings"))).toBe("Savings");
    expect(recoveryPhraseName(i18n, phrase("Recovery phrase 2x"))).toBe("Recovery phrase 2x");
  });
});
