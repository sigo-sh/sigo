import { FUNDING_WAIT_MS } from "../../domain/deployment/schedule";
import { intrabarSettled } from "../../domain/deployment/transitions";
import { intrabarStep, type IntrabarBand, type IntrabarInput } from "../../domain/engine/intrabar";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import type { IntrabarCheckRequest, IntrabarCheckResult } from "../archive/ports";
import { loadDeployment, reportDeployments, saveAndNotify, type DeploymentDeps } from "./deps";

// 模拟部署的盘中检查在所有者 DO 一侧（spec §5「盘中止损检查」，SIGLA-1878）：采集 DO 把碰到触发区间的部署连同那根开盘
// 以来的 1m 送来，这里用引擎（`intrabarStep`）在触发的那一分钟按触发价成交、落库、推送。只走账本，不跑脚本、不进沙箱。
// - 资金费按归档覆盖范围判断收录没有：触发之前有个整点还没收录就先不成交（不答，下一分钟还在区间里会再被唤醒），过了那个
//   整点 30 分钟还没有就不收付它，照常成交（同收盘推进的口径）。
// - 不是正在走的那一根（游标已前移 / 还落后）、部署不在了或已停：答 null，采集 DO 删掉这条监视，所有者另报新的。

/** 这个部署这次的答复：`waiting` = 不答（在等资金费，或没有分钟 / 行情）。 */
type CheckAnswer =
  | { readonly kind: "answer"; readonly band: IntrabarBand | null; readonly exited: boolean }
  | { readonly kind: "waiting" };

const DROP: CheckAnswer = { kind: "answer", band: null, exited: false };
const WAITING: CheckAnswer = { kind: "waiting" };

async function checkDeployment(
  deps: DeploymentDeps,
  deploymentId: string,
  from: number,
  minutesByCoin: Readonly<Record<string, readonly ArchiveCandle[]>>,
): Promise<CheckAnswer> {
  const loaded = loadDeployment(deps, deploymentId);
  if (
    loaded === null ||
    loaded.deployment.status === "stopped" ||
    loaded.deployment.mode === "live"
  )
    return DROP;
  const { deployment, snapshot } = loaded;
  const { config } = deployment;
  if (deployment.cursor + TIMEFRAME_MS[config.interval] !== from) return DROP;
  const minutes = minutesByCoin[config.coin] ?? [];
  const last = minutes.at(-1);
  if (last === undefined) return WAITING;
  const [market, coverage, funding] = await Promise.all([
    deps.archive.market(config.coin),
    deps.coverage.market(config.coin),
    deps.archive.funding(config.coin, from, last.time + TIMEFRAME_MS["1h"]),
  ]);
  if (market === null) return WAITING;
  const fundingThrough = coverage?.funding?.to ?? null;
  const input: IntrabarInput = {
    config,
    market: market.value,
    snapshot,
    barTime: from,
    minutes,
    funding: funding.rows.filter((rate) => fundingThrough !== null && rate.time < fundingThrough),
    missingFunding: "wait",
    stopOnLiquidation: true,
  };
  let outcome = intrabarStep(input);
  if (outcome.kind === "funding_pending" && deps.now() >= outcome.hour + FUNDING_WAIT_MS) {
    outcome = intrabarStep({ ...input, missingFunding: "skip" });
  }
  switch (outcome.kind) {
    case "none":
      return { kind: "answer", band: outcome.band, exited: false };
    case "funding_pending":
      return WAITING;
    case "exited":
      saveAndNotify(deps, intrabarSettled(deployment, outcome, market.value));
      return { kind: "answer", band: outcome.band ?? null, exited: true };
  }
}

/** 采集 DO 唤醒：逐个检查碰到区间的部署；有成交就把名下部署的情况重报一次。 */
export async function checkIntrabar(
  deps: DeploymentDeps,
  request: IntrabarCheckRequest,
): Promise<IntrabarCheckResult> {
  const resolved: IntrabarCheckResult["resolved"][number][] = [];
  let exited = false;
  for (const { deploymentId, from } of request.watches) {
    const answer = await checkDeployment(deps, deploymentId, from, request.minutes);
    if (answer.kind === "waiting") continue;
    resolved.push({ deploymentId, from, band: answer.band });
    exited ||= answer.exited;
  }
  if (exited) await reportDeployments(deps);
  return { resolved };
}
