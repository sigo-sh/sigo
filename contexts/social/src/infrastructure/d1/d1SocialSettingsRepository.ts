import type {
  SocialSettingsStore,
  SocialSettingsUpdate,
} from "../../application/settings/socialSettings";
import type { DmPolicy, GroupInvitePolicy, SocialSettings } from "../../domain/socialSettings";
import type { SocialD1Session } from "./d1BlockRepository";

interface SocialSettingsRow {
  readonly dm_policy: string;
  readonly read_receipts: number;
  readonly dm_push_preview: number;
  readonly group_invite_policy: string;
  readonly community_terms_accepted_at: string | null;
  readonly community_terms_version: number | null;
  readonly social_suspended_at: string | null;
  readonly social_suspended_until: string | null;
  readonly updated_at: string;
}

const SELECT_SETTINGS =
  "SELECT dm_policy,read_receipts,dm_push_preview,group_invite_policy,community_terms_accepted_at,community_terms_version,social_suspended_at,social_suspended_until,updated_at FROM social_settings WHERE user_id=?";

/** SOCIAL_DB `social_settings` 适配器。无行由用例补默认值；这里只如实返回 null。 */
export function createD1SocialSettingsRepository(db: SocialD1Session): SocialSettingsStore {
  return {
    async load(userId): Promise<SocialSettings | null> {
      const row = await db.prepare(SELECT_SETTINGS).bind(userId).first<SocialSettingsRow>();
      if (!row) return null;
      return {
        userId,
        // 枚举闭集由 social_settings 的 CHECK 保证，这里只做类型收窄。
        dmPolicy: row.dm_policy as DmPolicy,
        readReceipts: row.read_receipts === 1,
        dmPushPreview: row.dm_push_preview === 1,
        groupInvitePolicy: row.group_invite_policy as GroupInvitePolicy,
        communityTermsAcceptedAt: row.community_terms_accepted_at,
        communityTermsVersion: row.community_terms_version,
        socialSuspendedAt: row.social_suspended_at,
        socialSuspendedUntil: row.social_suspended_until,
        updatedAt: row.updated_at,
      };
    },

    async save(userId, update: SocialSettingsUpdate, now): Promise<void> {
      // 只写本次传了的列，未传的列保留原值；无行时其余列取库默认值（同 user_settings 的写法）。
      const columns = [
        ...(update.dmPolicy === undefined ? [] : [{ column: "dm_policy", value: update.dmPolicy }]),
        ...(update.groupInvitePolicy === undefined
          ? []
          : [{ column: "group_invite_policy", value: update.groupInvitePolicy }]),
        ...(update.readReceipts === undefined
          ? []
          : [{ column: "read_receipts", value: update.readReceipts ? 1 : 0 }]),
        ...(update.dmPushPreview === undefined
          ? []
          : [{ column: "dm_push_preview", value: update.dmPushPreview ? 1 : 0 }]),
        // 同意时刻与版本、撤权时刻与到期各自成对写（库 CHECK 要求同生同灭）。
        ...(update.communityTerms === undefined
          ? []
          : [
              { column: "community_terms_accepted_at", value: update.communityTerms.acceptedAt },
              { column: "community_terms_version", value: update.communityTerms.version },
            ]),
        ...(update.socialSuspension === undefined
          ? []
          : [
              { column: "social_suspended_at", value: update.socialSuspension?.at ?? null },
              { column: "social_suspended_until", value: update.socialSuspension?.until ?? null },
            ]),
      ];
      if (columns.length === 0) return;
      await db
        .prepare(
          `INSERT INTO social_settings(user_id,${columns.map((item) => item.column).join(",")},updated_at) VALUES (?,${columns.map(() => "?").join(",")},?)
    ON CONFLICT(user_id) DO UPDATE SET ${columns.map((item) => `${item.column}=excluded.${item.column}`).join(",")},updated_at=excluded.updated_at`,
        )
        .bind(userId, ...columns.map((item) => item.value), now)
        .run();
    },
  };
}
