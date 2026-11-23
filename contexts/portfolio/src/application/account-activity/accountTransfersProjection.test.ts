import { describe, expect, it } from "vitest";

import type { PortfolioTransferActionKind } from "../../domain/PortfolioActivity";
import { projectAccountTransfers } from "./accountTransfersProjection";

function row(id: string, actionKind: PortfolioTransferActionKind) {
  return { id, actionKind };
}

const ROWS = [
  row("deposit-1", "deposit"),
  row("send-1", "transfer"),
  row("withdrawal-1", "withdrawal"),
  row("send-2", "transfer"),
];

describe("Deposits & Withdrawals 的 Action 筛选（SIGLA-833）", () => {
  it("all 原样返回全部行，不算筛空", () => {
    expect(projectAccountTransfers(ROWS, "all")).toEqual({
      visibleRows: ROWS,
      isFilteredEmpty: false,
    });
  });

  it("按动作类筛选并保持原有时间序", () => {
    expect(projectAccountTransfers(ROWS, "transfer").visibleRows.map((r) => r.id)).toEqual([
      "send-1",
      "send-2",
    ]);
    expect(projectAccountTransfers(ROWS, "deposit").visibleRows.map((r) => r.id)).toEqual([
      "deposit-1",
    ]);
  });

  it("有记录但被 Action 筛没了 → filtered-empty", () => {
    const result = projectAccountTransfers([row("send-1", "transfer")], "withdrawal");

    expect(result.visibleRows).toEqual([]);
    expect(result.isFilteredEmpty).toBe(true);
  });

  it("账户本来零记录时不算筛空——即使 Action 已设置", () => {
    expect(projectAccountTransfers([], "deposit")).toEqual({
      visibleRows: [],
      isFilteredEmpty: false,
    });
  });
});
