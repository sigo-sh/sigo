import { RpcTarget } from "cloudflare:workers";

import type { ExecutionEvent } from "@sigla/trade-execution/server";

import type { OwnerKernel } from "../kernel/OwnerKernel";

/** 交易执行环境（trade-execution，SIG-88）投来的事件：Queue `EXECUTION_EVENTS` 入口按 `ownerId` 分派到这里。 */
export class TradeExecutionFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  applyExecutionEvent(event: ExecutionEvent): Promise<void> {
    return this.#k.execution.applyEvent(event);
  }
}
