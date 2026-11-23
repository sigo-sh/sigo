import { fromFlag, fromJson, isoTime, toFlag, toJson } from "@sigla/do-sqlite";

import {
  DEFAULT_KILL_SWITCH,
  DEFAULT_TRADING_POLICY,
  type SessionClient,
  type TradingPolicy,
  type TradingPolicySettings,
} from "../../../domain/entities/tradingPolicy";
import { parseTradingPolicy } from "../../../domain/entities/tradingPolicySchema";
import type { RepositoryContext } from "./context";

type TradingPolicyRow = {
  policy_json: string;
  kill_switch_engaged: number;
  kill_switch_changed_at: string | null;
  kill_switch_changed_by: SessionClient | null;
  updated_at: string | null;
};

/**
 * `trading_policy` 单行（schema v14，SIGLA-1833）。没有行 = 默认策略。库里的策略 JSON 每次读都过 domain 校验：坏形状（理论上
 * 不会有）回落默认——默认是每笔确认档（每笔都要人点，坏数据不会让 bot 自动下单）；底线数值按默认，kill switch 原样保留。
 */
export class TradingPolicyRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(): TradingPolicySettings {
    const [row] = this.ctx.storage.sql
      .exec<TradingPolicyRow>(
        `SELECT policy_json, kill_switch_engaged, kill_switch_changed_at, kill_switch_changed_by, updated_at
         FROM te_trading_policy WHERE id = 1`,
      )
      .toArray();
    if (row === undefined)
      return { policy: DEFAULT_TRADING_POLICY, killSwitch: DEFAULT_KILL_SWITCH, updatedAt: null };
    const parsed = parseTradingPolicy(fromJson(row.policy_json));
    return {
      policy: parsed.ok ? parsed.policy : DEFAULT_TRADING_POLICY,
      killSwitch: {
        engaged: fromFlag(row.kill_switch_engaged),
        changedAt: row.kill_switch_changed_at,
        changedBy: row.kill_switch_changed_by,
      },
      updatedAt: row.updated_at,
    };
  }

  /** 写入已过 domain 校验的策略（调松与否由用例层按会话能力判）。 */
  savePolicy(policy: TradingPolicy): TradingPolicySettings {
    this.ctx.storage.sql.exec(
      `INSERT INTO te_trading_policy (id, policy_json, updated_at) VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET policy_json = excluded.policy_json, updated_at = excluded.updated_at`,
      toJson(policy),
      isoTime(this.ctx.now()),
    );
    return this.get();
  }

  setKillSwitch(engaged: boolean, by: SessionClient): TradingPolicySettings {
    this.ctx.storage.sql.exec(
      `INSERT INTO te_trading_policy (id, policy_json, kill_switch_engaged, kill_switch_changed_at, kill_switch_changed_by)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET kill_switch_engaged = excluded.kill_switch_engaged,
         kill_switch_changed_at = excluded.kill_switch_changed_at, kill_switch_changed_by = excluded.kill_switch_changed_by`,
      toJson(DEFAULT_TRADING_POLICY),
      toFlag(engaged),
      isoTime(this.ctx.now()),
      by,
    );
    return this.get();
  }
}
