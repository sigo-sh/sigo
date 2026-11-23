import { describe, expect, expectTypeOf, it } from "vitest";

import type { DmTermsState } from "./application/ports/dmTransport";
import * as contract from "./contract";
import type { DmCard } from "./domain/dm/dmCard";
import { DM_ENTRY_MODES } from "./domain/dm/dmEligibility";
import { DM_IMAGE_MIME_TYPES } from "./domain/dm/dmMedia";
import { DM_REQUEST_SPAM_SIGNALS } from "./domain/dm/requestPolicy";
import { GROUP_SEARCH_MIN_QUERY_LENGTH } from "./domain/group/groupDiscovery";
import { GROUP_MODERATION_REASONS } from "./domain/group/groupModeration";
import type { ContentReport, ReportMessageEvidence } from "./domain/reports/contentReports";
import {
  DISPOSITION_KINDS,
  type ContentAppeal,
  type ContentDisposition,
  type GroupNoticeAppealStatus,
} from "./domain/reports/dispositions";
import {
  ATTACHMENT_KINDS,
  CARD_KINDS,
  CHANNEL_AUDIENCES,
  CHANNEL_KINDS,
  CHANNEL_POST_POLICIES,
  GROUP_NOTIFY_LEVELS,
  GROUP_ORIGINS,
  GROUP_ROLES,
  GROUP_VISIBILITIES,
  MESSAGE_KINDS,
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TARGET_KINDS,
} from "./domain/social.types";
import {
  DM_POLICIES,
  GROUP_INVITE_POLICIES,
  type SocialSettingsView,
} from "./domain/socialSettings";
import type { GroupReportView } from "./domain/value-objects/groupProtocol";

// 契约不能 import domain（ESLint `contract-boundary`），封闭枚举与领域实体在两边各存一份；这里守两边同值 / 同形状——
// 加一档只改一边会红。
const sorted = (values: readonly string[]) => [...values].sort();

describe("contract ↔ domain 封闭枚举同值", () => {
  it.each([
    ["GROUP_ROLES", contract.GROUP_ROLE_VALUES, GROUP_ROLES],
    ["GROUP_ORIGINS", contract.GROUP_ORIGIN_VALUES, GROUP_ORIGINS],
    ["CHANNEL_AUDIENCES", contract.CHANNEL_AUDIENCE_VALUES, CHANNEL_AUDIENCES],
    ["CHANNEL_POST_POLICIES", contract.CHANNEL_POST_POLICY_VALUES, CHANNEL_POST_POLICIES],
    ["GROUP_VISIBILITIES", contract.GROUP_VISIBILITY_VALUES, GROUP_VISIBILITIES],
    ["GROUP_NOTIFY_LEVELS", contract.GROUP_NOTIFY_LEVEL_VALUES, GROUP_NOTIFY_LEVELS],
    ["CHANNEL_KINDS", contract.CHANNEL_KIND_VALUES, CHANNEL_KINDS],
    ["MESSAGE_KINDS", contract.MESSAGE_KIND_VALUES, MESSAGE_KINDS],
    ["CARD_KINDS", contract.CARD_KIND_VALUES, CARD_KINDS],
    ["ATTACHMENT_KINDS", contract.ATTACHMENT_KIND_VALUES, ATTACHMENT_KINDS],
    ["REPORT_TARGET_KINDS", contract.REPORT_TARGET_KIND_VALUES, REPORT_TARGET_KINDS],
    ["REPORT_REASONS", contract.REPORT_REASON_VALUES, REPORT_REASONS],
    ["REPORT_STATUSES", contract.REPORT_STATUS_VALUES, REPORT_STATUSES],
    ["DM_ENTRY_MODES", contract.DM_ENTRY_MODE_VALUES, DM_ENTRY_MODES],
    ["DM_POLICIES", contract.DM_POLICY_VALUES, DM_POLICIES],
    ["GROUP_INVITE_POLICIES", contract.GROUP_INVITE_POLICY_VALUES, GROUP_INVITE_POLICIES],
    ["DM_REQUEST_SPAM_SIGNALS", contract.DM_REQUEST_SPAM_SIGNAL_VALUES, DM_REQUEST_SPAM_SIGNALS],
    ["DM_IMAGE_MIME_TYPES", contract.DM_IMAGE_MIME_VALUES, DM_IMAGE_MIME_TYPES],
    ["DISPOSITION_KINDS", contract.DISPOSITION_KIND_VALUES, DISPOSITION_KINDS],
  ] as const)("%s", (_name, wire, domain) => {
    expect(sorted(wire)).toEqual(sorted(domain));
  });

  it("群处置原因 = 举报原因 + automod", () => {
    const shape = contract.moderateGroupMessageEndpoint.request.shape;
    expect(sorted(shape.reason.options)).toEqual(sorted(GROUP_MODERATION_REASONS));
  });

  it("群搜索最小查询长度", () => {
    expect(contract.GROUP_SEARCH_MIN_QUERY_LENGTH).toBe(GROUP_SEARCH_MIN_QUERY_LENGTH);
  });
});

describe("contract ↔ domain 实体同形状（类型层）", () => {
  it("线上读模型与 domain 实体互相可赋值（双向 toMatchTypeOf）", () => {
    expectTypeOf<contract.Wire<typeof contract.dmCardSchema>>().toMatchTypeOf<DmCard>();
    expectTypeOf<DmCard>().toMatchTypeOf<contract.Wire<typeof contract.dmCardSchema>>();
    expectTypeOf<
      contract.Wire<typeof contract.contentAppealSchema>
    >().toMatchTypeOf<ContentAppeal>();
    expectTypeOf<ContentAppeal>().toMatchTypeOf<
      contract.Wire<typeof contract.contentAppealSchema>
    >();
    expectTypeOf<
      contract.Wire<typeof contract.contentDispositionSchema>
    >().toMatchTypeOf<ContentDisposition>();
    expectTypeOf<ContentDisposition>().toMatchTypeOf<
      contract.Wire<typeof contract.contentDispositionSchema>
    >();
    expectTypeOf<
      contract.Wire<typeof contract.reportMessageEvidenceSchema>
    >().toMatchTypeOf<ReportMessageEvidence>();
    expectTypeOf<ReportMessageEvidence>().toMatchTypeOf<
      contract.Wire<typeof contract.reportMessageEvidenceSchema>
    >();
    expectTypeOf<
      contract.Wire<typeof contract.socialSettingsViewSchema>
    >().toMatchTypeOf<SocialSettingsView>();
    expectTypeOf<SocialSettingsView>().toMatchTypeOf<
      contract.Wire<typeof contract.socialSettingsViewSchema>
    >();
    expectTypeOf<contract.Wire<typeof contract.dmTermsStateSchema>>().toMatchTypeOf<DmTermsState>();
    expectTypeOf<DmTermsState>().toMatchTypeOf<contract.Wire<typeof contract.dmTermsStateSchema>>();
    expectTypeOf<
      NonNullable<contract.Wire<typeof contract.groupNoticeViewSchema>["appealStatus"]>
    >().toEqualTypeOf<GroupNoticeAppealStatus>();
    // 群举报视图 = 统一举报去掉举报人身份与内部处理字段 + staff 视角字段。
    expectTypeOf<GroupReportView>().toMatchTypeOf<
      Omit<
        ContentReport,
        | "reporterId"
        | "resolvedBy"
        | "claimedBy"
        | "claimedAt"
        | "groupHandledStatus"
        | "groupHandledBy"
        | "groupHandledAt"
        | "reporterNumber"
      >
    >();
  });
});
