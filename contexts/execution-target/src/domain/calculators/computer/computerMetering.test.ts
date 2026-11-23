import { describe, expect, it } from "vitest";

import {
  COMPUTER_STANDARD_1_USD_PER_SECOND,
  computerRunCostUsd,
  computerRunSecondsBetween,
  computerRunSecondsTotal,
  computerSettlementSources,
  cutComputerSettlement,
  EMPTY_COMPUTER_METERING,
  noteComputerMeteringSource,
  openComputerMetering,
  settledComputerUsage,
} from "./computerMetering";

describe("standard-1 单价（ADR-0255 §2：内存 + 磁盘预留 + CPU 按 100%）", () => {
  it("每秒 = 4 GiB × 0.0000025 + 0.5 vCPU × 0.000020 + 8 GB × 0.00000007", () => {
    expect(COMPUTER_STANDARD_1_USD_PER_SECOND).toBe("0.00002056");
  });

  it("每小时 ≈ $0.074（与 ADR 成本模板一致）", () => {
    expect(computerRunCostUsd("3600")).toBe("0.074016");
  });
});

describe("computerRunCostUsd：运行秒 × 单价，十进制串进出", () => {
  it("零秒不扣", () => {
    expect(computerRunCostUsd("0")).toBe("0");
  });

  it("小数秒照算，不丢精度", () => {
    expect(computerRunCostUsd("1.5")).toBe("0.00003084");
  });

  it("长区间（30 天连续运行）不溢出、不走浮点", () => {
    expect(computerRunCostUsd("2592000")).toBe("53.29152");
  });

  it("负数 / 非数字（坏输入）按 0，不扣成负额度", () => {
    expect(computerRunCostUsd("-10")).toBe("0");
    expect(computerRunCostUsd("abc")).toBe("0");
  });
});

describe("computerRunSecondsTotal：多笔运行秒合计", () => {
  it("十进制串相加不走浮点；没有结算 = 0", () => {
    expect(computerRunSecondsTotal(["0.1", "0.2", "1380"])).toBe("1380.3");
    expect(computerRunSecondsTotal([])).toBe("0");
  });
});

describe("computerRunSecondsBetween：毫秒时刻 → 运行秒（十进制串）", () => {
  it("按毫秒精确换算", () => {
    expect(computerRunSecondsBetween(1_000, 3_250)).toBe("2.25");
  });

  it("终点不晚于起点（时钟回拨）→ 0", () => {
    expect(computerRunSecondsBetween(5_000, 5_000)).toBe("0");
    expect(computerRunSecondsBetween(5_000, 4_000)).toBe("0");
  });
});

describe("computerSettlementSources：区间的在用 Run 来源集合（ADR-0259 §8 归类的原料）", () => {
  it("去重并按固定顺序", () => {
    expect(computerSettlementSources(["routine", "user", "user"])).toEqual(["user", "routine"]);
  });

  it("纯空闲尾巴（区间里没有调用）沿用上一段的来源", () => {
    expect(computerSettlementSources([], ["routine"])).toEqual(["routine"]);
  });

  it("什么都不知道（老状态）→ 空集", () => {
    expect(computerSettlementSources([])).toEqual([]);
  });
});

describe("计量游标（每条命令结束 / 入待机切一段，ADR-0255 §2）", () => {
  const T0 = Date.parse("2026-11-10T08:00:00.000Z");

  it("没开始计费 → 不切", () => {
    const next = cutComputerSettlement(EMPTY_COMPUTER_METERING, {
      nowMs: T0,
      settlementId: "s1",
      close: false,
    });
    expect(next).toEqual(EMPTY_COMPUTER_METERING);
  });

  it("启动请求发出即开始计；已在计费时再开不挪起点", () => {
    const opened = openComputerMetering(EMPTY_COMPUTER_METERING, T0);
    expect(openComputerMetering(opened, T0 + 5_000).openSinceMs).toBe(T0);
  });

  it("命令结束切一段：起点推进到此刻继续计，带来源与结束时刻", () => {
    const opened = noteComputerMeteringSource(
      openComputerMetering(EMPTY_COMPUTER_METERING, T0),
      "user",
    );
    const next = cutComputerSettlement(opened, {
      nowMs: T0 + 12_500,
      settlementId: "s1",
      close: false,
    });
    expect(next).toEqual({
      openSinceMs: T0 + 12_500,
      sources: [],
      lastSources: ["user"],
      pending: [
        {
          settlementId: "s1",
          runSeconds: "12.5",
          sources: ["user"],
          endedAt: "2026-11-10T08:00:12.500Z",
        },
      ],
    });
  });

  it("入待机切最后一段（含空闲尾巴与 snapshot 保存）并停止计费；尾巴沿用上一段来源", () => {
    const first = cutComputerSettlement(
      noteComputerMeteringSource(openComputerMetering(EMPTY_COMPUTER_METERING, T0), "user"),
      { nowMs: T0 + 1_000, settlementId: "s1", close: false },
    );
    const closed = cutComputerSettlement(first, {
      nowMs: T0 + 304_000,
      settlementId: "s2",
      close: true,
    });
    expect(closed.openSinceMs).toBeNull();
    expect(closed.pending.map((s) => [s.settlementId, s.runSeconds, s.sources])).toEqual([
      ["s1", "1", ["user"]],
      ["s2", "303", ["user"]],
    ]);
  });

  it("0 秒的一段不排结算，但停止计费照样生效", () => {
    const opened = openComputerMetering(EMPTY_COMPUTER_METERING, T0);
    const closed = cutComputerSettlement(opened, { nowMs: T0, settlementId: "s1", close: true });
    expect(closed).toMatchObject({ openSinceMs: null, pending: [] });
  });

  it("送达即从 pending 去掉，别的留着重报", () => {
    const pending = cutComputerSettlement(
      cutComputerSettlement(openComputerMetering(EMPTY_COMPUTER_METERING, T0), {
        nowMs: T0 + 1_000,
        settlementId: "s1",
        close: false,
      }),
      { nowMs: T0 + 2_000, settlementId: "s2", close: false },
    );
    expect(settledComputerUsage(pending, "s1").pending.map((s) => s.settlementId)).toEqual(["s2"]);
  });
});
