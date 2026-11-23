import { describe, expect, it } from "vitest";

import type { VaultFollowerState } from "../domain/Vault";
import {
  formatVaultDepositor,
  formatVaultDepositorUsd,
  projectVaultDepositors,
  vaultDepositorCountLabel,
} from "./vaultDepositors";

function follower(user: string, vaultEquityUsd: string): VaultFollowerState {
  return {
    user,
    vaultEquityUsd,
    pnlUsd: "0",
    allTimePnlUsd: "0",
    daysFollowing: 1,
    vaultEntryTime: 1,
    lockupUntil: 1,
  };
}

describe("projectVaultDepositors", () => {
  it("按 Vault Amount 降序（BigNumber 比较，不按字典序），Leader 行原样参与排序", () => {
    const view = projectVaultDepositors([
      follower("0xa", "9.5"),
      follower("Leader", "361791.55"),
      follower("0xb", "16601527.05"),
      follower("0xc", "100000000000000000000.000000000000000001"),
    ]);

    expect(view.rows.map((row) => row.user)).toEqual(["0xc", "0xb", "Leader", "0xa"]);
    expect(view.countLabel).toBe("4");
  });

  it("同额保持 API 原序", () => {
    const view = projectVaultDepositors([follower("0xa", "1"), follower("0xb", "1")]);

    expect(view.rows.map((row) => row.user)).toEqual(["0xa", "0xb"]);
  });

  it("HL 给满 100 条时截到 100 行、计数 100+（与行同源）", () => {
    const followers = Array.from({ length: 101 }, (_, index) =>
      follower(`0x${String(index)}`, String(index)),
    );

    const view = projectVaultDepositors(followers);

    expect(view.rows).toHaveLength(100);
    expect(view.rows[0]?.user).toBe("0x100");
    expect(view.countLabel).toBe("100+");
  });
});

describe("vaultDepositorCountLabel", () => {
  it("未达上限印精确值，达到上限印 100+", () => {
    expect(vaultDepositorCountLabel(0)).toBe("0");
    expect(vaultDepositorCountLabel(99)).toBe("99");
    expect(vaultDepositorCountLabel(100)).toBe("100+");
  });
});

describe("Depositors 单元格格式（官方实测）", () => {
  it("USD：负号在 $ 前、正值不带 +、极小负值印 -$0.00", () => {
    expect(formatVaultDepositorUsd("16601527.054")).toBe("$16,601,527.05");
    expect(formatVaultDepositorUsd("-0.19")).toBe("-$0.19");
    expect(formatVaultDepositorUsd("-0.001")).toBe("-$0.00");
    expect(formatVaultDepositorUsd("0")).toBe("$0.00");
  });

  it("Depositor：0x8350...2855（ASCII 三点），Leader 原样", () => {
    expect(formatVaultDepositor("0x8350aa00000000000000000000000000000a2855")).toBe(
      "0x8350...2855",
    );
    expect(formatVaultDepositor("Leader")).toBe("Leader");
  });
});
