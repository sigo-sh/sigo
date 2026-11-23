import { beforeEach, describe, expect, it } from "vitest";

import type { GroupRole, GroupVisibility } from "../../../domain/social.types";
import { COMMUNITY_TERMS_VERSION, DEFAULT_SOCIAL_SETTINGS } from "../../../domain/socialSettings";
import { createFakeGroupHost, type FakeGroupHost } from "../../../testing/fakeGroupHost";
import {
  createFakeSocialStanding,
  type FakeSocialStanding,
} from "../../../testing/fakeSocialStanding";
import type { GroupImageScanRejection } from "../../ports/groupImageStorage";
import { createGroupEntry, type GroupEntryService } from "../entry/groupEntry";
import { createGroupViewPresenter } from "../entry/groupViewPresenter";
import { unwrap } from "../groupOutcome";
import { createGroupManagement, type GroupManagementService } from "./groupManagementService";
import type { GroupMemberListPorts } from "./groupMemberList";

const NOW = "2026-11-17T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY_MS = 24 * 60 * 60 * 1000;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

let standing: FakeSocialStanding;
let groups: FakeGroupHost;
let entry: GroupEntryService;
let management: GroupManagementService;
let objects: Map<string, Uint8Array>;
let deleted: string[];
let putFails: boolean;
let scanVerdict: GroupImageScanRejection | null;
let scans: number;
/** 成员列表 D1 投影（groupId → userId → role）与可见性。 */
let projection: Map<string, { visibility: GroupVisibility; members: Map<string, GroupRole> }>;
let ulid = 0;

function seedUser(userId: string, options: { readonly badge?: string } = {}) {
  standing.users.set(userId, {
    createdAt: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    walletAddress: `0x${userId}`,
    username: userId,
    usernameAcquiredAt: null,
    badge: options.badge ?? "none",
  });
  standing.settings.set(userId, {
    ...DEFAULT_SOCIAL_SETTINGS,
    userId,
    communityTermsAcceptedAt: NOW,
    communityTermsVersion: COMMUNITY_TERMS_VERSION,
  });
}

function memberListPorts(): GroupMemberListPorts {
  return {
    group: (groupId) => {
      const group = projection.get(groupId);
      return Promise.resolve(group === undefined ? null : { visibility: group.visibility });
    },
    roleOf: (groupId, userId) =>
      Promise.resolve(projection.get(groupId)?.members.get(userId) ?? null),
    page: (groupId) =>
      Promise.resolve(
        [...(projection.get(groupId)?.members ?? new Map<string, GroupRole>())].map(
          ([userId, role]) => ({
            userId,
            role,
            roleRank: 0,
            joinedAt: NOW,
            timedOutUntil: null,
          }),
        ),
      ),
    byUserIds: () => Promise.resolve([]),
    staffCount: () => Promise.resolve(1),
    usernamesByPrefix: () => Promise.resolve([]),
  };
}

beforeEach(() => {
  ulid = 0;
  standing = createFakeSocialStanding({ nowMs: NOW_MS });
  groups = createFakeGroupHost({ nowMs: NOW_MS });
  objects = new Map();
  deleted = [];
  putFails = false;
  scanVerdict = null;
  scans = 0;
  projection = new Map();
  const newUlid = () => `01KS1G1A${String(++ulid).padStart(18, "0")}`;
  const presenter = createGroupViewPresenter({
    templates: () => Promise.reject(new Error("自建群不读模板")),
    boundMarkets: () => Promise.reject(new Error("自建群不查绑定市场")),
    appeals: { findAppealsByDispositions: () => Promise.resolve([]) },
    standing: standing.standing,
  });
  entry = createGroupEntry({
    users: { isNamed: (userId) => Promise.resolve(standing.users.has(userId)) },
    host: groups.host,
    standing: standing.standing,
    newUlid,
    ticketSecret: () => "s".repeat(32),
    presenter,
  });
  management = createGroupManagement({
    host: groups.host,
    standing: standing.standing,
    presenter,
    memberList: memberListPorts,
    objects: {
      put(objectKey, bytes) {
        if (putFails) return Promise.reject(new Error("r2 down"));
        objects.set(objectKey, bytes);
        return Promise.resolve();
      },
      delete(objectKey) {
        deleted.push(objectKey);
        objects.delete(objectKey);
        return Promise.resolve();
      },
    },
    scanImage: () => {
      scans += 1;
      return Promise.resolve(
        scanVerdict === null ? { ok: true } : { ok: false, error: scanVerdict },
      );
    },
    newUlid,
  });
});

/** owner 建群，member 加入（普通成员）。 */
async function groupWithMember(
  options: { readonly visibility?: GroupVisibility } = {},
): Promise<string> {
  seedUser("owner");
  seedUser("member");
  const { groupId } = unwrap(
    await entry.create("owner", "Alpha", NOW_MS, { visibility: options.visibility ?? "public" }),
  );
  if (options.visibility !== "private") unwrap(await entry.join("member", groupId, NOW_MS));
  return groupId;
}

function methodsCalled(): string[] {
  return groups.calls.map((call) => call.method);
}

describe("createGroupManagement：群资料", () => {
  it("可见性先于审批开关生效，成功回最新群视图", async () => {
    const groupId = await groupWithMember();
    groups.calls.length = 0;
    const result = await management.updateProfile(
      "owner",
      groupId,
      { visibility: "private", approvalRequired: true, description: "hello", name: "Beta" },
      NOW_MS,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      name: "Beta",
      description: "hello",
      visibility: "private",
      approvalRequired: true,
    });
    expect(methodsCalled()).toEqual([
      "setVisibility",
      "setDescription",
      "rename",
      "setApprovalRequired",
      "view",
    ]);
  });

  it("普通成员改资料 ⇒ FORBIDDEN，不回视图", async () => {
    const groupId = await groupWithMember();
    groups.calls.length = 0;
    expect(await management.updateProfile("member", groupId, { name: "Hijack" }, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(methodsCalled()).toEqual(["rename"]);
  });

  it("公开群开审批 ⇒ BAD_REQUEST（审批只对私密群）", async () => {
    const groupId = await groupWithMember();
    expect(
      await management.updateProfile("owner", groupId, { approvalRequired: true }, NOW_MS),
    ).toEqual({ ok: false, error: "BAD_REQUEST" });
  });

  it("改名带官方账号身份（保护词豁免）：官方 badge = true，普通人 = false", async () => {
    // standing 按实例记忆身份：官方 badge 要在第一次读之前摆好。
    seedUser("official", { badge: "official" });
    const { groupId } = unwrap(await entry.create("official", "Alpha", NOW_MS));
    await management.updateProfile("official", groupId, { name: "Sigla" }, NOW_MS);
    expect(groups.calls.find((call) => call.method === "rename")?.input).toMatchObject({
      operator: true,
    });
    const ordinary = await groupWithMember();
    await management.updateProfile("owner", ordinary, { name: "Gamma" }, NOW_MS);
    expect(groups.calls.findLast((call) => call.method === "rename")?.input).toMatchObject({
      operator: false,
    });
  });
});

describe("createGroupManagement：群图标", () => {
  it("无权限先拒：不读字节、不扫描、不写 R2", async () => {
    const groupId = await groupWithMember();
    let read = false;
    const result = await management.uploadIcon(
      "member",
      groupId,
      () => {
        read = true;
        return Promise.resolve(PNG);
      },
      NOW_MS,
    );
    expect(result).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(read).toBe(false);
    expect(scans).toBe(0);
    expect(objects.size).toBe(0);
  });

  it("上传写 R2 换版本 ID；再次上传删掉旧对象", async () => {
    const groupId = await groupWithMember();
    const first = await management.uploadIcon("owner", groupId, () => Promise.resolve(PNG), NOW_MS);
    expect(first.ok && first.value.iconUrl).toMatch(`/api/social/v1/groups/${groupId}/icon/`);
    const firstKey = [...objects.keys()][0];
    const second = await management.uploadIcon(
      "owner",
      groupId,
      () => Promise.resolve(PNG),
      NOW_MS,
    );
    expect(second.ok).toBe(true);
    expect(deleted).toEqual([firstKey]);
    expect(objects.size).toBe(1);
  });

  it("不是图片 ⇒ UNSUPPORTED_IMAGE_TYPE；扫描拒 ⇒ 原码；R2 写失败 ⇒ SERVICE_UNAVAILABLE", async () => {
    const groupId = await groupWithMember();
    expect(
      await management.uploadIcon(
        "owner",
        groupId,
        () => Promise.resolve(new Uint8Array([1, 2, 3])),
        NOW_MS,
      ),
    ).toEqual({ ok: false, error: "UNSUPPORTED_IMAGE_TYPE" });
    scanVerdict = "IMAGE_REJECTED";
    expect(
      await management.uploadIcon("owner", groupId, () => Promise.resolve(PNG), NOW_MS),
    ).toEqual({ ok: false, error: "IMAGE_REJECTED" });
    scanVerdict = null;
    putFails = true;
    expect(
      await management.uploadIcon("owner", groupId, () => Promise.resolve(PNG), NOW_MS),
    ).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
    expect(groups.calls.some((call) => call.method === "setIcon")).toBe(false);
  });

  it("清图标：普通成员 FORBIDDEN；owner 清掉并删旧对象", async () => {
    const groupId = await groupWithMember();
    await management.uploadIcon("owner", groupId, () => Promise.resolve(PNG), NOW_MS);
    expect(await management.clearIcon("member", groupId, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await management.clearIcon("owner", groupId, NOW_MS)).toEqual({
      ok: true,
      value: { iconUrl: null },
    });
    expect(objects.size).toBe(0);
  });
});

describe("createGroupManagement：成员与封禁", () => {
  it("成员列表：非成员访客 FORBIDDEN、私密群非成员 GROUP_NOT_FOUND、运营账号不在群也能看", async () => {
    projection.set("g_public", { visibility: "public", members: new Map([["owner", "owner"]]) });
    projection.set("g_private", { visibility: "private", members: new Map([["owner", "owner"]]) });
    expect(await management.members("stranger", "g_public", {}, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await management.members("stranger", "g_private", {}, NOW_MS)).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
    standing.operators.set("stranger", "op_1");
    const page = await management.members("stranger", "g_private", {}, NOW_MS);
    expect(page.ok && page.value.members.map((member) => member.userId)).toEqual(["owner"]);
  });

  it("封禁名单：普通成员 FORBIDDEN，owner 可读", async () => {
    const groupId = await groupWithMember();
    expect(await management.bans("member", groupId)).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(await management.bans("owner", groupId)).toEqual({ ok: true, value: [] });
  });
});

describe("createGroupManagement：频道", () => {
  it("新建 / 改 / 删：普通成员 FORBIDDEN，owner 成功", async () => {
    const groupId = await groupWithMember();
    const input = { name: "alpha-calls", audience: "members", postPolicy: "staff" } as const;
    expect(await management.createChannel("member", groupId, input, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    const created = await management.createChannel("owner", groupId, input, NOW_MS);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const channelId = created.value.channelId;
    expect(
      await management.updateChannel("member", groupId, channelId, { name: "x" }, NOW_MS),
    ).toEqual({ ok: false, error: "FORBIDDEN" });
    const renamed = await management.updateChannel(
      "owner",
      groupId,
      channelId,
      { name: "alpha-talk", postPolicy: undefined },
      NOW_MS,
    );
    expect(renamed.ok && renamed.value.name).toBe("alpha-talk");
    expect(await management.deleteChannel("member", groupId, channelId, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await management.deleteChannel("owner", groupId, channelId, NOW_MS)).toEqual({
      ok: true,
      value: { channelId },
    });
  });
});

describe("createGroupManagement：任免 / 转让 / 解散", () => {
  it("普通成员不能任免；owner 把成员升为 admin", async () => {
    const groupId = await groupWithMember();
    expect(await management.setMemberRole("member", groupId, "owner", "member", NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await management.setMemberRole("owner", groupId, "member", "admin", NOW_MS)).toEqual({
      ok: true,
      value: { role: "admin" },
    });
  });

  it("非 owner 不能转让；owner 转给成员后自己降为 admin", async () => {
    const groupId = await groupWithMember();
    expect(await management.transferOwner("member", groupId, "member", NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await management.transferOwner("owner", groupId, "member", NOW_MS)).toEqual({
      ok: true,
      value: { ownerId: "member", myRole: "admin" },
    });
  });

  it("非 owner 不能解散；owner 解散后回已归档的群视图", async () => {
    const groupId = await groupWithMember();
    expect(await management.dissolve("member", groupId, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    const dissolved = await management.dissolve("owner", groupId, NOW_MS);
    expect(dissolved.ok && dissolved.value.archived).toBe(true);
  });
});
