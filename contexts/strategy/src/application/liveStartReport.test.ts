import { describe, expect, it, vi } from "vitest";

import { START } from "./__fixtures__/deploymentHarness";
import { liveStartSetup as setup } from "./__fixtures__/liveDeploymentHarness";
import { liveStartReport } from "./deployment/live/liveStartReport";

// 开实盘流程的「检查」步（SIGLA-2053，稿 mobile-live-start step=checks）：启动前逐条给出通过 / 不通过 / 警告和稿上要的数字，
// 判定与启动共用同一份（liveStartChecks）。Bot 或账户读不到时，相关的行不出，原因单列在 problems。

const MASTER = `0x${"a".repeat(40)}`;

const statuses = (report: { readonly checks: readonly { code: string; status: string }[] }) =>
  Object.fromEntries(report.checks.map((check) => [check.code, check.status]));

async function reportOf(
  h: ReturnType<typeof setup>,
  query?: Parameters<typeof liveStartReport>[1],
) {
  const result = await liveStartReport(
    h.deps,
    query ?? { versionId: h.request.versionId, runConfigId: h.request.runConfigId },
  );
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.report;
}

describe("开实盘检查（SIGLA-2053）：SQLite + fake Bot + fake HL 账户", () => {
  it("全部通过：逐条 pass，带上回测、Bot 风控、主账户、名额的数字；资金取运行配置的初始资金", async () => {
    const h = setup();
    h.backtest();

    const report = await reportOf(h);

    expect(report.subject).toEqual({
      scriptId: h.scriptId,
      scriptName: "counting",
      versionId: h.request.versionId,
      versionNumber: 1,
      versionCreatedAt: START,
      runConfigId: h.runConfigId,
      fromDeploymentId: null,
      config: expect.objectContaining({
        coin: "BTC",
        interval: "4h",
        leverage: 1,
        initialCapital: "50000",
      }),
      maxDrawdownPct: "30",
    });
    expect(report.checks).toEqual([
      { code: "backtested", status: "pass", capital: false },
      { code: "approval_auto", status: "pass", capital: false },
      { code: "delegation_active", status: "pass", capital: false },
      { code: "bots_running", status: "pass", capital: false },
      { code: "coin_flat", status: "pass", capital: false },
      { code: "coin_free", status: "pass", capital: false },
      { code: "balance", status: "pass", capital: true },
      { code: "order_limit", status: "pass", capital: true },
      { code: "leverage_limit", status: "pass", capital: false },
      { code: "daily_limit", status: "pass", capital: true },
      { code: "deployment_slots", status: "pass", capital: false },
    ]);
    expect(report.problems).toEqual([]);
    expect(report.blocked).toBe(false);
    expect(report.failing).toEqual({ blocking: 0, capital: 0 });
    expect(report.facts).toEqual({
      backtest: expect.objectContaining({
        versionId: h.request.versionId,
        createdAt: START,
        outcome: expect.objectContaining({ status: "completed" }),
      }),
      backtestSample: { days: 0, tradeCount: 6, small: true },
      bot: {
        approvalMode: "auto",
        delegation: { status: "active", validUntil: null },
        killSwitch: false,
        maxOrderNotionalUsd: "1000000",
        maxDailyNotionalUsd: "2000000",
        maxLeverage: null,
      },
      account: {
        masterAddress: MASTER,
        network: "testnet",
        position: "0",
        openOrders: 0,
        availableUsdc: "1000000",
      },
      orderNotional: "50000",
      roundTripNotional: "100000",
      liveOnCoin: null,
      deployments: { active: 0, limit: 10 },
    });
    expect(h.gateway.requests).toEqual([]);
  });

  it("不通过的逐条标 fail：委托离到期不到 24 小时算在委托那一行，挂单算在「该币没有仓位与挂单」那一行；当日额度只是警告", async () => {
    const h = setup();
    h.gateway.state = {
      ...h.gateway.state,
      delegation: { status: "active", validUntil: START + 3_600_000 },
      policy: {
        ...h.gateway.state.policy,
        mode: "per_trade",
        killSwitch: true,
        maxOrderNotionalUsd: "49999",
        maxDailyNotionalUsd: "99999",
        maxLeverage: 0,
      },
    };
    h.accounts.state = { availableUsdc: "620", positions: [], openOrders: [{ oid: 7 }] };

    const report = await reportOf(h);

    expect(statuses(report)).toEqual({
      backtested: "fail",
      approval_auto: "fail",
      delegation_active: "fail",
      bots_running: "fail",
      coin_flat: "fail",
      coin_free: "pass",
      balance: "fail",
      order_limit: "fail",
      leverage_limit: "fail",
      daily_limit: "warn",
      deployment_slots: "pass",
    });
    expect(report.problems).toEqual([]);
    expect(report.blocked).toBe(true);
    expect(report.failing).toEqual({ blocking: 6, capital: 2 });
    expect(report.facts).toMatchObject({
      backtest: null,
      bot: { approvalMode: "per_trade", killSwitch: true, maxLeverage: 0 },
      account: { position: "0", openOrders: 1, availableUsdc: "620" },
    });
  });

  it("只有和初始资金有关的行没过（余额、单笔上限、当日额度）：不挡检查步，到设置步降资金", async () => {
    const h = setup();
    h.backtest();
    h.gateway.state.policy.maxOrderNotionalUsd = "49999";
    h.gateway.state.policy.maxDailyNotionalUsd = "99999";
    h.accounts.state = { ...h.accounts.state, availableUsdc: "620" };

    const report = await reportOf(h);

    expect(report.checks.filter((check) => check.status !== "pass")).toEqual([
      { code: "balance", status: "fail", capital: true },
      { code: "order_limit", status: "fail", capital: true },
      { code: "daily_limit", status: "warn", capital: true },
    ]);
    expect(report.blocked).toBe(false);
    expect(report.failing).toEqual({ blocking: 0, capital: 2 });
  });

  it("该币上已有别的实盘部署：那一行不通过，带上它的部署 id、策略名与版本号；占一个活跃名额", async () => {
    const h = setup();
    h.backtest();
    const started = await h.runner.startLive({ ...h.request, capital: "1000" }, "mobile");
    if (!started.ok) throw new Error(JSON.stringify(started));

    const report = await reportOf(h);

    expect(statuses(report)["coin_free"]).toBe("fail");
    expect(report.facts.liveOnCoin).toEqual({
      deploymentId: started.deployment.id,
      scriptId: h.scriptId,
      scriptName: "counting",
      versionNumber: 1,
    });
    expect(report.facts.deployments).toEqual({ active: 1, limit: 10 });
  });

  it("Bot 读不到：Bot 与主账户相关的行都不出，原因单列；主账户缺失时只是账户的行不出", async () => {
    const h = setup();
    h.backtest();
    vi.spyOn(h.gateway, "readiness").mockRejectedValueOnce(new Error("bot_unavailable"));

    const offline = await reportOf(h);

    expect(offline.checks.map((check) => check.code)).toEqual([
      "backtested",
      "coin_free",
      "deployment_slots",
    ]);
    expect(offline.problems.map((problem) => problem.code)).toEqual(["bot_unavailable"]);
    expect(offline.blocked).toBe(true);
    expect(offline.facts).toMatchObject({ bot: null, account: null });

    h.gateway.state.masterAddress = null;
    const noMaster = await reportOf(h);

    expect(noMaster.checks.map((check) => check.code)).not.toContain("coin_flat");
    expect(noMaster.checks.map((check) => check.code)).not.toContain("balance");
    expect(noMaster.checks.map((check) => check.code)).toContain("approval_auto");
    expect(noMaster.problems.map((problem) => problem.code)).toEqual(["master_address_missing"]);
    expect(h.accounts.requests).toEqual([]);
  });

  it("从模拟部署照抄：版本、运行配置、初始资金与回撤上限取那个模拟部署的；实盘部署不能当来源，找不到报错", async () => {
    const h = setup();
    h.backtest();
    const paper = await h.runner.start({
      versionId: h.request.versionId,
      runConfigId: h.runConfigId,
      capital: "1200",
      maxDrawdownPct: "25",
    });
    if (!paper.ok) throw new Error(JSON.stringify(paper));

    const report = await reportOf(h, { fromDeploymentId: paper.deployment.id });

    expect(report.subject).toMatchObject({
      fromDeploymentId: paper.deployment.id,
      versionId: h.request.versionId,
      runConfigId: h.runConfigId,
      config: { initialCapital: "1200" },
      maxDrawdownPct: "25",
    });
    expect(report.facts).toMatchObject({ orderNotional: "1200", roundTripNotional: "2400" });

    const live = await h.runner.startLive({ ...h.request, capital: "1000" }, "mobile");
    if (!live.ok) throw new Error(JSON.stringify(live));
    expect(await liveStartReport(h.deps, { fromDeploymentId: live.deployment.id })).toEqual({
      ok: false,
      error: "source_not_paper",
    });
    expect(await liveStartReport(h.deps, { fromDeploymentId: crypto.randomUUID() })).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
  });

  it("实盘开关关闭：不检查，直接 live_disabled", async () => {
    const h = setup();
    h.live.enabled = false;

    expect(
      await liveStartReport(h.deps, {
        versionId: h.request.versionId,
        runConfigId: h.request.runConfigId,
      }),
    ).toEqual({ ok: false, error: "live_disabled" });
    expect(h.accounts.requests).toEqual([]);
  });
});

describe("回测样本偏少提示（SIGLA-2271）：只提示、不挡检查步", () => {
  const DAY = 86_400_000;

  it("最近一次成功回测只覆盖 49 天、6 笔：带上天数、笔数与偏少标记；回测那一行照样通过，不挡继续", async () => {
    const h = setup();
    h.backtest({ range: { from: 0, to: 49 * DAY } });

    const report = await reportOf(h);

    expect(report.facts.backtestSample).toEqual({ days: 49, tradeCount: 6, small: true });
    expect(statuses(report)["backtested"]).toBe("pass");
    expect(report.blocked).toBe(false);
  });

  it("覆盖 120 天、40 笔：不偏少", async () => {
    const h = setup();
    h.backtest({ range: { from: 0, to: 120 * DAY }, tradeCount: 40 });

    const report = await reportOf(h);

    expect(report.facts.backtestSample).toEqual({ days: 120, tradeCount: 40, small: false });
  });

  it("没回测过：没有样本量（回测那一行不过）", async () => {
    const h = setup();

    const report = await reportOf(h);

    expect(report.facts.backtestSample).toBeNull();
    expect(statuses(report)["backtested"]).toBe("fail");
  });
});
