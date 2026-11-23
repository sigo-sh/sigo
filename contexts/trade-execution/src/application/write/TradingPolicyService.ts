import type { ToolNetwork } from "@sigla/agent-tooling";

import {
  DEFAULT_TRADING_POLICY,
  loosenedDimensions,
  type SessionClient,
  type TradingPolicyDimension,
  type TradingPolicySettings,
} from "../../domain/entities/tradingPolicy";
import { parseTradingPolicy } from "../../domain/entities/tradingPolicySchema";
import type {
  TradingPolicyView,
  TradingUsageView,
} from "../../domain/value-objects/write/tradingPolicyProtocol";
import type { TradingPolicyRepository } from "../../infrastructure/sqlite/repositories/TradingPolicyRepository";
import type { VenueExecutionRepository } from "../../infrastructure/sqlite/repositories/VenueExecutionRepository";
import { readTradingUsage } from "./core/tradingUsageReader";
import type { WriteAuditLog } from "./core/writePorts";

export interface TradingPolicyServiceDeps {
  readonly repository: TradingPolicyRepository;
  readonly executions: VenueExecutionRepository;
  readonly audit: WriteAuditLog;
  /**
   * 这个会话签发端能不能调松策略 / 解除 kill switch（会话能力表 `raisePolicyLimit` 归 bot，ADR-0197 §2；由装配方注入，
   * 本类不另持一份）。
   */
  readonly canRaiseLimit: (client: SessionClient) => boolean;
  /** bot 交易网络（HL active 委托网络）；没有委托 = null。 */
  readonly tradingNetwork: () => ToolNetwork | null;
  readonly now: () => Date;
}

export type UpdateTradingPolicyResult =
  | { readonly ok: true; readonly view: TradingPolicyView }
  | {
      readonly ok: false;
      readonly error: "invalid_policy";
      readonly field: string | null;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: "phone_required";
      readonly loosened: readonly TradingPolicyDimension[];
    };

export type SetKillSwitchResult =
  | { readonly ok: true; readonly view: TradingPolicyView }
  | { readonly ok: false; readonly error: "phone_required" };

/**
 * 所有者交易策略的用例（SIGLA-1833，ADR-0218 §2 / §3）。「只在手机」由服务端按会话签发端判（能力 `raisePolicyLimit`，
 * ADR-0197 §2），不信客户端自报：调松 / 解除 kill switch 非手机会话即拒；收紧 / 拉下三端都放行。每次变化落一条所有者级审计。
 */
export class TradingPolicyService {
  private readonly deps: TradingPolicyServiceDeps;

  constructor(deps: TradingPolicyServiceDeps) {
    this.deps = deps;
  }

  settings(): TradingPolicySettings {
    return this.deps.repository.get();
  }

  view(client: SessionClient): TradingPolicyView {
    return this.viewOf(this.deps.repository.get(), client);
  }

  update(input: unknown, client: SessionClient): UpdateTradingPolicyResult {
    const parsed = parseTradingPolicy(input);
    if (!parsed.ok)
      return {
        ok: false,
        error: "invalid_policy",
        field: parsed.field,
        message: parsed.message,
      };
    const current = this.deps.repository.get();
    const loosened = loosenedDimensions(current.policy, parsed.policy);
    if (loosened.length > 0 && !this.deps.canRaiseLimit(client))
      return { ok: false, error: "phone_required", loosened };
    const saved = this.deps.repository.savePolicy(parsed.policy);
    this.deps.audit.append({
      botId: null,
      approvalId: null,
      stage: "policy_changed",
      detail: { by: client, loosened, policy: parsed.policy },
    });
    return { ok: true, view: this.viewOf(saved, client) };
  }

  /** 拉下三端都能（只收窄能力）；解除只在手机。重复设成同一状态是幂等的，不落审计。 */
  setKillSwitch(engaged: boolean, client: SessionClient): SetKillSwitchResult {
    const current = this.deps.repository.get();
    if (!engaged && current.killSwitch.engaged && !this.deps.canRaiseLimit(client))
      return { ok: false, error: "phone_required" };
    if (current.killSwitch.engaged === engaged)
      return { ok: true, view: this.viewOf(current, client) };
    const saved = this.deps.repository.setKillSwitch(engaged, client);
    this.deps.audit.append({
      botId: null,
      approvalId: null,
      stage: "kill_switch",
      detail: { engaged, by: client },
    });
    return { ok: true, view: this.viewOf(saved, client) };
  }

  private usageOf(network: ToolNetwork, now: Date): TradingUsageView {
    const usage = readTradingUsage(this.deps.executions, network, now);
    return {
      network,
      day: now.toISOString().slice(0, 10),
      dailyNotionalUsd: usage.dailyNotionalUsd,
      dailyActions: usage.dailyActions,
    };
  }

  private viewOf(settings: TradingPolicySettings, client: SessionClient): TradingPolicyView {
    const network = this.deps.tradingNetwork();
    const now = this.deps.now();
    return {
      policy: settings.policy,
      killSwitch: settings.killSwitch,
      updatedAt: settings.updatedAt,
      defaults: DEFAULT_TRADING_POLICY,
      canLoosen: this.deps.canRaiseLimit(client),
      usage: network === null ? null : this.usageOf(network, now),
    };
  }
}
