import { beforeEach, describe, expect, it } from "vitest";

import {
  BUILT_IN_AUTO_GROUP_TEMPLATES,
  type AutoGroupTemplateKind,
} from "../../../domain/group/autoGroupTemplate";
import type { ContentAppeal } from "../../../domain/reports/dispositions";
import { COMMUNITY_TERMS_VERSION, DEFAULT_SOCIAL_SETTINGS } from "../../../domain/socialSettings";
import type { GroupNoticeView } from "../../../domain/value-objects/groupProtocol";
import { createFakeGroupHost, type FakeGroupHost } from "../../../testing/fakeGroupHost";
import {
  createFakeSocialStanding,
  type FakeSocialStanding,
} from "../../../testing/fakeSocialStanding";
import type { GroupAuthorityView } from "../groupAuthority";
import { createGroupViewPresenter, type GroupViewPresenter } from "./groupViewPresenter";

const NOW = "2026-11-17T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY_MS = 24 * 60 * 60 * 1000;
const GROUP = "grp_01KS1G1A0000000000000000AA";

let standing: FakeSocialStanding;
let groups: FakeGroupHost;
let templateCalls: AutoGroupTemplateKind[];
let boundMarketCalls: string[];
let appeals: Pick<ContentAppeal, "dispositionId" | "status">[];
let presenter: GroupViewPresenter;

function seedUser(userId: string, options: { readonly accepted?: boolean } = {}) {
  standing.users.set(userId, {
    createdAt: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    walletAddress: `0x${userId}`,
    username: userId,
    usernameAcquiredAt: null,
    badge: "none",
  });
  standing.settings.set(userId, {
    ...DEFAULT_SOCIAL_SETTINGS,
    userId,
    communityTermsAcceptedAt: options.accepted === false ? null : NOW,
    communityTermsVersion: options.accepted === false ? null : COMMUNITY_TERMS_VERSION,
  });
}

/** 群 DO 里的自建群（owner = "owner"），返回 userId 视角的 DO 视图。 */
async function userGroupView(userId: string | null): Promise<GroupAuthorityView> {
  await groups.host.create(GROUP, {
    groupId: GROUP,
    defaultChannelId: "ch_01KS1G1A0000000000000000AB",
    name: "Alpha",
    ownerId: "owner",
    now: NOW,
    nowMs: NOW_MS,
    ownerSnapshot: {
      trustTier: "verified",
      snapshotAtMs: NOW_MS,
      suspended: false,
      termsAccepted: true,
    },
  });
  const view = await groups.host.view(GROUP, userId);
  if (view === null) throw new Error("no view");
  return view;
}

beforeEach(() => {
  standing = createFakeSocialStanding({ nowMs: NOW_MS });
  groups = createFakeGroupHost({ nowMs: NOW_MS });
  templateCalls = [];
  boundMarketCalls = [];
  appeals = [];
  presenter = createGroupViewPresenter({
    templates: (kind) => {
      templateCalls.push(kind);
      return Promise.resolve(BUILT_IN_AUTO_GROUP_TEMPLATES[kind]);
    },
    boundMarkets: (groupId) => {
      boundMarketCalls.push(groupId);
      return Promise.resolve(["perp:BTC"]);
    },
    appeals: { findAppealsByDispositions: () => Promise.resolve(appeals) },
    standing: standing.standing,
  });
});

describe("createGroupViewPresenter", () => {
  it("自建群不查绑定市场与模板（调用 0 次），boundMarkets = []、无群规", async () => {
    const view = await presenter.presentFor(await userGroupView("owner"), "owner", NOW_MS);
    expect(boundMarketCalls).toHaveLength(0);
    expect(templateCalls).toHaveLength(0);
    expect(view.boundMarkets).toEqual([]);
    expect(view.rules).toBeNull();
  });

  it("自动群查一次绑定市场，并按模板现取群规", async () => {
    const auto: GroupAuthorityView = {
      ...(await userGroupView(null)),
      origin: "asset",
      autoTemplate: { kind: "asset", overrides: {} },
    };
    const view = await presenter.presentFor(auto, null, NOW_MS);
    expect(boundMarketCalls).toEqual([GROUP]);
    expect(templateCalls).toEqual(["asset"]);
    expect(view.boundMarkets).toEqual(["perp:BTC"]);
    expect(view.rules).toBe(BUILT_IN_AUTO_GROUP_TEMPLATES.asset.rules);
  });

  it("处置通知：截止 = 处置时刻 + 7 天，带本人申诉状态", async () => {
    const createdAt = new Date(NOW_MS - DAY_MS).toISOString();
    const notice = (noticeId: string): GroupNoticeView => ({
      noticeId,
      kind: "timeout",
      reason: "spam",
      expiresAt: null,
      appealable: true,
      channelId: null,
      seq: null,
      createdAt,
    });
    seedUser("owner");
    appeals = [{ dispositionId: "n_open", status: "open" }];
    const view = await presenter.presentFor(
      { ...(await userGroupView("owner")), notices: [notice("n_open"), notice("n_none")] },
      "owner",
      NOW_MS,
    );
    const deadline = new Date(Date.parse(createdAt) + 7 * DAY_MS).toISOString();
    expect(view.notices).toEqual([
      { ...notice("n_open"), appealDeadline: deadline, appealStatus: "open" },
      { ...notice("n_none"), appealDeadline: deadline, appealStatus: "available" },
    ]);
  });

  it("未登录 termsAccepted = true；登录未同意 = false", async () => {
    const guestView = await presenter.presentFor(await userGroupView(null), null, NOW_MS);
    expect(guestView.termsAccepted).toBe(true);
    seedUser("guest", { accepted: false });
    const signedIn = await presenter.presentFor(await userGroupView("guest"), "guest", NOW_MS);
    expect(signedIn.termsAccepted).toBe(false);
  });

  it("能力按运营人员目录现查：自建群访客成为运营人员后能处置，仍不能 @全体", async () => {
    seedUser("ops");
    const before = await presenter.presentFor(await userGroupView("ops"), "ops", NOW_MS);
    expect(before).toMatchObject({ canMentionAll: false, canModerate: false });
    standing.operators.set("ops", "op_1");
    const after = await presenter.presentFor(await userGroupView("ops"), "ops", NOW_MS);
    expect(after).toMatchObject({ canMentionAll: false, canModerate: true });
  });
});
