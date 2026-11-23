import { WorkerEntrypoint } from "cloudflare:workers";
import { z } from "zod";

import type { TraceCarrier, TracedRpc, WithTraceCarrier } from "@sigla/observability";
import { withRpcSpan } from "@sigla/observability/cloudflare";
import {
  ApprovalIdsSchema,
  LiveDeploymentProposalSchema,
  LiveGrantIdSchema,
  LiveGrantRequestSchema,
  LiveRetireReasonSchema,
  LiveRetireRefSchema,
  parseTradeWriteRequest,
  ReadinessQuerySchema,
  RoutineIdSchema,
  RoutineIdsSchema,
  type ExecutionApprovalProjection,
  type ExecutionReadiness,
  type LiveDeploymentProposal,
  type LiveDeploymentProposalOutcome,
  type LiveRetireRef,
  type ReadinessQuery,
  type RoutineTradeGrantView,
  type TradeExecutionPort,
  type TradeWriteOutcome,
  type TradeWriteRequest,
} from "@sigla/trade-execution/server";

import type { Env } from "../bindings";

// 命名 RPC 入口 `TradeExecutionRpc`（ADR-0320 §2 D3，SIG-88）：bot 与 strategy 经 service binding 提交写意图、问就绪、对账审批投影。
// 端口上没有执行 / 回读——那只由执行环境自己发起。命名入口只对同账户的 service binding 可达、不对公网；所有者身份由调用方给（= users 的
// user_id = ExecutionOwner DO 名），这里只校验形状并按所有者分派。两边各自发版，入参再按 zod 校验一遍：对不上不抛，按「没发出」回。

/** users 的 user_id：只放行 UUID 形状，别的一律拒绝，不为它建 DO。 */
const OwnerIdSchema = z.uuid();

export class TradeExecutionRpc
  extends WorkerEntrypoint<Env>
  implements WithTraceCarrier<TradeExecutionPort>, TracedRpc<TradeExecutionRpc>
{
  request(
    ownerId: string,
    request: TradeWriteRequest,
    trace: TraceCarrier,
  ): Promise<TradeWriteOutcome> {
    return withRpcSpan(trace, "TradeExecutionRpc.request", async (): Promise<TradeWriteOutcome> => {
      const parsed = parseTradeWriteRequest(request);
      if (parsed === null) {
        return "request" in (request as object)
          ? { status: "strategy", outcome: { status: "denied", reasons: ["invalid_request"] } }
          : {
              status: "not_sent",
              output: { error: "invalid_request", message: "The write request was malformed." },
            };
      }
      return this.owner(ownerId).request(parsed);
    });
  }

  readiness(
    ownerId: string,
    query: ReadinessQuery,
    trace: TraceCarrier,
  ): Promise<ExecutionReadiness> {
    return withRpcSpan(trace, "TradeExecutionRpc.readiness", async () => {
      const parsed = ReadinessQuerySchema.safeParse(query);
      // 报的部署数形状对不上按没报（不挡 readiness 本身）
      return this.owner(ownerId).readiness(parsed.success ? parsed.data : { venue: "hl" });
    });
  }

  approvals(
    ownerId: string,
    ids: readonly string[],
    trace: TraceCarrier,
  ): Promise<readonly ExecutionApprovalProjection[]> {
    return withRpcSpan(trace, "TradeExecutionRpc.approvals", () =>
      this.owner(ownerId).approvals(ApprovalIdsSchema.parse(ids)),
    );
  }

  routineGrants(
    ownerId: string,
    routineIds: readonly string[],
    trace: TraceCarrier,
  ): Promise<readonly RoutineTradeGrantView[]> {
    return withRpcSpan(trace, "TradeExecutionRpc.routineGrants", async () =>
      this.owner(ownerId).routineGrants(RoutineIdsSchema.parse(routineIds)),
    );
  }

  revokeRoutineGrant(
    ownerId: string,
    routineId: string,
    trace: TraceCarrier,
  ): Promise<{ readonly revoked: boolean }> {
    return withRpcSpan(trace, "TradeExecutionRpc.revokeRoutineGrant", async () => ({
      revoked: await this.owner(ownerId).revokeRoutineGrant(RoutineIdSchema.parse(routineId)),
    }));
  }

  proposeLiveDeployment(
    ownerId: string,
    proposal: LiveDeploymentProposal,
    trace: TraceCarrier,
  ): Promise<LiveDeploymentProposalOutcome> {
    return withRpcSpan(
      trace,
      "TradeExecutionRpc.proposeLiveDeployment",
      async (): Promise<LiveDeploymentProposalOutcome> => {
        const parsed = LiveDeploymentProposalSchema.safeParse(proposal);
        // 入参形状对不上不抛：按「没发出」回（bot 据此告诉模型建卡失败）
        if (!parsed.success) return { status: "not_sent", error: "invalid_request" };
        return this.owner(ownerId).proposeLiveDeployment(parsed.data);
      },
    );
  }

  grantLiveDeployment(
    ownerId: string,
    request: { readonly venue: "hl"; readonly coin: string; readonly scriptVersion: string },
    trace: TraceCarrier,
  ): Promise<{ readonly grantId: string }> {
    return withRpcSpan(trace, "TradeExecutionRpc.grantLiveDeployment", async () => {
      const parsed = LiveGrantRequestSchema.parse(request);
      return this.owner(ownerId).grantLiveDeployment(parsed);
    });
  }

  liveDeploymentOfGrant(
    ownerId: string,
    grantId: string,
    trace: TraceCarrier,
  ): Promise<{ readonly deploymentId: string | null }> {
    return withRpcSpan(trace, "TradeExecutionRpc.liveDeploymentOfGrant", async () => {
      const deploymentId = await this.owner(ownerId).liveDeploymentOfGrant(
        LiveGrantIdSchema.parse(grantId),
      );
      return { deploymentId };
    });
  }

  retireDeployment(
    ownerId: string,
    ref: LiveRetireRef,
    reason: "stopped" | "start_failed",
    trace: TraceCarrier,
  ): Promise<{ readonly retired: boolean }> {
    return withRpcSpan(trace, "TradeExecutionRpc.retireDeployment", async () => {
      const retired = await this.owner(ownerId).retireDeployment(
        LiveRetireRefSchema.parse(ref),
        LiveRetireReasonSchema.parse(reason),
      );
      return { retired };
    });
  }

  private owner(ownerId: string) {
    if (!OwnerIdSchema.safeParse(ownerId).success) throw new Error("invalid owner id");
    return this.env.EXECUTION_OWNER.getByName(ownerId);
  }
}
