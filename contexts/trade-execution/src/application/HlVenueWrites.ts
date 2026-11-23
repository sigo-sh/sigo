import type { ApprovalExecutor, ApprovalRecoverer } from "@sigla/approval-protocol";

import type { Delegation } from "../domain/entities/delegation";
import type { ExecutionApproval } from "../domain/entities/executionApproval";
import { HL_CANCEL_ORDERS_TOOL } from "../venues/hl/protocol/hlCancelProtocol";
import { HL_MODIFY_ORDER_TOOL } from "../venues/hl/protocol/hlModifyProtocol";
import { HL_CLOSE_POSITION_TOOL, HL_PLACE_ORDER_TOOL } from "../venues/hl/protocol/hlOrderProtocol";
import { HL_PLACE_ORDERS_TOOL } from "../venues/hl/protocol/hlOrdersProtocol";
import {
  HL_ADJUST_ISOLATED_MARGIN_TOOL,
  HL_SET_LEVERAGE_TOOL,
} from "../venues/hl/protocol/hlPositionSettingsProtocol";
import { HL_SET_POSITION_TPSL_TOOL } from "../venues/hl/protocol/hlPositionTpslProtocol";
import { HL_PLACE_TWAP_TOOL } from "../venues/hl/protocol/hlTwapProtocol";
import type { HlWritePipelineDeps } from "../venues/hl/write/core/HlWritePipeline";
import { HlCancelPipeline } from "../venues/hl/write/HlCancelPipeline";
import { HlIsolatedMarginPipeline } from "../venues/hl/write/HlIsolatedMarginPipeline";
import { HlLeveragePipeline } from "../venues/hl/write/HlLeveragePipeline";
import { HlModifyPipeline } from "../venues/hl/write/HlModifyPipeline";
import { HlOrderPipeline } from "../venues/hl/write/HlOrderPipeline";
import { HlOrdersPipeline } from "../venues/hl/write/HlOrdersPipeline";
import { HlPositionTpslPipeline } from "../venues/hl/write/HlPositionTpslPipeline";
import { HlTwapPipeline } from "../venues/hl/write/HlTwapPipeline";
import {
  writeFailure,
  type WriteRequestContext,
  type WriteRequestOutcome,
} from "./write/core/WritePipeline";
import { HlStrategyWrites, type HlStrategyWritesDeps } from "./write/HlStrategyWrites";

/** 执行 / 驱逐后回读的一组（一个管线服务的动作共用）。 */
interface PipelineEntry {
  readonly request: (input: unknown, context: WriteRequestContext) => Promise<WriteRequestOutcome>;
  readonly execute: ApprovalExecutor<ExecutionApproval>;
  readonly recover: ApprovalRecoverer<ExecutionApproval>;
}

export interface HlVenueWritesDeps {
  /** 全部写管线共用同一份依赖、同一条签名车道（同一把委托 key：nonce 单调、提交串行，SIGLA-1836）。 */
  readonly pipeline: HlWritePipelineDeps;
  readonly maxOrders: () => Promise<number>;
  readonly delegations: () => readonly Delegation[];
  /** 实盘部署名册闸（SIG-90）。 */
  readonly liveRoster: HlStrategyWritesDeps["liveRoster"];
}

/**
 * HL 的写 tool 表（SIG-88）：按动作（= 写 tool 名）分派到各写管线的「提交意图」/ 批准后执行 / 驱逐后回读；策略部署来源的写与 bot 的写
 * 共用同一份依赖与同一条签名车道。
 */
export class HlVenueWrites {
  readonly strategy: HlStrategyWrites;
  private readonly entries: ReadonlyMap<string, PipelineEntry>;

  constructor(deps: HlVenueWritesDeps) {
    const writeDeps = deps.pipeline;
    const orders = new HlOrderPipeline(writeDeps);
    const cancels = new HlCancelPipeline(writeDeps);
    const modifies = new HlModifyPipeline(writeDeps);
    const positionTpsl = new HlPositionTpslPipeline(writeDeps);
    const twaps = new HlTwapPipeline(writeDeps);
    const batchOrders = new HlOrdersPipeline({ ...writeDeps, maxOrders: deps.maxOrders });
    const margins = new HlIsolatedMarginPipeline(writeDeps);
    const leverages = new HlLeveragePipeline(writeDeps);
    const entry = (
      pipeline: {
        request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome>;
        execute(approval: ExecutionApproval): Promise<{ ok: boolean; result: unknown }>;
        recover(approval: ExecutionApproval): Promise<{ ok: boolean; result: unknown } | null>;
      },
      request = pipeline.request.bind(pipeline),
    ): PipelineEntry => ({
      request,
      execute: (approval) => pipeline.execute(approval),
      recover: (approval) => pipeline.recover(approval),
    });
    this.entries = new Map<string, PipelineEntry>([
      [HL_PLACE_ORDER_TOOL, entry(orders)],
      [HL_CLOSE_POSITION_TOOL, entry(orders, orders.requestClose.bind(orders))],
      [HL_CANCEL_ORDERS_TOOL, entry(cancels)],
      [HL_MODIFY_ORDER_TOOL, entry(modifies)],
      [HL_SET_POSITION_TPSL_TOOL, entry(positionTpsl)],
      [HL_PLACE_TWAP_TOOL, entry(twaps)],
      [HL_PLACE_ORDERS_TOOL, entry(batchOrders)],
      [HL_ADJUST_ISOLATED_MARGIN_TOOL, entry(margins)],
      [HL_SET_LEVERAGE_TOOL, entry(leverages)],
    ]);
    this.strategy = new HlStrategyWrites({
      approvals: writeDeps.approvals,
      lane: writeDeps.lane,
      delegations: deps.delegations,
      settings: writeDeps.settings,
      deploymentNetwork: writeDeps.deploymentNetwork,
      liveRoster: deps.liveRoster,
      now: writeDeps.now,
      orders,
      positionTpsl,
      cancels,
      leverages,
    });
  }

  request(
    action: string,
    input: unknown,
    context: WriteRequestContext,
  ): Promise<WriteRequestOutcome> {
    const entry = this.entries.get(action);
    if (entry === undefined)
      return Promise.resolve(
        writeFailure("unknown_action", `${action} is not a write this account can make.`),
      );
    return entry.request(input, context);
  }

  executorFor(action: string): ApprovalExecutor<ExecutionApproval> | undefined {
    return this.entries.get(action)?.execute;
  }

  recovererFor(action: string): ApprovalRecoverer<ExecutionApproval> | undefined {
    return this.entries.get(action)?.recover;
  }
}
