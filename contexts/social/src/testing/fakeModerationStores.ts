// `@sigla/social/testing`：群审核编排（SIG-33）用到的 D1 端口的内存实现——举报队列、申诉 / 处置记录、两个通知。
// 只实现 `GroupModerationDependencies` 用到的方法；筛选 / 排序语义照 D1 适配器（`d1ContentReports` / `d1ModerationAppeals`）。
// 记录 `listForGroup` 每次的入参，供断言「Handled 窗口按 GROUP_REPORT_HANDLED_WINDOW_MS 截断」。
import type { GroupModerationDependencies } from "../application/group/moderation/groupModerationService";
import { isReportPriority, type ContentReport } from "../domain/reports/contentReports";
import type {
  AppealStatus,
  ContentAppeal,
  ContentDisposition,
} from "../domain/reports/dispositions";

type ReportStore = GroupModerationDependencies["reports"];
type AppealStore = GroupModerationDependencies["appeals"];

export interface FakeContentReports {
  readonly reports: ReportStore;
  /** reportId → 举报；测试可直接摆数据。 */
  readonly rows: Map<string, ContentReport>;
  /** `listForGroup` 的入参，按调用顺序。 */
  readonly listForGroupCalls: {
    readonly groupId: string;
    readonly status: ContentReport["status"] | "handled";
    readonly limit: number;
    readonly handledSince: string | undefined;
  }[];
}

/** 同一目标的键（同 D1 `targetKeySql`）：消息 / 用户（群内）/ 群。 */
function targetKeyOf(report: ContentReport): string {
  return [
    report.targetKind,
    report.targetGroupId ?? "",
    report.targetUserId ?? "",
    report.targetMessageId ?? "",
  ].join("|");
}

/** 优先类原因（scam / impersonation / illegal）排前，其余按举报时刻（Handled 新 → 旧）。 */
function queueOrder(handled: boolean) {
  return (a: ContentReport, b: ContentReport): number => {
    const aPriority = isReportPriority(a.reason);
    if (aPriority !== isReportPriority(b.reason)) return aPriority ? -1 : 1;
    return handled
      ? b.createdAt.localeCompare(a.createdAt)
      : a.createdAt.localeCompare(b.createdAt);
  };
}

export function createFakeContentReports(): FakeContentReports {
  const rows = new Map<string, ContentReport>();
  const listForGroupCalls: FakeContentReports["listForGroupCalls"] = [];
  const all = () => [...rows.values()];
  const reports: ReportStore = {
    findUserReport: (reporterId, targetUserId, targetGroupId) =>
      Promise.resolve(
        all().find(
          (row) =>
            row.targetKind === "user" &&
            row.reporterId === reporterId &&
            row.targetUserId === targetUserId &&
            row.targetGroupId === targetGroupId,
        ) ?? null,
      ),
    findGroupReport: (reporterId, targetGroupId) =>
      Promise.resolve(
        all().find(
          (row) =>
            row.targetKind === "group" &&
            row.reporterId === reporterId &&
            row.targetGroupId === targetGroupId,
        ) ?? null,
      ),
    insert: (report) => {
      rows.set(report.reportId, report);
      return Promise.resolve();
    },
    countForReporterSince: (reporterId, since) =>
      Promise.resolve(
        all().filter((row) => row.reporterId === reporterId && row.createdAt >= since).length,
      ),
    find: (reportId) => Promise.resolve(rows.get(reportId) ?? null),
    resolve: (reportId, status, resolvedBy, now) => {
      const existing = rows.get(reportId);
      if (existing === undefined) return Promise.resolve(null);
      if (existing.status === "open")
        rows.set(reportId, { ...existing, status, resolvedAt: now, resolvedBy });
      return Promise.resolve(rows.get(reportId) ?? null);
    },
    markGroupHandled: (reportId, status, handledBy, now) => {
      const existing = rows.get(reportId);
      if (existing === undefined) return Promise.resolve(null);
      if (existing.status === "open" && (existing.groupHandledAt ?? null) === null)
        rows.set(reportId, {
          ...existing,
          groupHandledStatus: status,
          groupHandledBy: handledBy,
          groupHandledAt: now,
        });
      return Promise.resolve(rows.get(reportId) ?? null);
    },
    listForGroup: (groupId, status, limit, handledSince) => {
      listForGroupCalls.push({ groupId, status, limit, handledSince });
      const inGroup = all()
        .filter(
          (row) =>
            row.targetGroupId === groupId &&
            (row.targetKind === "group_message" || row.targetKind === "user"),
        )
        .sort((a, b) =>
          a.createdAt === b.createdAt
            ? a.reportId.localeCompare(b.reportId)
            : a.createdAt.localeCompare(b.createdAt),
        );
      // 先编号后筛（同 D1）：同一目标按举报时刻编号。
      const counters = new Map<string, number>();
      const numbered = inGroup.map((row) => {
        const key = targetKeyOf(row);
        const next = (counters.get(key) ?? 0) + 1;
        counters.set(key, next);
        return { ...row, reporterNumber: next };
      });
      const handledAt = (row: ContentReport) => row.groupHandledAt ?? row.resolvedAt ?? "";
      const matched = numbered.filter((row) =>
        status === "open"
          ? row.status === "open" && (row.groupHandledAt ?? null) === null
          : status === "handled"
            ? (row.status !== "open" || (row.groupHandledAt ?? null) !== null) &&
              handledAt(row) >= (handledSince ?? "")
            : row.status === status,
      );
      return Promise.resolve(matched.sort(queueOrder(status === "handled")).slice(0, limit));
    },
  };
  return { reports, rows, listForGroupCalls };
}

export interface FakeModerationAppeals {
  readonly appeals: AppealStore & {
    insertDisposition(disposition: ContentDisposition): Promise<void>;
  };
  readonly appealRows: Map<string, ContentAppeal>;
  readonly dispositionRows: Map<string, ContentDisposition>;
  /** 结果通知过的申诉，按调用顺序。 */
  readonly notified: ContentAppeal[];
}

export function createFakeModerationAppeals(): FakeModerationAppeals {
  const appealRows = new Map<string, ContentAppeal>();
  const dispositionRows = new Map<string, ContentDisposition>();
  const notified: ContentAppeal[] = [];
  return {
    appealRows,
    dispositionRows,
    notified,
    appeals: {
      insertDisposition: (disposition) => {
        dispositionRows.set(disposition.dispositionId, disposition);
        return Promise.resolve();
      },
      listGroupAppeals: (groupId, status: AppealStatus, limit) =>
        Promise.resolve(
          [...appealRows.values()]
            .filter(
              (appeal) =>
                appeal.groupId === groupId &&
                appeal.reviewScope === "group" &&
                appeal.status === status,
            )
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .slice(0, limit)
            .flatMap((appeal) => {
              const disposition = dispositionRows.get(appeal.dispositionId);
              return disposition === undefined ? [] : [{ appeal, disposition }];
            }),
        ),
      findAppeal: (appealId) => Promise.resolve(appealRows.get(appealId) ?? null),
      findDisposition: (dispositionId) =>
        Promise.resolve(dispositionRows.get(dispositionId) ?? null),
      resolveAppeal: (input) => {
        const existing = appealRows.get(input.appealId);
        if (existing === undefined || existing.status !== "open") return Promise.resolve(null);
        const resolved: ContentAppeal = {
          ...existing,
          status: input.status,
          reviewerId: input.reviewerId,
          decisionReason: input.decisionReason,
          decidedAt: input.now,
          misjudged: input.status === "accepted",
        };
        appealRows.set(input.appealId, resolved);
        return Promise.resolve(resolved);
      },
      markDispositionRevoked: (input) => {
        const existing = dispositionRows.get(input.dispositionId);
        if (existing !== undefined)
          dispositionRows.set(input.dispositionId, {
            ...existing,
            revokedAt: input.now,
            revokedBy: input.revokedBy,
            falsePositive: input.falsePositive,
          });
        return Promise.resolve();
      },
      notifyAppealResult: (appeal) => {
        notified.push(appeal);
        return Promise.resolve();
      },
    },
  };
}

export interface FakeReportNotifier {
  readonly notifier: { readonly notify: (report: ContentReport) => Promise<void> };
  readonly notified: ContentReport[];
}

/** 新举报通知 / 处理结果通知共用：只记下被通知的举报。 */
export function createFakeReportNotifier(): FakeReportNotifier {
  const notified: ContentReport[] = [];
  return {
    notified,
    notifier: {
      notify: (report) => {
        notified.push(report);
        return Promise.resolve();
      },
    },
  };
}
