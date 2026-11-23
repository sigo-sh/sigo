import { ApiRequestError, type ExchangeClient } from "@nktkas/hyperliquid";

import { L1ActionError, type Address } from "@sigla/shared-kernel";

import {
  lendingCommandAmount,
  type LendingWriteCommand,
  type LendingWriteSubmission,
} from "../application/lendingWriteReceipt";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/** HL 拒单原文：SDK 把 `{"status":"err","response":"<原句>"}` 包成 ApiRequestError，原句在 `response` 里。 */
function rejectReason(error: ApiRequestError): string {
  if (typeof error.response === "string") return error.response;
  if (isRecord(error.response) && typeof error.response["response"] === "string") {
    return error.response["response"];
  }
  return error.message;
}

/**
 * borrowLend 写口（ADR-0311）：成功 resolve、失败抛——分类交 account `runTrackedWrite` 与 kernel
 * `classifyL1ActionFailure`。HL 拒单改抛 `L1ActionError("rejected", 原句)`，保住 `response` 里的原文
 * （`classifyBorrowLendReject` 按它出文案）。
 *
 * 四动作的 `expiresAfter` 不在此逐调用填：由构造 client 时注入的 `transactionExpiry` 统一提供
 * （官方同 15s，且尊重 Transaction Delay Protection 开关——SIGLA-1022 收敛 ADR-0165 的逐调用口径）。
 */
export class LendingCommandRepository implements LendingWriteSubmission {
  private readonly client: ExchangeClient;
  private readonly agentAddress: Address;

  /** `client` / `agentAddress` 取自 TradingSigner（已装 nonce / 过期 / nonce 冲突重试，ADR-0323 §4）。 */
  constructor(client: ExchangeClient, agentAddress: Address) {
    this.client = client;
    this.agentAddress = agentAddress;
  }

  async borrowLend(command: LendingWriteCommand): Promise<void> {
    try {
      await this.client.borrowLend({
        operation: command.operation,
        token: command.token,
        amount: lendingCommandAmount(command),
      });
    } catch (error) {
      if (error instanceof ApiRequestError) {
        throw new L1ActionError("rejected", rejectReason(error), { cause: error });
      }
      throw error;
    }
  }

  /** 本次签名的 agent 地址（同一 repo 绑定同一 signer）。 */
  signerAddress(): Promise<Address> {
    return Promise.resolve(this.agentAddress);
  }
}
