/**
 * 运营台 API 的唯一出口（ADR-0283 §2）：与静态页同源的 `/api/ops/v1/*`。
 * 鉴权是自家的 `__Host-sigla_ops` 会话 cookie（ADR-0369 §3），页面不持有任何 token。
 */
import ky, { HTTPError } from "ky";

import type {
  OperatorCardWire,
  OpsAccessPageWire,
  OpsAuditPageWire,
  OpsLogFilter,
} from "./opsLogWire";
import type { OpsNamesWire, ReportOutcomeWire } from "./opsModerationWire";
import { OPS_SESSION_KEY, opsQueryClient } from "./opsQueryClient";
import { currentOpsPath, loginHref } from "./opsRedirect";

export type * from "./opsLogWire";
export type { OpsNamesWire, ReportOutcomeWire } from "./opsModerationWire";

export type OperatorRole = "reviewer" | "lead" | "access_admin";
export type OperatorStatus = "active" | "disabled";

/** 与 `contexts/users` 的 `OPERATOR_ROLES` 同序（本壳不 import context，见 eslint block 4a'''）。 */
export const OPERATOR_ROLES = [
  "reviewer",
  "lead",
  "access_admin",
] as const satisfies readonly OperatorRole[];

export const OPERATOR_ROLE_LABEL: Record<OperatorRole, string> = {
  reviewer: "Reviewer",
  lead: "Lead",
  access_admin: "Access admin",
};

export interface OperatorWire {
  operatorId: string;
  email: string;
  displayName: string;
  role: OperatorRole;
  status: OperatorStatus;
  personaUserId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 当前登录运营人员（`auth/me`，SIG-260）：壳只用这些字段决定身份展示与是否强制注册 TOTP。 */
export interface OpsMeWire {
  operatorId: string;
  displayName: string;
  email: string;
  role: OperatorRole;
  totpEnrolled: boolean;
  network: "mainnet" | "testnet";
}

export type ReportReason = "spam" | "harassment" | "scam" | "illegal" | "impersonation" | "other";

export type ReportTargetKind = "dm_message" | "group_message" | "user" | "group";

export interface ReportEvidenceWire {
  messageId: string;
  seq: number;
  senderId: string;
  kind: string;
  body: string | null;
  cardKind: string | null;
  cardRef: string | null;
  cardPayloadJson: string | null;
  replyToSeq: number | null;
  createdAt: string;
  editedAt: string | null;
  attachments: Array<{
    position: number;
    mime: string;
    size: number;
    width: number | null;
    height: number | null;
    evidenceKey: string | null;
  }>;
  reportedAt: string;
}

export interface ReportWire {
  reportId: string;
  reporterId: string;
  targetKind: ReportTargetKind;
  targetUserId: string | null;
  targetGroupId: string | null;
  targetChannelId: string | null;
  targetMessageId: string | null;
  reason: ReportReason;
  detail: string | null;
  evidence: ReportEvidenceWire | null;
  status: "open" | "resolved" | "dismissed";
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  claimedBy: string | null;
  claimedAt: string | null;
  /** 自建群 staff 对优先类举报的处理（不关单，运营复核）。 */
  groupHandledStatus?: "resolved" | "dismissed" | null;
  groupHandledBy?: string | null;
  groupHandledAt?: string | null;
}

export interface ReportQueueItemWire extends ReportWire {
  priority: boolean;
  deadlineAt: string;
  reporterCount: number;
  outcome: ReportOutcomeWire | null;
}

export interface ReportContextMessageWire {
  id: string;
  seq: number | null;
  senderId: string;
  body: string | null;
  moderation?: string;
  createdAt?: string;
}

export interface ReportDetailWire {
  report: ReportWire;
  context: ReportContextMessageWire[];
  radius: number;
  stats: {
    reporterCount: number;
    reasonCounts: Partial<Record<ReportReason, number>>;
  };
  outcome: ReportOutcomeWire | null;
  names: OpsNamesWire;
}

export type DispositionKindWire =
  | "message_remove"
  | "message_hold"
  | "member_timeout"
  | "member_kick"
  | "member_ban"
  | "social_suspend";

export interface DispositionWire {
  dispositionId: string;
  reportId: string | null;
  source: "operator" | "group_staff" | "system";
  reviewScope: "ops" | "group";
  kind: DispositionKindWire;
  targetUserId: string | null;
  targetGroupId: string | null;
  targetChannelId: string | null;
  targetSeq: number | null;
  targetMessageId: string | null;
  actorId: string;
  actorRole: string | null;
  reason: string;
  detail: string | null;
  expiresAt: string | null;
  evidenceJson: string | null;
  appealable: boolean;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  falsePositive: boolean;
}

export interface AppealWire {
  appealId: string;
  dispositionId: string;
  appellantId: string;
  reviewScope: "ops" | "group";
  groupId: string | null;
  originalActorId: string;
  status: "open" | "accepted" | "rejected";
  message: string;
  reviewerId: string | null;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
  slaDueAt: string;
  misjudged: boolean;
}

export interface AppealQueueItemWire extends AppealWire {
  disposition: DispositionWire;
  slaRemainingMs: number;
}

export type ReportActionKind =
  | "message_remove"
  | "message_hold"
  | "message_release"
  | "member_timeout"
  | "member_kick"
  | "member_ban"
  | "social_suspend";

/** 处置 = 原因类别 + 必填备注（ADR-0283 §7）；禁言 / 撤权带期限（撤权 null = 无期限，仅 lead+）。 */
export interface ReportActionWire {
  action: ReportActionKind;
  reason: ReportReason;
  note: string;
  durationSeconds?: number | null;
}

// ── 群与用户（SIGLA-2313 → 照稿还原 SIGLA-2345）──────────────────────────────────────────────────

export interface OpsUserWire {
  userId: string;
  walletAddress: string;
  displayName: string | null;
  username: string | null;
  createdAt: string;
  deactivatedAt: string | null;
}

export type OpsUserMatch = "address" | "userId" | "username";

export interface OpsUserReportWire {
  reportId: string;
  reporterId: string;
  targetKind: ReportTargetKind;
  targetUserId: string | null;
  targetGroupId: string | null;
  targetChannelId: string | null;
  targetMessageId: string | null;
  reason: ReportReason;
  status: "open" | "resolved" | "dismissed";
  createdAt: string;
  resolvedAt: string | null;
}

export interface OpsUserDetailWire {
  user: OpsUserWire;
  /** 这是某个运营人员绑定的运营账号（ADR-0283 §6）。 */
  operator: {
    operatorId: string;
    displayName: string;
    role: OperatorRole;
    status: OperatorStatus;
  } | null;
  facts: {
    trustTier: "new" | "standard" | "verified" | null;
    hasTraded: boolean | null;
    groupsJoined: number;
    groupsOwned: number;
    communityTermsVersion: number | null;
    communityTermsAcceptedAt: string | null;
  };
  suspension: {
    active: boolean;
    suspendedAt: string | null;
    until: string | null;
    dispositionId: string | null;
    reportId: string | null;
    by: string | null;
    byRole: OperatorRole | null;
    reason: ReportReason | null;
    note: string | null;
  };
  dispositions: Array<DispositionWire & { appealStatus: AppealWire["status"] | null }>;
  reported: OpsUserReportWire[];
  filed: OpsUserReportWire[];
  names: OpsNamesWire;
}

export type OpsGroupLifecycle = "virtual" | "active" | "archived" | "deleted";
export type OpsGroupOrigin = "asset" | "outcome" | "user";
export type OpsGroupLabel = "official" | "scam" | "impersonation";

export interface OpsGroupListRowWire {
  groupId: string | null;
  groupKey: string | null;
  name: string;
  origin: OpsGroupOrigin;
  visibility: "public" | "private";
  officialGroup: boolean;
  official: boolean;
  scam: boolean;
  impersonation: boolean;
  lifecycle: OpsGroupLifecycle;
  takenDown: boolean;
  memberCount: number;
  messages24h: number;
  matchedMarkets: Array<{ ref: string; label: string }>;
}

export interface OpsGroupAuditWire {
  auditId: string;
  action: string;
  actorId: string;
  actorKind: "member" | "operator" | "system";
  actorRole: string | null;
  operatorId: string | null;
  via: "console" | "persona" | null;
  targetUserId: string | null;
  channelId: string | null;
  seq: number | null;
  messageId: string | null;
  reason: string;
  detail: string | null;
  expiresAt: string | null;
  change:
    | { kind: "label"; label: OpsGroupLabel; on: boolean }
    | { kind: "role"; role: string }
    | { kind: "override"; field: string; from: string | null; to: string | null }
    | null;
  createdAt: string;
}

export interface OpsGroupStaffWire {
  userId: string;
  role: "owner" | "admin" | "moderator" | "member";
  joinedAt: string;
  appointedBy: { operatorId: string | null; actorId: string; at: string } | null;
}

export interface OpsGroupDetailWire {
  group: {
    groupId: string;
    groupKey: string | null;
    name: string;
    origin: OpsGroupOrigin;
    visibility: "public" | "private";
    official: boolean;
    scam: boolean;
    impersonation: boolean;
    lifecycle: Exclude<OpsGroupLifecycle, "virtual">;
    /** 运营建的官方群（origin user + owner = Sigla 系统身份）。 */
    officialGroup: boolean;
    ownerId: string | null;
    memberCount: number;
    messages24h: number;
    createdAt: string;
    archivedAt: string | null;
    untradableSince: string | null;
    deletedAt: string | null;
    deletedReason: "dissolved" | "taken_down" | "retention" | null;
    deletesAt: string | null;
    takedown: { at: string; by: string | null; reason: string | null; deletesAt: string } | null;
    templateKind: AutoGroupTemplateKindWire | null;
    templateVersion: number | null;
    overriddenFields: number;
    redirectGroupId: string | null;
    redirectName: string | null;
    channels: Array<{ channelId: string; name: string; audience: string }>;
  };
  bindings: Array<{
    marketRef: string;
    label: string;
    source: "auto" | "operator";
    boundAt: string;
    tradable: boolean | null;
  }>;
  staff: OpsGroupStaffWire[];
  audit: OpsGroupAuditWire[];
  names: OpsNamesWire;
}

export interface OpsVirtualGroupWire extends OpsGroupListRowWire {
  templateKind: AutoGroupTemplateKindWire;
  templateVersion: number;
}

export interface OpsLabelInput {
  label: OpsGroupLabel;
  on: boolean;
  reason?: ReportReason;
  note: string;
}

export type AutoGroupTemplateKindWire = "asset" | "outcome";

/** 模板审核配置（ADR-0282 §2；键名与服务端 `GroupModerationConfig` 一致）。 */
export interface OpsModerationWire {
  joinCooldownSeconds: number;
  rateLimitWindowSeconds: number;
  rateLimitMessages: number;
  newMemberRateLimitMessages: number;
  duplicateWindowSeconds: number;
  autoModWindowSeconds: number;
  autoModDenials: number;
  autoModMuteSeconds: number;
  defaultSlowModeSeconds: number;
  raidJoinPerMinute: number;
  raidJoinMultiplier: number;
  raidDurationSeconds: number;
  mentionLimit: number;
  newMemberMentionLimit: number;
  autoHoldReports: number;
}

export interface OpsAutoGroupTemplateWire {
  kind: AutoGroupTemplateKindWire;
  version: number;
  defaultChannelName: string;
  staffChannelName: string;
  rules: string;
  moderation: OpsModerationWire;
  linkHosts: string[];
  blockedTerms: string[];
}

/** 单群覆盖（只含覆盖过的项）。 */
export interface OpsTemplateOverridesWire {
  defaultChannelName?: string;
  staffChannelName?: string;
  rules?: string;
  linkHosts?: string[];
  blockedTerms?: string[];
  moderation?: Partial<OpsModerationWire>;
}

export type PlatformTermKindWire = "literal" | "wildcard" | "regex";

export interface OpsPlatformTermEntryWire {
  kind: PlatformTermKindWire;
  pattern: string;
  samples: { match: string[]; noMatch: string[] };
  addedBy: string;
  addedAt: string;
}

/** 新词条（加入者与时刻由服务端填）。 */
export type OpsPlatformTermDraftWire = Pick<OpsPlatformTermEntryWire, "kind" | "pattern"> & {
  samples?: { match: string[]; noMatch: string[] };
};

export type PlatformTermErrorWire =
  | "EMPTY_PATTERN"
  | "PATTERN_TOO_LONG"
  | "INVALID_REGEX"
  | "NESTED_REPEAT"
  | "MISSING_SAMPLES"
  | "SAMPLE_FAILED";

export interface OpsPlatformTermCheckWire {
  error: PlatformTermErrorWire | null;
  samples: Array<{ text: string; expected: "match" | "noMatch"; matched: boolean; pass: boolean }>;
}

export interface OpsGroupConfigOverviewWire {
  templates: OpsAutoGroupTemplateWire[];
  usage: Record<AutoGroupTemplateKindWire, number>;
  overrideCounts: Record<AutoGroupTemplateKindWire, Record<string, number>>;
  blockedTerms: { version: number; entries: OpsPlatformTermEntryWire[] };
  linkAllowlist: { version: number; hosts: string[] };
  blockedLinkHosts: string[];
  names: { operators: Record<string, string> };
}

/** 版本历史一行（谁、何时、原因；改了什么由页面逐版本对比）。 */
export interface OpsConfigVersionWire {
  version: number;
  createdAt: string;
  createdBy: string;
  reason: string | null;
}

export interface OpsVersionsWire<T> {
  versions: Array<OpsConfigVersionWire & T>;
  names: { operators: Record<string, string> };
}

export interface OpsGroupConfigDetailWire {
  groupKey: string | null;
  config: {
    templateKind: AutoGroupTemplateKindWire | null;
    overridesJson: string | null;
    redirectGroupId: string | null;
    redirectName: string | null;
    official: boolean;
    origin: "asset" | "outcome" | "user";
  };
  overrides: OpsTemplateOverridesWire;
  overriddenFields: string[];
  template: OpsAutoGroupTemplateWire | null;
  effective: OpsAutoGroupTemplateWire | null;
}

export interface OpsBindingWire {
  marketRef: string;
  label: string;
  source: "auto" | "operator" | "computed";
  boundAt: string | null;
  tradable: boolean | null;
}

export interface OpsBindingGroupWire {
  groupId: string | null;
  groupKey: string;
  name: string;
  origin: OpsGroupOrigin;
  lifecycle: OpsGroupLifecycle;
  official: boolean;
  memberCount: number;
  recurring: boolean;
  bindings: OpsBindingWire[];
}

export interface OpsOfficialGroupInput {
  name: string;
  description: string | null;
  visibility: "public" | "private";
  approvalRequired: boolean;
  defaultChannelName: string;
  channels: Array<{
    name: string;
    audience: "members" | "staff";
    postPolicy: "everyone" | "staff";
  }>;
  reason: string;
}

const BASE = "/api/ops/v1";
const AUTH_BASE = `${BASE}/auth`;

/** 从响应体取服务端错误码（不消费原响应，交给 ky 继续抛错）。 */
async function responseErrorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.clone().json();
    if (typeof body === "object" && body !== null && "error" in body) {
      const code = body.error;
      return typeof code === "string" ? code : null;
    }
  } catch {
    // 非 JSON / 空体：没有错误码。
  }
  return null;
}

/**
 * 会话失效的全局分流（SIG-262）：
 *  - 其它运营 API 401 `UNAUTHORIZED` → 清本地状态并跳 `/login?next=<当前路径>`；
 *  - 403 `OPERATOR_DENIED` → 会话缓存改「无权限」，由 AuthGate 画 No access（不跳登录，避免停用者循环）；
 *  - `auth/me` 的 401 留给 AuthGate（登录页 / 注册页各自决定去哪）。
 */
const api = ky.create({
  retry: 0,
  timeout: 15_000,
  hooks: {
    afterResponse: [
      async ({ request, response }) => {
        if (response.status !== 401 && response.status !== 403) return response;
        const code = await responseErrorCode(response);
        if (response.status === 403 && code === "OPERATOR_DENIED") {
          opsQueryClient.setQueryData<{ kind: "denied"; code: string }>(OPS_SESSION_KEY, {
            kind: "denied",
            code,
          });
          return response;
        }
        if (
          response.status === 401 &&
          code === "UNAUTHORIZED" &&
          !new URL(request.url).pathname.endsWith("/auth/me")
        ) {
          opsQueryClient.clear();
          window.location.assign(loginHref(currentOpsPath()));
        }
        return response;
      },
    ],
  },
});

export interface OpsLoginResultWire {
  operator: Pick<OpsMeWire, "operatorId" | "displayName" | "email" | "role">;
  role: OperatorRole;
}

/** 认证端点（ADR-0369 §2–§6，SIG-260）：登录前也要能打，故不经过运营会话门。 */
export const opsAuthApi = {
  me: () => api.get(`${AUTH_BASE}/me`).json<OpsMeWire>(),
  startOtp: (input: { email: string; turnstileToken: string }) =>
    api.post(`${AUTH_BASE}/otp/start`, { json: input }).json<{ ok: true }>(),
  verifyOtp: (input: { email: string; code: string }) =>
    api
      .post(`${AUTH_BASE}/otp/verify`, { json: input })
      .json<{ challenge: string; expiresAt: string }>(),
  totp: (input: { challenge: string; code: string }) =>
    api.post(`${AUTH_BASE}/totp`, { json: input }).json<OpsLoginResultWire>(),
  recovery: (input: { challenge: string; code: string }) =>
    api.post(`${AUTH_BASE}/recovery`, { json: input }).json<OpsLoginResultWire>(),
  enrollStart: () =>
    api.post(`${AUTH_BASE}/totp/enroll/start`).json<{ otpauthUrl: string; secret: string }>(),
  enrollConfirm: (code: string) =>
    api
      .post(`${AUTH_BASE}/totp/enroll/confirm`, { json: { code } })
      .json<{ recoveryCodes: string[] }>(),
  /** 重置他人 TOTP（仅 access_admin；备注进审计）：删凭据 + 恢复码 + 目标全部会话。 */
  resetTotp: (operatorId: string, note: string) =>
    api
      .post(`${AUTH_BASE}/totp/reset`, { json: { operatorId, note } })
      .json<{ operatorId: string }>(),
  logout: () => api.post(`${AUTH_BASE}/logout`).then(() => undefined),
};

/** 举报 / 申诉队列一页的条数（服务端上限 100）；总数另给，计数不受它截断。 */
export const OPS_QUEUE_PAGE = 100;

export const opsApi = {
  operators: () =>
    api.get(`${BASE}/operators`).json<{
      operators: OperatorWire[];
      /** 运营账号 userId → 名字（用户名 / 显示名）。 */
      accounts: OpsNamesWire["users"];
    }>(),
  operatorCards: () => api.get(`${BASE}/operator-cards`).json<{ operators: OperatorCardWire[] }>(),
  addOperator: (input: Pick<OperatorWire, "email" | "displayName" | "role"> & { note: string }) =>
    api.post(`${BASE}/operators`, { json: input }).json<{ operator: OperatorWire }>(),
  changeOperator: (
    operatorId: string,
    change: Partial<Pick<OperatorWire, "role" | "status">> & { note: string },
  ) =>
    api
      .patch(`${BASE}/operators/${encodeURIComponent(operatorId)}`, { json: change })
      .json<{ operator: OperatorWire; releasedClaims: number }>(),
  bindOperatorAccount: (operatorId: string, input: { user: string; note: string }) =>
    api
      .put(`${BASE}/operators/${encodeURIComponent(operatorId)}/account`, { json: input })
      .json<{ operator: OperatorWire }>(),
  unbindOperatorAccount: (operatorId: string, input: { note: string }) =>
    api
      .delete(`${BASE}/operators/${encodeURIComponent(operatorId)}/account`, { json: input })
      .json<{ operator: OperatorWire }>(),
  audit: (filter: OpsLogFilter, before: string | null) =>
    api.get(`${BASE}/audit`, { searchParams: logParams(filter, before) }).json<OpsAuditPageWire>(),
  accessLog: (filter: OpsLogFilter, before: string | null) =>
    api
      .get(`${BASE}/access-log`, { searchParams: logParams(filter, before) })
      .json<OpsAccessPageWire>(),
  reports: (status: string, offset: number) =>
    api
      .get(`${BASE}/reports`, {
        searchParams: { status, limit: String(OPS_QUEUE_PAGE), offset: String(offset) },
      })
      .json<{ reports: ReportQueueItemWire[]; total: number; names: OpsNamesWire }>(),
  report: (reportId: string) =>
    api.get(`${BASE}/reports/${encodeURIComponent(reportId)}`).json<ReportDetailWire>(),
  claimReport: (reportId: string) =>
    api
      .post(`${BASE}/reports/${encodeURIComponent(reportId)}/claim`)
      .json<{ report: ReportWire }>(),
  releaseReport: (reportId: string) =>
    api.delete(`${BASE}/reports/${encodeURIComponent(reportId)}/claim`).then(() => undefined),
  actOnReport: (reportId: string, action: ReportActionWire) =>
    api
      .post(`${BASE}/reports/${encodeURIComponent(reportId)}/actions`, { json: action })
      .json<{ disposition: DispositionWire | null; report: ReportWire | null }>(),
  resolveReport: (reportId: string, status: "resolved" | "dismissed", reason: string) =>
    api
      .post(`${BASE}/reports/${encodeURIComponent(reportId)}/status`, { json: { status, reason } })
      .json<{ report: ReportWire }>(),
  appeals: (status: string, offset: number) =>
    api
      .get(`${BASE}/appeals`, {
        searchParams: { status, limit: String(OPS_QUEUE_PAGE), offset: String(offset) },
      })
      .json<{
        appeals: AppealQueueItemWire[];
        total: number;
        hiddenCount: number;
        names: OpsNamesWire;
      }>(),
  appeal: (appealId: string) =>
    api.get(`${BASE}/appeals/${encodeURIComponent(appealId)}`).json<{
      appeal: AppealWire;
      disposition: DispositionWire | null;
      slaRemainingMs: number;
      names: OpsNamesWire;
    }>(),
  decideAppeal: (appealId: string, decision: "accepted" | "rejected", reason: string) =>
    api
      .post(`${BASE}/appeals/${encodeURIComponent(appealId)}/decision`, {
        json: { decision, reason },
      })
      .json<{ appeal: AppealWire; revoked: boolean }>(),
  users: (q: string) =>
    api
      .get(`${BASE}/users`, { searchParams: { q } })
      .json<{ matchedBy: OpsUserMatch; users: OpsUserWire[] }>(),
  user: (userId: string) =>
    api.get(`${BASE}/users/${encodeURIComponent(userId)}`).json<OpsUserDetailWire>(),
  suspendUser: (
    userId: string,
    input:
      | { suspended: true; reason: ReportReason; note: string; durationSeconds: number | null }
      | { suspended: false; note: string },
  ) =>
    api
      .put(`${BASE}/users/${encodeURIComponent(userId)}/dm-suspension`, { json: input })
      .json<{ suspended: boolean; suspendedAt: string | null; until: string | null }>(),
  groups: (by: "market" | "key" | "id", q: string) =>
    api
      .get(`${BASE}/groups`, { searchParams: { by, q } })
      .json<{ groups: OpsGroupListRowWire[] }>(),
  group: (groupId: string) =>
    api.get(`${BASE}/groups/${encodeURIComponent(groupId)}`).json<OpsGroupDetailWire>(),
  groupByKey: (groupKey: string) =>
    api
      .get(`${BASE}/group-keys/${encodeURIComponent(groupKey)}`)
      .json<{ groupId: string | null; virtual: OpsVirtualGroupWire | null }>(),
  setGroupLabel: (groupId: string, input: OpsLabelInput) =>
    api
      .put(`${BASE}/groups/${encodeURIComponent(groupId)}/flags`, { json: input })
      .json<{ official: boolean; scam: boolean; impersonation: boolean }>(),
  setVirtualGroupLabel: (groupKey: string, input: OpsLabelInput) =>
    api
      .put(`${BASE}/group-keys/${encodeURIComponent(groupKey)}/flags`, { json: input })
      .json<{ groupId: string; official: boolean; scam: boolean; impersonation: boolean }>(),
  takeDownGroup: (groupId: string, reason: ReportReason, note: string) =>
    api
      .post(`${BASE}/groups/${encodeURIComponent(groupId)}/ban`, { json: { reason, note } })
      .json<{ banned: boolean; archivedAt: string | null }>(),
  undoTakedown: (groupId: string, note: string) =>
    api
      .delete(`${BASE}/groups/${encodeURIComponent(groupId)}/ban`, { json: { note } })
      .json<{ banned: boolean; archivedAt: string | null }>(),
  groupConfig: () => api.get(`${BASE}/group-config`).json<OpsGroupConfigOverviewWire>(),
  templateVersions: (kind: AutoGroupTemplateKindWire) =>
    api
      .get(`${BASE}/group-config/templates/${kind}/versions`)
      .json<OpsVersionsWire<{ template: OpsAutoGroupTemplateWire }>>(),
  overriddenGroups: (kind: AutoGroupTemplateKindWire, field: string) =>
    api
      .get(`${BASE}/group-config/templates/${kind}/overrides/${encodeURIComponent(field)}`)
      .json<{ groups: Array<{ groupId: string; name: string | null }> }>(),
  saveTemplate: (
    kind: AutoGroupTemplateKindWire,
    template: Omit<OpsAutoGroupTemplateWire, "kind" | "version">,
    reason: string,
    restoredFrom: number | null,
  ) =>
    api
      .put(`${BASE}/group-config/templates/${kind}`, {
        json: { template, reason, ...(restoredFrom === null ? {} : { restoredFrom }) },
      })
      .json<{ template: OpsAutoGroupTemplateWire }>(),
  checkBlockedTerm: (draft: OpsPlatformTermDraftWire) =>
    api
      .post(`${BASE}/group-config/platform/blocked-terms/check`, { json: draft })
      .json<OpsPlatformTermCheckWire>(),
  blockedTermVersions: () =>
    api
      .get(`${BASE}/group-config/platform/blocked-terms/versions`)
      .json<OpsVersionsWire<{ entries: OpsPlatformTermEntryWire[] }>>(),
  saveBlockedTerms: (
    entries: Array<OpsPlatformTermEntryWire | OpsPlatformTermDraftWire>,
    reason: string,
    change: string,
  ) =>
    api
      .put(`${BASE}/group-config/platform/blocked-terms`, { json: { entries, reason, change } })
      .json<{ blockedTerms: { version: number; entries: OpsPlatformTermEntryWire[] } }>(),
  linkAllowlistVersions: () =>
    api
      .get(`${BASE}/group-config/platform/link-allowlist/versions`)
      .json<OpsVersionsWire<{ hosts: string[] }>>(),
  saveLinkAllowlist: (hosts: string[], reason: string, change: string) =>
    api
      .put(`${BASE}/group-config/platform/link-allowlist`, { json: { hosts, reason, change } })
      .json<{ linkAllowlist: { version: number; hosts: string[] } }>(),
  groupConfigDetail: (groupId: string) =>
    api
      .get(`${BASE}/groups/${encodeURIComponent(groupId)}/config`)
      .json<OpsGroupConfigDetailWire>(),
  setTemplateOverride: (
    groupId: string,
    input: { field: string; value: Record<string, unknown> | null; note: string },
  ) =>
    api
      .patch(`${BASE}/groups/${encodeURIComponent(groupId)}/template-overrides`, { json: input })
      .json<{ overriddenFields: string[] }>(),
  groupBindings: (q: string) =>
    api
      .get(`${BASE}/group-bindings`, { searchParams: { q } })
      .json<{ by: "market" | "key"; groups: OpsBindingGroupWire[] }>(),
  moveBindings: (input: {
    action: "move" | "split";
    fromGroupKey: string;
    marketRefs: string[];
    targetGroupKey: string;
    note: string;
  }) =>
    api.post(`${BASE}/group-bindings/move`, { json: input }).json<{
      moved: number;
      archived: boolean;
      targetGroupId: string | null;
      targetGroupKey: string;
    }>(),
  mergeGroup: (input: { fromGroupKey: string; targetGroupKey: string; note: string }) =>
    api
      .post(`${BASE}/group-bindings/merge`, { json: input })
      .json<{ moved: number; targetGroupId: string; targetGroupKey: string }>(),
  setModerator: (
    groupId: string,
    input: { user: string; role: "moderator" | "member"; note: string },
  ) =>
    api
      .post(`${BASE}/groups/${encodeURIComponent(groupId)}/moderator`, { json: input })
      .json<{ role: string; userId: string }>(),
  createOfficialGroup: (input: OpsOfficialGroupInput) =>
    api
      .post(`${BASE}/groups`, { json: input })
      .json<{ groupId: string; defaultChannelId: string }>(),
  setOfficialGroupIcon: (groupId: string, file: Blob) =>
    api
      .put(`${BASE}/groups/${encodeURIComponent(groupId)}/icon`, { body: file })
      .json<{ iconUrl: string }>(),
};

/** 证据图片副本经 Worker 读私有 R2（SIGLA-2344）；同源相对路径，读一次服务端记一条访问日志。 */
export function reportEvidenceUrl(reportId: string, position: number): string {
  return `${BASE}/reports/${encodeURIComponent(reportId)}/evidence/${String(position)}`;
}

function logParams(filter: OpsLogFilter, before: string | null): Record<string, string> {
  const params: Record<string, string> = { limit: "50" };
  if (filter.operatorId !== "") params["operatorId"] = filter.operatorId;
  if (filter.targetId !== "") params["targetId"] = filter.targetId;
  if (filter.since !== null) params["since"] = filter.since;
  if (filter.until !== null) params["until"] = filter.until;
  if (before !== null) params["before"] = before;
  return params;
}

/** 服务端错误体恒为 `{ error: CODE }`；取出 CODE 给界面显示。 */
export function opsErrorCode(error: unknown): string {
  if (error instanceof HTTPError) {
    // ky 2 已把错误体读进 `error.data`（body 已被消费，不能再 `response.json()`）。
    const body: unknown = error.data;
    const code =
      typeof body === "object" && body !== null && "error" in body ? body.error : undefined;
    return typeof code === "string" ? code : `HTTP ${error.response.status}`;
  }
  return error instanceof Error ? error.message : "UNKNOWN_ERROR";
}
