/**
 * vault 账本 wire → D&W 行：解码只收 vault 类 delta、金额以记账 vault 为视角（官方实测
 * docs/spikes/hl-parent-vault-account-state/raw/dom3_deposits_depositors.json）、去重、按时间倒序。
 */
import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { decodeVaultLedgerUpdates } from "../infrastructure/vaultLedgerUpdateWire";
import { projectVaultLedgerUpdates } from "./vaultLedgerUpdates";

const PARENT = asAddress("0xdfc24b077bc1425ad1dea75bcb6f8158e10df303");
const COMPONENT = asAddress("0x31ca8395cf837de08b24da3f660e77761dfb974b");
const DEPOSITOR = asAddress("0x47add9000000000000000000000000000000beef");

function withdraw(time: number, vault: string, user: string) {
  return {
    time,
    hash: `0x${String(time).padStart(64, "0")}`,
    delta: {
      type: "vaultWithdraw",
      vault,
      user,
      requestedUsd: "125074.47",
      commission: "2229.287195",
      closingCost: "0.0",
      basis: "100000.0",
      netWithdrawnUsd: "122845.182805",
    },
  };
}

function project(wire: unknown) {
  const updates = decodeVaultLedgerUpdates(PARENT, wire);
  if (updates === null) throw new Error("malformed");
  return projectVaultLedgerUpdates({ rows: updates, coversFrom: null });
}

describe("projectVaultLedgerUpdates", () => {
  it("vault 视角：被提取记 −requestedUsd（官方 -125,074.47），从 Component 提回记 +netWithdrawnUsd；派发记负", () => {
    const rows = project([
      withdraw(1, PARENT, DEPOSITOR),
      withdraw(2, COMPONENT, PARENT),
      {
        time: 3,
        hash: "0x3",
        delta: { type: "vaultDistribution", vault: PARENT, usdc: "981171.0899969999" },
      },
    ]);

    expect(rows.map((row) => [row.kind, row.valueChange.toFixed()])).toEqual([
      ["vaultDistribution", "-981171.0899969999"],
      ["vaultWithdraw", "122845.182805"],
      ["vaultWithdraw", "-125074.47"],
    ]);
  });

  it("存入本 vault 记正、本 vault 存往 Component 记负；创建记正，不收创建费字段（官方 Fee 恒印 --，SIGLA-1309）", () => {
    const rows = project([
      {
        time: 1,
        hash: "0x1",
        delta: { type: "vaultCreate", vault: PARENT, usdc: "290000.0", fee: "10000.0" },
      },
      { time: 2, hash: "0x2", delta: { type: "vaultDeposit", vault: PARENT, usdc: "14.303909" } },
      {
        time: 3,
        hash: "0x3",
        delta: { type: "vaultDeposit", vault: COMPONENT, usdc: "30085.29137" },
      },
    ]);

    expect(rows.map((row) => [row.kind, row.valueChange.toFixed()])).toEqual([
      ["vaultDeposit", "-30085.29137"],
      ["vaultDeposit", "14.303909"],
      ["vaultCreate", "290000"],
    ]);
    expect(rows.every((row) => !("fee" in row))).toBe(true);
  });

  it("非 vault 类 / 缺字段条目跳过；翻页重叠的同一条去重；整份不成形返回 null", () => {
    const deposit = {
      time: 5,
      hash: "0x5",
      delta: { type: "vaultDeposit", vault: PARENT, usdc: "1" },
    };
    const rows = project([
      deposit,
      deposit,
      { time: 6, hash: "0x6", delta: { type: "deposit", usdc: "5.0" } },
      { time: 7, hash: "0x7", delta: { type: "vaultDeposit", vault: PARENT } },
    ]);

    expect(rows).toHaveLength(1);
    expect(decodeVaultLedgerUpdates(PARENT, { error: "x" })).toBeNull();
  });
});
