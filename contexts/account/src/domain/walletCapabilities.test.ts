/**
 * 能力谓词对全部 `custody` 取值的**取值表**（#107 AC；ADR-0177 值域 local，ADR-0207 扩 phone）。
 * 谓词是判别式的唯一读法 ⇒ 这张表就是「加一种钱包时要重看的那张表」。
 */
import { describe, expect, it } from "vitest";

import {
  approvesOnPhone,
  canExportPrivateKey,
  canSignAccountModeChange,
  canSignOnChainTransactions,
  canSignStakingActions,
  canSpendOutsideApp,
  needsChainSwitch,
  signerProvesPresence,
  signsSilently,
  type WalletCustody,
} from "./walletCapabilities";

interface CapabilityRow {
  readonly signsSilently: boolean;
  readonly needsChainSwitch: boolean;
  readonly canExportPrivateKey: boolean;
  readonly canSpendOutsideApp: boolean;
  readonly signerProvesPresence: boolean;
  readonly approvesOnPhone: boolean;
  readonly canSignOnChainTransactions: boolean;
  readonly canSignStakingActions: boolean;
  readonly canSignAccountModeChange: boolean;
}

/**
 * 🔴 穷尽性交给 **tsc**（`Record<WalletCustody, …>`）：`WalletCustody` 加一个取值，本表**编译红**。
 * 不写「断言值域 = ['local','phone']」那种运行期闸——那是拿常量钉自己，加值照样绿。
 */
const TABLE: Record<WalletCustody, CapabilityRow> = {
  local: {
    signsSilently: true,
    needsChainSwitch: false,
    canExportPrivateKey: true,
    canSpendOutsideApp: false,
    signerProvesPresence: true,
    approvesOnPhone: false,
    canSignOnChainTransactions: true,
    canSignStakingActions: true,
    canSignAccountModeChange: true,
  },
  phone: {
    signsSilently: false,
    needsChainSwitch: false,
    canExportPrivateKey: false,
    canSpendOutsideApp: false,
    signerProvesPresence: true,
    approvesOnPhone: true,
    canSignOnChainTransactions: false,
    canSignStakingActions: false,
    canSignAccountModeChange: false,
  },
};

describe("walletCapabilities（custody → 能力取值表）", () => {
  it.each(Object.entries(TABLE))("custody=%s", (custody, row) => {
    const wallet = { custody: custody as WalletCustody };
    expect(signsSilently(wallet)).toBe(row.signsSilently);
    expect(needsChainSwitch(wallet)).toBe(row.needsChainSwitch);
    expect(canExportPrivateKey(wallet)).toBe(row.canExportPrivateKey);
    expect(canSpendOutsideApp(wallet)).toBe(row.canSpendOutsideApp);
    expect(signerProvesPresence(wallet)).toBe(row.signerProvesPresence);
    expect(approvesOnPhone(wallet)).toBe(row.approvesOnPhone);
    expect(canSignOnChainTransactions(wallet)).toBe(row.canSignOnChainTransactions);
    expect(canSignStakingActions(wallet)).toBe(row.canSignStakingActions);
    expect(canSignAccountModeChange(wallet)).toBe(row.canSignAccountModeChange);
  });
});
