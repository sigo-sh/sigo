import type { ToolNetwork } from "@sigla/agent-tooling";
import type { Address } from "@sigla/shared-kernel/server";

import {
  WritePipeline,
  type WriteIntentBase,
  type WritePipelineDeps,
} from "../../../../application/write/core/WritePipeline";
import {
  gateHlWrite,
  opensPositionOf,
  type GateContext,
  type GateVerdict,
  type HlWriteGateFacts,
} from "../../../../domain/calculators/write/writePolicyGate";
import type { TradingPolicy } from "../../../../domain/entities/tradingPolicy";
import { hlCloidOf } from "../../../../domain/entities/venueExecution";
import type { HlReaders } from "../../read/hlReaders";
import { readDayPnl } from "./dayPnlReader";
import type { HlOrderGateway } from "./hlOrderPorts";
import type { HlWriteLane } from "./hlWriteLane";

// HL 写管线（ADR-0320 §1 venues/hl）：venue 无关的六段骨架在 `application/write/core/WritePipeline.ts`，这里只给 HL 的钩子——单号
// 派生（`hlCloidOf`）、策略闸按 HL 写种类分派（`gateHlWrite`）、日亏读 HL `portfolio`，并给子类加 HL 读口与执行网关。

/** HL 写管线的依赖：venue 无关的那份 + 该网络的 HL 读口与执行网关。 */
export interface HlWritePipelineDeps extends WritePipelineDeps {
  /** 该网络的 HL 读（perps / spot `/server` 门）：每次现造（apps/bot 给带 colo 缓存与权重计量的那个）。 */
  readonly readers: (network: ToolNetwork) => Promise<HlReaders>;
  readonly gateway: HlOrderGateway;
  /** （venue, 网络）串行队列 + 单调 nonce：所有写 tool 共用同一条（同一把委托 key）。 */
  readonly lane: HlWriteLane;
}

export abstract class HlWritePipeline<
  I extends WriteIntentBase,
  P,
  R extends { readonly ok: boolean },
  D,
> extends WritePipeline<I, P, R, D, HlWriteGateFacts> {
  declare protected readonly deps: HlWritePipelineDeps;
  protected readonly venue = "hl" as const;

  constructor(deps: HlWritePipelineDeps) {
    super(deps);
  }

  protected venueCloidOf(seed: string): Promise<`0x${string}`> {
    return hlCloidOf(seed);
  }

  protected opensPosition(facts: HlWriteGateFacts): boolean {
    return opensPositionOf(facts);
  }

  protected verdictOf(
    facts: HlWriteGateFacts,
    policy: TradingPolicy,
    context: GateContext,
  ): GateVerdict {
    return gateHlWrite(facts, policy, context);
  }

  protected async readDayPnl(network: ToolNetwork, account: Address): Promise<string | null> {
    return readDayPnl(await this.deps.readers(network), account);
  }
}
