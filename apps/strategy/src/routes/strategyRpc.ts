import { WorkerEntrypoint } from "cloudflare:workers";
import { z } from "zod";

import { parseRpcInput, type RpcContract, type RpcInput } from "@sigla/contract-kit";
import type { TraceCarrier, TracedRpc } from "@sigla/observability";
import { withRpcSpan } from "@sigla/observability/cloudflare";
import { strategyRpcContract, type StrategyRpcContractDescriptor } from "@sigla/strategy/contract";
import {
  BotIdSchema,
  CustomObservationRequestSchema,
  parseWireRequest,
  SaveCustomObservationRequestSchema,
  SaveScriptVersionRequestSchema,
  ScriptBacktestRequestSchema,
  ScriptDeploymentRequestSchema,
  STRATEGY_GUIDE,
  StrategyRpcAccountReadBusyError,
  UpdateStrategyObservationsRequestSchema,
  type CheckScriptDeploymentResult,
  type CheckScriptLiveDeploymentResult,
  type CustomObservationListItem,
  type CustomObservationResult,
  type DeploymentActionResult,
  type DeploymentPreviewResult,
  type InvalidStrategyRequest,
  type LiveKillSwitchPauseResult,
  type LiveStopPosition,
  type LiveStopResult,
  type SaveCustomObservationResult,
  type SaveScriptVersionResult,
  type ScriptBacktestResult,
  type StartLiveDeploymentResult,
  type StartScriptDeploymentResult,
  type StopDeploymentResult,
  type StrategyGuide,
  type StrategyOverviewItem,
  type StrategyOverviewResult,
  type StrategySessionClient,
  type SwitchVersionResult,
  type UpdateStrategyObservationsResult,
} from "@sigla/strategy/server";

import type { Env } from "../bindings";

// 命名 RPC 入口 `StrategyRpc`（SIGLA-1876，ADR-0231 §2）：apps/bot 的 strategy tool 经 service binding 代所有者读写策略。
// 命名入口只对同账户的 service binding 可达、不对公网（App / Web 走 HTTP 路由与会话门）；所有者身份由调用方给（它自己验过
// 会话），这里只校验形状、按所有者分派到 StrategyOwner DO——不同所有者的数据天然互不可读。线上契约 `strategyRpcContract` 住
// `@sigla/strategy/contract`（ADR-0319：对象入参、宽进）：请求体先按契约形状剥掉本版不认识的字段，再按领域 schema 校验，
// 对不上回 `invalid_request`，不抛（调用方与本 Worker 独立发版）。实盘部署（SIGLA-2056）的入口与模拟分开：互相碰不到对方的部署。

type Descriptor = StrategyRpcContractDescriptor;
type In<K extends keyof Descriptor["methods"]> = RpcInput<Descriptor, K>;

/** users 的 user_id（= StrategyOwner DO 名）：只放行 UUID 形状，别的一律拒绝，不为它建 DO。 */
const OwnerIdSchema = z.uuid();

const IdSchema = z.uuid();
const isId = (value: string) => IdSchema.safeParse(value).success;
const wire = strategyRpcContract.methods;

const DEPLOYMENT_NOT_FOUND = { ok: false, error: "deployment_not_found" } as const;
const VERSION_NOT_FOUND = { ok: false, error: "version_not_found" } as const;

// 末位参数是调用方的 `TraceCarrier`（ADR-0317 §4，SIG-56）：方法体在它的 trace 下开 span，`TracedRpc` 在 tsc 层面拦住漏掉的方法。
export class StrategyRpc
  extends WorkerEntrypoint<Env>
  implements RpcContract<Descriptor>, TracedRpc<StrategyRpc>
{
  guide(_input: In<"guide">, trace: TraceCarrier): Promise<StrategyGuide> {
    return withRpcSpan(trace, "StrategyRpc.guide", () => Promise.resolve(STRATEGY_GUIDE));
  }

  listStrategies(
    input: In<"listStrategies">,
    trace: TraceCarrier,
  ): Promise<StrategyOverviewItem[]> {
    return withRpcSpan(
      trace,
      "StrategyRpc.listStrategies",
      async (): Promise<StrategyOverviewItem[]> => {
        const owner = this.owner(input);
        const parsed = wire.listStrategies.input.safeParse(input);
        // 筛选形状不对 / Bot id 形状不对 = 没有归属它的策略（同 HTTP），不抛
        if (!parsed.success) return [];
        const filter = parsed.data.filter ?? {};
        if (filter.botId !== undefined && !BotIdSchema.safeParse(filter.botId).success) return [];
        return owner.strategyOverviews(filter.botId === undefined ? {} : { botId: filter.botId });
      },
    );
  }

  getStrategy(input: In<"getStrategy">, trace: TraceCarrier): Promise<StrategyOverviewResult> {
    return withRpcSpan(
      trace,
      "StrategyRpc.getStrategy",
      async (): Promise<StrategyOverviewResult> => {
        const owner = this.owner(input);
        const { request } = parseRpcInput(strategyRpcContract, "getStrategy", input);
        // id 不合形状 = 不存在（同 HTTP 路由的 `idParam`）。
        if (!IdSchema.safeParse(request.scriptId).success) {
          return { ok: false, error: "script_not_found" };
        }
        const { versionId } = request;
        if (versionId !== undefined && !IdSchema.safeParse(versionId).success) {
          return { ok: false, error: "version_not_found" };
        }
        return owner.strategyOverview({ scriptId: request.scriptId, versionId });
      },
    );
  }

  saveStrategyVersion(
    input: In<"saveStrategyVersion">,
    trace: TraceCarrier,
  ): Promise<SaveScriptVersionResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.saveStrategyVersion",
      async (): Promise<SaveScriptVersionResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = parseWireRequest(
          wire.saveStrategyVersion.input.shape.request,
          SaveScriptVersionRequestSchema,
          input.request,
        );
        return parsed.ok ? owner.saveScriptVersion(parsed.data) : parsed;
      },
    );
  }

  runStrategyBacktest(
    input: In<"runStrategyBacktest">,
    trace: TraceCarrier,
  ): Promise<ScriptBacktestResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.runStrategyBacktest",
      async (): Promise<ScriptBacktestResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = parseWireRequest(
          wire.runStrategyBacktest.input.shape.request,
          ScriptBacktestRequestSchema,
          input.request,
        );
        return parsed.ok ? owner.runScriptBacktest(parsed.data) : parsed;
      },
    );
  }

  // —— 观察点库（SIG-202）——

  listCustomObservations(
    input: In<"listCustomObservations">,
    trace: TraceCarrier,
  ): Promise<CustomObservationListItem[]> {
    return withRpcSpan(trace, "StrategyRpc.listCustomObservations", async () =>
      this.owner(input).listCustomObservations(),
    );
  }

  getCustomObservation(
    input: In<"getCustomObservation">,
    trace: TraceCarrier,
  ): Promise<CustomObservationResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.getCustomObservation",
      async (): Promise<CustomObservationResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = parseWireRequest(
          wire.getCustomObservation.input.shape.request,
          CustomObservationRequestSchema,
          input.request,
        );
        return parsed.ok ? owner.getCustomObservation(parsed.data) : parsed;
      },
    );
  }

  saveCustomObservation(
    input: In<"saveCustomObservation">,
    trace: TraceCarrier,
  ): Promise<SaveCustomObservationResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.saveCustomObservation",
      async (): Promise<SaveCustomObservationResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = parseWireRequest(
          wire.saveCustomObservation.input.shape.request,
          SaveCustomObservationRequestSchema,
          input.request,
        );
        return parsed.ok ? owner.saveCustomObservation(parsed.data) : parsed;
      },
    );
  }

  updateStrategyObservations(
    input: In<"updateStrategyObservations">,
    trace: TraceCarrier,
  ): Promise<UpdateStrategyObservationsResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.updateStrategyObservations",
      async (): Promise<UpdateStrategyObservationsResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = parseWireRequest(
          wire.updateStrategyObservations.input.shape.request,
          UpdateStrategyObservationsRequestSchema,
          input.request,
        );
        return parsed.ok ? owner.updateStrategyObservations(parsed.data) : parsed;
      },
    );
  }

  // —— 模拟部署（SIGLA-1880）：id 不合形状 = 不存在（同 `getStrategy`）——

  checkPaperDeployment(
    input: In<"checkPaperDeployment">,
    trace: TraceCarrier,
  ): Promise<CheckScriptDeploymentResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.checkPaperDeployment",
      async (): Promise<CheckScriptDeploymentResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = this.deploymentRequest("checkPaperDeployment", input.request);
        return parsed.ok ? owner.checkScriptDeployment(parsed.data) : parsed;
      },
    );
  }

  getPaperDeployment(
    input: In<"getPaperDeployment">,
    trace: TraceCarrier,
  ): Promise<DeploymentPreviewResult> {
    return withRpcSpan(
      trace,
      "StrategyRpc.getPaperDeployment",
      async (): Promise<DeploymentPreviewResult> => {
        const owner = this.owner(input);
        const { request } = parseRpcInput(strategyRpcContract, "getPaperDeployment", input);
        if (!isId(request.deploymentId)) return DEPLOYMENT_NOT_FOUND;
        const { versionId } = request;
        if (versionId !== undefined && !isId(versionId)) return VERSION_NOT_FOUND;
        return owner.deploymentPreview({ deploymentId: request.deploymentId, versionId });
      },
    );
  }

  startPaperDeployment(
    input: In<"startPaperDeployment">,
    trace: TraceCarrier,
  ): Promise<StartScriptDeploymentResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.startPaperDeployment",
      async (): Promise<StartScriptDeploymentResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = this.deploymentRequest("startPaperDeployment", input.request);
        return parsed.ok ? owner.startScriptDeployment(parsed.data) : parsed;
      },
    );
  }

  pausePaperDeployment(
    input: In<"pausePaperDeployment">,
    trace: TraceCarrier,
  ): Promise<DeploymentActionResult> {
    return withRpcSpan(
      trace,
      "StrategyRpc.pausePaperDeployment",
      async (): Promise<DeploymentActionResult> => {
        const owner = this.owner(input);
        const { deploymentId } = parseRpcInput(strategyRpcContract, "pausePaperDeployment", input);
        if (!isId(deploymentId) || !(await owner.deploymentPreview({ deploymentId })).ok)
          return DEPLOYMENT_NOT_FOUND;
        return owner.pauseDeployment(deploymentId);
      },
    );
  }

  stopPaperDeployment(
    input: In<"stopPaperDeployment">,
    trace: TraceCarrier,
  ): Promise<StopDeploymentResult> {
    return withRpcSpan(
      trace,
      "StrategyRpc.stopPaperDeployment",
      async (): Promise<StopDeploymentResult> => {
        const owner = this.owner(input);
        const { deploymentId } = parseRpcInput(strategyRpcContract, "stopPaperDeployment", input);
        if (!isId(deploymentId) || !(await owner.deploymentPreview({ deploymentId })).ok)
          return DEPLOYMENT_NOT_FOUND;
        // 只到得了模拟部署（上面的预览只认模拟），不会有实盘的 close_failed / cancel_failed；这里只为收窄类型
        const result = await owner.stopDeployment(deploymentId);
        if (result.ok || result.error === "deployment_not_found" || result.error === "no_price")
          return result;
        return DEPLOYMENT_NOT_FOUND;
      },
    );
  }

  switchDeploymentVersion(
    input: In<"switchDeploymentVersion">,
    trace: TraceCarrier,
  ): Promise<SwitchVersionResult> {
    return withRpcSpan(
      trace,
      "StrategyRpc.switchDeploymentVersion",
      async (): Promise<SwitchVersionResult> => {
        const owner = this.owner(input);
        const { request } = parseRpcInput(strategyRpcContract, "switchDeploymentVersion", input);
        if (!isId(request.deploymentId)) return DEPLOYMENT_NOT_FOUND;
        if (!isId(request.versionId)) return VERSION_NOT_FOUND;
        if (!(await owner.deploymentPreview({ deploymentId: request.deploymentId })).ok)
          return DEPLOYMENT_NOT_FOUND;
        const result = await owner.switchDeploymentVersion(request.deploymentId, request.versionId);
        // 同上：模拟部署不会有 phone_only
        return !result.ok && result.error === "phone_only" ? DEPLOYMENT_NOT_FOUND : result;
      },
    );
  }

  // —— 实盘部署（SIGLA-2056）：启动只认手机（`client` = 批准确认卡的那一端，由 Bot 给）；实盘入口只认实盘部署 ——

  checkLiveDeployment(
    input: In<"checkLiveDeployment">,
    trace: TraceCarrier,
  ): Promise<CheckScriptLiveDeploymentResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.checkLiveDeployment",
      async (): Promise<CheckScriptLiveDeploymentResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = this.deploymentRequest("checkLiveDeployment", input.request);
        return parsed.ok ? owner.checkScriptLiveDeployment(parsed.data) : parsed;
      },
    );
  }

  getLiveDeployment(
    input: In<"getLiveDeployment">,
    trace: TraceCarrier,
  ): Promise<DeploymentPreviewResult> {
    return withRpcSpan(
      trace,
      "StrategyRpc.getLiveDeployment",
      async (): Promise<DeploymentPreviewResult> => {
        const owner = this.owner(input);
        const { request } = parseRpcInput(strategyRpcContract, "getLiveDeployment", input);
        if (!isId(request.deploymentId)) return DEPLOYMENT_NOT_FOUND;
        return owner.deploymentPreview({ deploymentId: request.deploymentId }, "live");
      },
    );
  }

  startLiveDeployment(
    input: In<"startLiveDeployment">,
    trace: TraceCarrier,
  ): Promise<StartLiveDeploymentResult | InvalidStrategyRequest> {
    return withRpcSpan(
      trace,
      "StrategyRpc.startLiveDeployment",
      async (): Promise<StartLiveDeploymentResult | InvalidStrategyRequest> => {
        const owner = this.owner(input);
        const parsed = this.deploymentRequest("startLiveDeployment", input.request);
        if (!parsed.ok) return parsed;
        // 授权 id 只认 UUID 形状（SIG-90）；批准本身由交易执行环境结算（只认手机），首笔写时它核对授权。旧版 bot 只带 `client`、
        // 不带授权：按入参不合规回
        const { grantId } = input;
        if (grantId === undefined || !z.uuid().safeParse(grantId).success) {
          return { ok: false, error: "invalid_request", message: "grantId must be a UUID" };
        }
        return owner.startScriptLiveDeployment(parsed.data, { via: "grant", grantId });
      },
    );
  }

  pauseLiveDeployment(
    input: In<"pauseLiveDeployment">,
    trace: TraceCarrier,
  ): Promise<DeploymentActionResult> {
    return withRpcSpan(
      trace,
      "StrategyRpc.pauseLiveDeployment",
      async (): Promise<DeploymentActionResult> => {
        const owner = this.owner(input);
        const { deploymentId } = parseRpcInput(strategyRpcContract, "pauseLiveDeployment", input);
        if (!(await this.isLive(owner, deploymentId))) return DEPLOYMENT_NOT_FOUND;
        return owner.pauseDeployment(deploymentId);
      },
    );
  }

  /**
   * 旧版 bot 的 kill switch 直连通知（SIG-90 起改由交易执行环境的事件 Queue 投递）：发布交替期仍照办（暂停幂等），所有 bot 都发新版后可删。
   */
  killSwitchEngaged(
    input: In<"killSwitchEngaged">,
    trace: TraceCarrier,
  ): Promise<LiveKillSwitchPauseResult> {
    return withRpcSpan(
      trace,
      "StrategyRpc.killSwitchEngaged",
      async (): Promise<LiveKillSwitchPauseResult> => {
        const owner = this.owner(input);
        return owner.pauseLiveForKillSwitch();
      },
    );
  }

  stopLiveDeployment(
    input: In<"stopLiveDeployment">,
    trace: TraceCarrier,
  ): Promise<LiveStopResult | typeof DEPLOYMENT_NOT_FOUND> {
    return withRpcSpan(
      trace,
      "StrategyRpc.stopLiveDeployment",
      async (): Promise<LiveStopResult | typeof DEPLOYMENT_NOT_FOUND> => {
        const owner = this.owner(input);
        const { deploymentId, position } = parseRpcInput(
          strategyRpcContract,
          "stopLiveDeployment",
          input,
        );
        if (!(await this.isLive(owner, deploymentId))) return DEPLOYMENT_NOT_FOUND;
        const result = await owner.stopDeployment(
          deploymentId,
          position === "keep" ? "keep" : "close",
        );
        if (result.ok || result.error === "close_failed" || result.error === "cancel_failed")
          return result;
        if (result.error === "account_read_busy") {
          console.warn(
            JSON.stringify({ event: "strategy_account_read_busy", retryAfter: result.retryAfter }),
          );
          throw new StrategyRpcAccountReadBusyError(result.retryAfter);
        }
        // 实盘没有模拟停止的 no_price。
        return DEPLOYMENT_NOT_FOUND;
      },
    );
  }

  /** 部署请求（模拟 / 实盘共用一份形状）：契约形状 → 领域规则。 */
  private deploymentRequest(
    method:
      | "checkPaperDeployment"
      | "startPaperDeployment"
      | "checkLiveDeployment"
      | "startLiveDeployment",
    request: unknown,
  ) {
    return parseWireRequest(
      wire[method].input.shape.request,
      ScriptDeploymentRequestSchema,
      request,
    );
  }

  /** id 合形状、且是本所有者的实盘部署。 */
  private async isLive(
    owner: ReturnType<StrategyRpc["owner"]>,
    deploymentId: string,
  ): Promise<boolean> {
    return isId(deploymentId) && (await owner.deploymentPreview({ deploymentId }, "live")).ok;
  }

  /** 所有者 id 不是 UUID 形状直接抛（不为它建 DO）；入参其余部分各方法自己按契约解析。 */
  private owner(input: unknown) {
    const ownerId = (input as { readonly ownerId?: unknown } | null)?.ownerId;
    const parsed = OwnerIdSchema.safeParse(ownerId);
    if (!parsed.success) throw new Error("invalid owner id");
    return this.env.STRATEGY_OWNER.getByName(parsed.data);
  }
}
