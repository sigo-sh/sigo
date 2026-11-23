/**
 * Referral 写命令的 HL ACL（薄包 SDK ExchangeClient）。
 * 三个都是 L1 action、agent 钱包签（`executeL1Action`），不是 user-signed EIP-712；
 * `expiresAfter` 由构造 client 时注入的 `TransactionExpiry` 统一提供，此处不逐调用填。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
 */
import { ApiRequestError } from "@nktkas/hyperliquid";

/** 与 SDK `ExchangeClient` 的结构交集，便于测试注入 fake。 */
export interface ReferralExchangeClient {
  setReferrer(params: { readonly code: string }): Promise<unknown>;
  registerReferrer(params: { readonly code: string }): Promise<unknown>;
  claimRewards(): Promise<unknown>;
}

export type ReferralCommandResult =
  { readonly status: "success" } | { readonly status: "error"; readonly error: string };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/** HL 拒绝（`status:"err"`）原文透传给壳作 toast；其余异常（网络 / 签名）取 `message`。 */
export function classifyReferralCommandError(error: unknown): ReferralCommandResult {
  if (error instanceof ApiRequestError) {
    if (typeof error.response === "string") return { status: "error", error: error.response };
    if (isRecord(error.response) && typeof error.response["response"] === "string") {
      return { status: "error", error: error.response["response"] };
    }
  }
  return { status: "error", error: error instanceof Error ? error.message : String(error) };
}

export class ReferralCommandRepository {
  private readonly client: ReferralExchangeClient;

  constructor(client: ReferralExchangeClient) {
    this.client = client;
  }

  setReferrer(code: string): Promise<ReferralCommandResult> {
    return this.run(() => this.client.setReferrer({ code }));
  }

  registerReferrer(code: string): Promise<ReferralCommandResult> {
    return this.run(() => this.client.registerReferrer({ code }));
  }

  claimRewards(): Promise<ReferralCommandResult> {
    return this.run(() => this.client.claimRewards());
  }

  private async run(submit: () => Promise<unknown>): Promise<ReferralCommandResult> {
    try {
      await submit();
      return { status: "success" };
    } catch (error) {
      return classifyReferralCommandError(error);
    }
  }
}
