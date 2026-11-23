// 已保存账户列表规则里的可见性部分（隐藏账户，ADR-0182 决策 4）：纯函数，断言出参状态。
// 其余列表规则（去重 / 上限 / 落位 / 改名）经注册表与切换命令的整机测试覆盖。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { AccountSource } from "./accountSource";
import {
  addSavedAccount,
  hideSavedAccount,
  normalizeSavedAccounts,
  removeSavedAccounts,
  visibleSavedAccounts,
  type SavedAccount,
  type SavedAccounts,
} from "./savedAccount";

function address(n: number): Address {
  return `0x${n.toString(16).padStart(40, "0")}` as Address;
}

const VAULT = address(0xf0);
const seed = (index: number): AccountSource => ({ kind: "localSeed", vaultId: VAULT, index });
const IMPORTED: AccountSource = { kind: "importedKey", vaultId: address(0xf1) };

function account(
  n: number,
  source: AccountSource,
  lastUsedAt: number,
  hidden = false,
): SavedAccount {
  return { address: address(n), source, nickname: undefined, addedAt: n, lastUsedAt, hidden };
}

function list(accounts: SavedAccount[], active: number | undefined): SavedAccounts {
  return { accounts, activeAddress: active === undefined ? undefined : address(active) };
}

describe("hideSavedAccount", () => {
  it("隐藏非活跃派生账户：只翻可见性，活跃指针不动", () => {
    const state = list([account(1, seed(0), 5), account(2, seed(1), 9)], 2);

    const result = hideSavedAccount(state, address(1));

    expect(result.outcome).toBe("hidden");
    expect(result.state.accounts.map((a) => a.hidden)).toEqual([true, false]);
    expect(result.state.activeAddress).toBe(address(2));
  });

  it("隐藏活跃账户 ⇒ 落到最近使用的另一个可见账户，跳过更近使用的隐藏账户", () => {
    const state = list(
      [account(1, IMPORTED, 1), account(2, seed(0), 8, true), account(3, seed(1), 9)],
      3,
    );

    const result = hideSavedAccount(state, address(3));

    expect(result.outcome).toBe("hidden");
    expect(result.state.activeAddress).toBe(address(1));
  });

  it("最后一个可见账户 / 非派生 / 已隐藏 / 不在列表 ⇒ 拒绝，同一引用原样返回", () => {
    const state = list(
      [account(1, seed(0), 1, true), account(2, seed(1), 2), account(3, IMPORTED, 0, false)],
      2,
    );
    const onlyOne = list([account(1, seed(0), 1, true), account(2, seed(1), 2)], 2);

    expect(hideSavedAccount(onlyOne, address(2))).toEqual({
      outcome: "lastVisibleAccount",
      state: onlyOne,
    });
    expect(hideSavedAccount(state, address(3))).toEqual({ outcome: "notHideable", state });
    expect(
      hideSavedAccount(list([account(4, IMPORTED, 0), account(2, seed(1), 2)], 2), address(4))
        .outcome,
    ).toBe("notHideable");
    expect(hideSavedAccount(state, address(1))).toEqual({ outcome: "alreadyHidden", state });
    expect(hideSavedAccount(state, address(9))).toEqual({ outcome: "unknownAccount", state });
  });
});

describe("可见性不变量", () => {
  it("visibleSavedAccounts 去掉隐藏账户、保持加入顺序（切换页列表与资产汇总的口径）", () => {
    const accounts = [
      account(1, seed(0), 1),
      account(2, seed(1), 2, true),
      account(3, IMPORTED, 3),
    ];

    expect(visibleSavedAccounts(accounts).map((a) => a.address)).toEqual([address(1), address(3)]);
  });

  it("删除活跃账户 ⇒ 落位跳过隐藏账户", () => {
    const state = list(
      [account(1, IMPORTED, 1), account(2, seed(0), 8, true), account(3, IMPORTED, 9)],
      3,
    );

    expect(removeSavedAccounts(state, [address(3)]).activeAddress).toBe(address(1));
  });

  it("删到只剩隐藏账户 ⇒ 取消隐藏最近使用的那个并落到它上面", () => {
    const state = list(
      [account(1, seed(0), 3, true), account(2, seed(1), 8, true), account(3, IMPORTED, 9)],
      3,
    );

    const next = removeSavedAccounts(state, [address(3)]);

    expect(next.activeAddress).toBe(address(2));
    expect(next.accounts.map((a) => a.hidden)).toEqual([true, false]);
  });

  it("落盘读回活跃指针指向隐藏账户 ⇒ normalize 落到可见账户；已满足时原样返回", () => {
    const broken = list([account(1, seed(0), 1), account(2, seed(1), 9, true)], 2);
    const healthy = list([account(1, seed(0), 1), account(2, seed(1), 9, true)], 1);

    expect(normalizeSavedAccounts(broken).activeAddress).toBe(address(1));
    expect(normalizeSavedAccounts(healthy)).toBe(healthy);
  });

  it("再添加一个已隐藏的账户（重新导入同一粒助记词）⇒ 取消隐藏并切过去", () => {
    const state = list([account(1, seed(0), 1, true), account(2, seed(1), 2)], 2);

    const result = addSavedAccount(state, { address: address(1), source: seed(0) }, 10);

    expect(result.outcome).toBe("existing");
    expect(result.state.activeAddress).toBe(address(1));
    expect(result.state.accounts[0]?.hidden).toBe(false);
  });

  it("新加入的账户默认可见", () => {
    const result = addSavedAccount(
      list([], undefined),
      { address: address(1), source: IMPORTED },
      1,
    );

    expect(result.state.accounts[0]?.hidden).toBe(false);
  });
});
