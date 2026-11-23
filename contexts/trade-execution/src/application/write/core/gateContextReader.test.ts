import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel/server";

import {
  DEFAULT_KILL_SWITCH,
  DEFAULT_TRADING_POLICY,
  type TradingPolicySettings,
} from "../../../domain/entities/tradingPolicy";
import { setup } from "../../../infrastructure/sqlite/__fixtures__/tradeExecutionDbHarness";
import type { HlReaders } from "../../../venues/hl/read/hlReaders";
import { readDayPnl } from "../../../venues/hl/write/core/dayPnlReader";
import { readGateContext } from "./gateContextReader";

// 闸上下文组装 seam（SIG-24）：直接测 `readGateContext`，不经写管线子类。执行账本用真仓储（node:sqlite 替身），HL 读只替身 portfolio。

const ACCOUNT = "0x00000000000000000000000000000000000000aa" as Address;
const NOW = "2026-10-24T08:00:00.000Z";

const SCOPE = {
  tainted: true,
  source: "routine" as const,
  entry: "telegram" as const,
  routine: {
    delegationActive: true,
    remainingBudgetUsd: "42",
    taskUntrusted: false,
  },
  modelOrigin: "preset" as const,
  customEndpointContext: true,
};

/** 只答 portfolio 的 HL 读：`dayPnl` = day 档首尾 PnL 差；null = 读失败。 */
function portfolioReaders(dayPnl: string | null): HlReaders {
  return {
    portfolioHistory: async () => {
      if (dayPnl === null) throw new Error("rate limited");
      return [
        {
          range: "day",
          accountValueHistory: [
            { timestamp: 1, value: "1000" },
            { timestamp: 2, value: "1000" },
          ],
          pnlHistory: [
            { timestamp: 1, value: "0" },
            { timestamp: 2, value: dayPnl },
          ],
          volumeUsdc: "0",
        },
      ];
    },
  } as unknown as HlReaders;
}

function harness(
  options: {
    readonly killSwitch?: boolean;
    readonly readers?: (network: "mainnet" | "testnet") => Promise<HlReaders>;
  } = {},
) {
  const db = setup(NOW);
  const settings: TradingPolicySettings = {
    policy: { ...DEFAULT_TRADING_POLICY, mode: "auto" },
    killSwitch: { ...DEFAULT_KILL_SWITCH, engaged: options.killSwitch ?? false },
    updatedAt: null,
  };
  const readers = vi.fn(options.readers ?? (async () => portfolioReaders("-12.5")));
  const deps = {
    settings: () => settings,
    executions: db.repos.executions,
    // HL 的日亏读口（与 `HlWritePipeline.readDayPnl` 同一条路径）
    readDayPnl: async (network: "mainnet" | "testnet", account: Address) =>
      readDayPnl(await readers(network), account),
    now: db.now,
  };
  return { db, deps, readers, settings };
}

describe("readGateContext（SIG-24）", () => {
  it("一次 settings 快照：策略原样回，kill switch 透出", async () => {
    const off = harness();
    const { policy, context } = await readGateContext(
      off.deps,
      { network: "testnet", account: ACCOUNT },
      SCOPE,
      false,
    );
    expect(policy).toEqual(off.settings.policy);
    expect(context.killSwitch).toBe(false);
    const on = harness({ killSwitch: true });
    expect(
      (await readGateContext(on.deps, { network: "testnet", account: ACCOUNT }, SCOPE, false))
        .context.killSwitch,
    ).toBe(true);
  });

  it("用量来自该网络的执行账本（只算已提交的）", async () => {
    const { db, deps } = harness();
    /** 账本登记一笔（挂在一张审批 id 下：执行账本不引用审批表）；`submit` = 置 submitted（进用量）。 */
    const ledger = (network: "testnet" | "mainnet", notionalUsd: string, submit: boolean) => {
      const approvalId = `approval-${network}-${notionalUsd}`;
      const row = db.repos.executions.register({
        clientOrderId: `0x${approvalId}`,
        approvalId,
        botId: "bot-1",
        venue: "hl",
        network,
        account: ACCOUNT,
        request: { quote: { notionalUsd } },
      })!;
      if (submit) db.repos.executions.advance(row, "submit");
    };
    ledger("testnet", "150", true);
    // 未提交的、别的网络的都不算
    ledger("testnet", "999", false);
    ledger("mainnet", "888", true);
    const { context } = await readGateContext(
      deps,
      { network: "testnet", account: ACCOUNT },
      SCOPE,
      false,
    );
    expect(context.usage).toEqual({
      dailyNotionalUsd: "150",
      dailyActions: 1,
      minuteActions: 1,
    });
  });

  it("六个 scope 字段原样透传", async () => {
    const { deps } = harness();
    const { context } = await readGateContext(
      deps,
      { network: "testnet", account: ACCOUNT },
      SCOPE,
      false,
    );
    expect({
      tainted: context.tainted,
      source: context.source,
      entry: context.entry,
      routine: context.routine,
      modelOrigin: context.modelOrigin,
      customEndpointContext: context.customEndpointContext,
    }).toEqual(SCOPE);
  });

  it("不开仓：readers 一次都不调，dayPnlUsd = null", async () => {
    const { deps, readers } = harness();
    const { context } = await readGateContext(
      deps,
      { network: "testnet", account: ACCOUNT },
      SCOPE,
      false,
    );
    expect(readers).not.toHaveBeenCalled();
    expect(context.dayPnlUsd).toBeNull();
  });

  it("开仓：按目标网络读该账户的日亏", async () => {
    const { deps, readers } = harness();
    const { context } = await readGateContext(
      deps,
      { network: "testnet", account: ACCOUNT },
      SCOPE,
      true,
    );
    expect(readers).toHaveBeenCalledWith("testnet");
    expect(context.dayPnlUsd).toBe("-12.5");
  });

  it("开仓：readers 抛错 / portfolio 抛错都得 null（闸 fail-closed）并记日志", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = harness({
      readers: async () => {
        throw new Error("no readers");
      },
    });
    expect(
      (await readGateContext(broken.deps, { network: "testnet", account: ACCOUNT }, SCOPE, true))
        .context.dayPnlUsd,
    ).toBeNull();
    const failing = harness({ readers: async () => portfolioReaders(null) });
    expect(
      (await readGateContext(failing.deps, { network: "testnet", account: ACCOUNT }, SCOPE, true))
        .context.dayPnlUsd,
    ).toBeNull();
    // portfolio 抛错由 readDayPnl 自己吞成 null，只有 readers 抛错走到这里的日志
    expect(logged).toHaveBeenCalledOnce();
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('"event":"gate_day_pnl_read_failed"'),
    );
    logged.mockRestore();
  });
});
