import { REUSE_EVIDENCE_RETENTION_MS } from "../../domain/userRules";
import type { UserD1Session } from "./d1.types";

const COMPUTER_AGENT_RETENTION_MS = 180 * 86_400_000;

export async function maintainUserData(db: UserD1Session, now: number): Promise<void> {
  const timestamp = new Date(now).toISOString();
  const evidenceSince = new Date(now - REUSE_EVIDENCE_RETENTION_MS).toISOString();
  await db.batch([
    db
      .prepare(
        "DELETE FROM login_challenges WHERE challenge_id IN (SELECT challenge_id FROM login_challenges WHERE expires_at<=? ORDER BY expires_at LIMIT 500)",
      )
      .bind(timestamp),
    db
      .prepare(
        `DELETE FROM user_sessions WHERE access_token_hash IN (SELECT access_token_hash FROM user_sessions
        WHERE (expires_at<=? OR ended_at<=?)
        AND (agent_name IS NULL OR agent_revoked_at IS NOT NULL OR expires_at<=?) ORDER BY expires_at LIMIT 500)`,
      )
      // 过期的，以及结束（退出 / 撤销 / 被盗）超过保留期的（ADR-0249 §2：保留期内留着，它的 refresh 再出现
      // 才能回报结束原因）。电脑会话的 agent 到期后 HL 不即时剪枝、仍占名额（SIGLA-1700）：agent 未撤销的行
      // 再留到会话到期后 180 天（HL valid_until 上限），期间仍能被选中顶掉。
      .bind(timestamp, evidenceSince, new Date(now - COMPUTER_AGENT_RETENTION_MS).toISOString()),
    // 退役 refresh 只留保留期（ADR-0249 §2）：更早退役的再出现按不认识处理，不再判被盗。
    db
      .prepare(
        `DELETE FROM user_session_retired_refresh_tokens WHERE refresh_token_hash IN (
        SELECT refresh_token_hash FROM user_session_retired_refresh_tokens WHERE retired_at<=? ORDER BY retired_at LIMIT 500)`,
      )
      .bind(evidenceSince),
    db
      .prepare(
        "DELETE FROM username_registry WHERE username IN (SELECT username FROM username_registry WHERE held_until<=? ORDER BY held_until LIMIT 500)",
      )
      .bind(timestamp),
  ]);
}
