import type { UserD1Session } from "../d1.types";

export function createInstallationLoginReader(db: UserD1Session) {
  return {
    /**
     * 这些会话（未结束、登录设备未撤）所在的登录设备（SIGLA-2261 桌面审批定向推送：按审批手机的会话找它们的登录设备）。
     */
    async sessionDevices(userId: string, sessionIds: readonly string[]): Promise<string[]> {
      if (sessionIds.length === 0) return [];
      const { results } = await db
        .prepare(
          `SELECT DISTINCT s.device_id FROM user_sessions s
        JOIN user_login_devices d ON d.device_id=s.device_id
        WHERE s.user_id=? AND s.ended_at IS NULL AND d.revoked_at IS NULL
        AND s.session_id IN (${sessionIds.map(() => "?").join(",")})`,
        )
        .bind(userId, ...sessionIds)
        .all<{ device_id: string }>();
      return results.map((row) => row.device_id);
    },
    session: (userId: string, sessionId: string) =>
      db
        .prepare(
          `SELECT d.device_id,d.installation_id,d.generation
      FROM user_sessions s JOIN user_login_devices d ON d.device_id=s.device_id
      WHERE s.user_id=? AND s.session_id=? AND s.ended_at IS NULL AND d.revoked_at IS NULL`,
        )
        .bind(userId, sessionId)
        .first<{ device_id: string; installation_id: string; generation: number }>(),
    async current(
      userId: string,
      installationId: string,
      deviceId: string | null,
      generation: number | null,
    ) {
      const row = await db
        .prepare(
          "SELECT device_id,generation,revoked_at,revoked_through_generation FROM user_login_devices WHERE user_id=? AND installation_id=?",
        )
        .bind(userId, installationId)
        .first<{
          device_id: string;
          generation: number;
          revoked_at: string | null;
          revoked_through_generation: number;
        }>();
      if (!row) return deviceId === null;
      if (row.revoked_at !== null) return false;
      return deviceId === null
        ? row.revoked_through_generation === 0
        : row.device_id === deviceId &&
            generation !== null &&
            generation > row.revoked_through_generation &&
            generation <= row.generation;
    },
  };
}
