import {
  liveDrawdownInRange,
  type BacktestSample,
} from "../../../domain/calculators/liveStartInputs";
import { MAX_ACTIVE_DEPLOYMENTS } from "../../../domain/deployment/lifecycle";
import type { BacktestRecord } from "../../../domain/entities/strategy";
import type { LiveDelegationState } from "../../../domain/live/delegation";
import type { RunConfig } from "../../../domain/value-objects/runConfig";
import type { DeploymentDeps } from "../deps";
import {
  DEFAULT_LIVE_MAX_DRAWDOWN_PCT,
  liveQuotaReasons,
  liveStartChecks,
  resolveLiveSource,
  type LiveSourceError,
  type LiveStartReason,
  type LiveStartSource,
} from "../startLive";
import type { LiveReadiness } from "./liveTrading";

// 开实盘流程的「检查」步（SIGLA-2053，稿 mobile-live-start step=checks，spec §11.1 / §11.2）：启动前逐条给出通过 / 不通过 /
// 警告和稿上要的数字。判定与启动共用 `liveStartChecks`，检查说能开、启动就不会因同样的原因被拒。只读：不设杠杆、不建部署。

/** 检查清单的行（顺序即稿上的顺序）。一行可以对应几个拒绝原因：委托失效 / 快到期、该币有仓位 / 有挂单各合成一行。 */
export type LiveStartCheckCode =
  | "backtested"
  | "approval_auto"
  | "delegation_active"
  | "bots_running"
  | "coin_flat"
  | "coin_free"
  | "balance"
  | "order_limit"
  | "leverage_limit"
  | "daily_limit"
  | "deployment_slots";

export interface LiveStartCheck {
  readonly code: LiveStartCheckCode;
  /** `warn` 只有当日额度那一行：装不下一次开平只是提醒，不挡启动。 */
  readonly status: "pass" | "fail" | "warn";
  /** 取决于初始资金（余额、单笔上限、当日额度）：没过可以在设置步降资金解决，不挡检查步（SIGLA-2053 裁决）。 */
  readonly capital: boolean;
}

export interface LiveStartReport {
  /** 要开的东西：版本、运行配置（照抄时取模拟部署的）、回撤上限的预填值。 */
  readonly subject: {
    readonly scriptId: string;
    readonly scriptName: string;
    readonly versionId: string;
    readonly versionNumber: number;
    /** 版本保存的时刻（毫秒）。 */
    readonly versionCreatedAt: number;
    readonly runConfigId: string;
    readonly fromDeploymentId: string | null;
    readonly config: RunConfig;
    readonly maxDrawdownPct: string;
  };
  /** 读得到的行；Bot 读不到时 Bot 与主账户的行不出，主账户读不到时主账户的行不出。 */
  readonly checks: readonly LiveStartCheck[];
  /** 清单之外挡启动的原因（Bot / 主账户读不到、网络不一致、没有行情、杠杆超市场上限等），App 单独提示。 */
  readonly problems: readonly LiveStartReason[];
  /** 检查步走不下去：有清单外的原因，或有和初始资金无关的行没过。 */
  readonly blocked: boolean;
  /** 没过的行数：和初始资金无关的（要先处理）/ 取决于初始资金的（到设置步降资金）。当日额度的警告不算。 */
  readonly failing: { readonly blocking: number; readonly capital: number };
  readonly facts: {
    /** 这个版本在同币同周期上最近一次成功的回测（确认步的回测摘要也用它）。 */
    readonly backtest: BacktestRecord | null;
    /** 这次回测的数据段天数、交易笔数与「样本偏少」标记（SIGLA-2271）：偏少只提示，不挡检查步；没回测过为 null。 */
    readonly backtestSample: BacktestSample | null;
    readonly bot: {
      readonly approvalMode: LiveReadiness["policy"]["mode"];
      readonly delegation: LiveDelegationState;
      readonly killSwitch: boolean;
      readonly maxOrderNotionalUsd: string;
      readonly maxDailyNotionalUsd: string;
      readonly maxLeverage: number | null;
    } | null;
    readonly account: {
      readonly masterAddress: string;
      readonly network: "mainnet" | "testnet";
      /** 主账户在该币上的有符号仓位（多正空负，空仓 "0"）。 */
      readonly position: string;
      readonly openOrders: number;
      readonly availableUsdc: string;
    } | null;
    /** 按预填的初始资金：单笔名义 = 资金 × 杠杆，一次开平 = 两倍。 */
    readonly orderNotional: string;
    readonly roundTripNotional: string;
    /** 这个币上已有的活跃实盘部署。 */
    readonly liveOnCoin: {
      readonly deploymentId: string;
      readonly scriptId: string;
      readonly scriptName: string;
      readonly versionNumber: number;
    } | null;
    readonly deployments: { readonly active: number; readonly limit: number };
  };
}

export type LiveStartReportResult =
  | { readonly ok: true; readonly report: LiveStartReport }
  | { readonly ok: false; readonly error: "live_disabled" | "script_not_found" | LiveSourceError };

type ReasonCode = LiveStartReason["code"];

/** 每一行由哪些拒绝原因判不过；`needs` = 判这一行要读到什么。 */
const CHECK_ROWS: readonly {
  readonly code: LiveStartCheckCode;
  readonly fails: readonly ReasonCode[];
  readonly needs: "nothing" | "bot" | "account";
  readonly capital?: true;
}[] = [
  { code: "backtested", fails: ["backtest_required"], needs: "nothing" },
  { code: "approval_auto", fails: ["approval_not_auto"], needs: "bot" },
  {
    code: "delegation_active",
    fails: ["delegation_inactive", "delegation_expiring"],
    needs: "bot",
  },
  { code: "bots_running", fails: ["kill_switch"], needs: "bot" },
  { code: "coin_flat", fails: ["position_exists", "open_orders_exist"], needs: "account" },
  { code: "coin_free", fails: ["live_deployment_exists"], needs: "nothing" },
  { code: "balance", fails: ["insufficient_usdc"], needs: "account", capital: true },
  { code: "order_limit", fails: ["order_notional_exceeded"], needs: "bot", capital: true },
  { code: "leverage_limit", fails: ["leverage_exceeded"], needs: "bot" },
  // 当日额度只有警告（daily_notional_low），没有拒绝原因
  { code: "daily_limit", fails: [], needs: "bot", capital: true },
  { code: "deployment_slots", fails: ["quota_exceeded"], needs: "nothing" },
];

const LISTED = new Set<ReasonCode>(CHECK_ROWS.flatMap((row) => row.fails));

/**
 * 开实盘检查：解析来源（照抄模拟部署，或版本 + 运行配置）→ 按预填的资金与回撤上限跑一遍启动检查 → 排成清单。照抄时回撤上限取
 * 模拟部署的（不在实盘允许的 5%–90% 里就用缺省 30%）。
 */
export async function liveStartReport(
  deps: DeploymentDeps,
  query: LiveStartSource,
): Promise<LiveStartReportResult> {
  const resolved = resolveLiveSource(deps, query);
  if ("error" in resolved) return resolved;
  const live = deps.live;
  if (live?.enabled !== true) return { ok: false, error: "live_disabled" };
  if (!resolved.ok) return { ok: false, error: resolved.reason.code };
  const { source, version, stored } = resolved;
  const config = source?.config ?? stored.config;
  const paperCap = source?.maxDrawdownPct ?? null;
  const maxDrawdownPct =
    paperCap !== null && liveDrawdownInRange(paperCap) ? paperCap : DEFAULT_LIVE_MAX_DRAWDOWN_PCT;
  const checked = await liveStartChecks(deps, live, {
    versionId: version.id,
    config,
    maxDrawdownPct,
  });
  const reasons = [...liveQuotaReasons(deps), ...checked.reasons];
  const failed = new Set(reasons.map((reason) => reason.code));
  const daily = checked.warnings.some((warning) => warning.code === "daily_notional_low");
  const readable = {
    nothing: true,
    bot: checked.readiness !== null,
    account: checked.account !== null,
  };
  const checks = CHECK_ROWS.filter((row) => readable[row.needs]).map((row): LiveStartCheck => ({
    code: row.code,
    status: row.fails.some((code) => failed.has(code))
      ? "fail"
      : row.code === "daily_limit" && daily
        ? "warn"
        : "pass",
    capital: row.capital === true,
  }));
  const problems = reasons.filter((reason) => !LISTED.has(reason.code));
  const failing = {
    blocking: checks.filter((check) => check.status === "fail" && !check.capital).length,
    capital: checks.filter((check) => check.status === "fail" && check.capital).length,
  };
  const { readiness, account, liveOnCoin } = checked;
  const script = deps.repository.getScript(version.scriptId);
  if (script === null) return { ok: false, error: "script_not_found" };
  return {
    ok: true,
    report: {
      subject: {
        scriptId: version.scriptId,
        scriptName: script.name,
        versionId: version.id,
        versionNumber: version.number,
        versionCreatedAt: version.createdAt,
        runConfigId: stored.id,
        fromDeploymentId: source?.id ?? null,
        config,
        maxDrawdownPct,
      },
      checks,
      problems,
      blocked: problems.length > 0 || failing.blocking > 0,
      failing,
      facts: {
        backtest: checked.backtest,
        backtestSample: checked.backtestSample,
        bot:
          readiness === null
            ? null
            : {
                approvalMode: readiness.policy.mode,
                delegation: readiness.delegation,
                killSwitch: readiness.policy.killSwitch,
                maxOrderNotionalUsd: readiness.policy.maxOrderNotionalUsd,
                maxDailyNotionalUsd: readiness.policy.maxDailyNotionalUsd,
                maxLeverage: readiness.policy.maxLeverage,
              },
        account:
          account === null || readiness?.masterAddress == null
            ? null
            : {
                masterAddress: readiness.masterAddress,
                network: live.network,
                position: account.positions[0]?.size ?? "0",
                openOrders: account.openOrders.length,
                availableUsdc: account.availableUsdc,
              },
        orderNotional: checked.notional.orderNotional,
        roundTripNotional: checked.notional.roundTripNotional,
        liveOnCoin:
          liveOnCoin === null
            ? null
            : {
                deploymentId: liveOnCoin.id,
                scriptId: liveOnCoin.scriptId,
                scriptName: deps.repository.getScript(liveOnCoin.scriptId)?.name ?? "",
                versionNumber: deps.repository.getVersion(liveOnCoin.versionId)?.number ?? 0,
              },
        deployments: {
          active: deps.deployments.listActive().length,
          limit: MAX_ACTIVE_DEPLOYMENTS,
        },
      },
    },
  };
}
