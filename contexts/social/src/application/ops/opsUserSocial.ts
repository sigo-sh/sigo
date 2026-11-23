// 运营台「用户详情」的社交侧读用例（ADR-0283）：被处置 / 被举报 / 发起的举报 / 群数，一次调用取齐。
// 路由只拿结果做运营账号、信任档与名字字典的拼装，不再直查 SOCIAL_DB。
import type { ContentAppeal, ContentDisposition } from "../../domain/reports/dispositions";
import type { ModerationAppealRepository } from "../../infrastructure/d1/d1ModerationAppeals";
import type { OpsReportRow, OpsUserSocialReader } from "../../infrastructure/d1/d1OpsUserSocial";

export interface OpsUserSocialDependencies {
  readonly reader: Pick<
    OpsUserSocialReader,
    "dispositionIdsAgainst" | "reportsAgainst" | "reportsFiledBy" | "groupCounts"
  >;
  readonly appeals: Pick<
    ModerationAppealRepository,
    "findDisposition" | "findAppealsByDispositions"
  >;
}

export interface OpsUserSocialSummary {
  /** 针对该用户的处置（新 → 旧），读不到的 ID 已剔除。 */
  readonly dispositions: readonly ContentDisposition[];
  readonly appealOf: ReadonlyMap<string, ContentAppeal>;
  readonly reported: readonly OpsReportRow[];
  readonly filed: readonly OpsReportRow[];
  readonly groups: { readonly joined: number; readonly owned: number };
}

/** 被举报条数取 `limit * 2`：一次处置常对应多条举报，页面要同时看到两侧。 */
export async function opsUserSocialSummary(
  deps: OpsUserSocialDependencies,
  userId: string,
  limit: number,
): Promise<OpsUserSocialSummary> {
  const [dispositionIds, reported, filed, groups] = await Promise.all([
    deps.reader.dispositionIdsAgainst(userId, limit),
    deps.reader.reportsAgainst(userId, limit * 2),
    deps.reader.reportsFiledBy(userId, limit),
    deps.reader.groupCounts(userId),
  ]);
  const loaded = await Promise.all(dispositionIds.map((id) => deps.appeals.findDisposition(id)));
  const dispositions = loaded.filter((record) => record !== null);
  const appealRows = await deps.appeals.findAppealsByDispositions(
    dispositions.map((record) => record.dispositionId),
  );
  return {
    dispositions,
    appealOf: new Map(appealRows.map((appeal) => [appeal.dispositionId, appeal])),
    reported,
    filed,
    groups,
  };
}
