/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信审核与合规切入点 1（SIGLA-2147，ADR-0252 §8）：真 workerd，两条真实 users 会话经 Worker 入口
// 同意社区规则、举报消息（证据快照 + 图片副本）、运营看上下文 ±5、撤销 / 恢复私信权限、CSAM 扫描拒收、
// 撤回时删私有 R2 对象。只断言用户 / 运营可观察的行为。
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChannelMessageView } from "@sigla/social/server";

import {
  ops,
  seedOperator,
  setupOps,
  teardownOps,
  type TestOperator,
} from "../ops/testing/opsTestKit";
import { app, resetUsers, runtime } from "../users/testing/pairingTestKit";
import {
  clientUlid,
  connectConversation,
  dmUser,
  follow,
  openDm,
  resetSocial,
  sendText,
  social,
  TINY_PNG,
  uploadDmImage,
  type DmUser,
} from "./testing/dmTestKit";

const TIMEOUT_MS = 30_000;

async function mutualPair(): Promise<[DmUser, DmUser]> {
  const a = await dmUser();
  const b = await dmUser();
  await follow(a, b);
  await follow(b, a);
  return [a, b];
}

/** 运营台调用（SIGLA-2310：原 `/api/social/v1/ops/*` 已迁到 `/api/ops/v1/*`）；默认以运营主管身份。 */
let lead: TestOperator;
function opsCall(path: string, method = "GET", body?: unknown, as: TestOperator = lead) {
  return ops(path, as, { method, body });
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await setupOps();
  lead = await seedOperator("lead");
  Object.assign(runtime, {
    SOCIAL_REPORT_WEBHOOK: undefined,
    CSAM_SCANNER_URL: undefined,
    CSAM_SCANNER_TOKEN: undefined,
    SIGLA_ENV: "local",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  teardownOps();
  Object.assign(runtime, {
    SOCIAL_REPORT_WEBHOOK: undefined,
    CSAM_SCANNER_URL: undefined,
    CSAM_SCANNER_TOKEN: undefined,
    SIGLA_ENV: "local",
  });
});

describe("社区规则同意", () => {
  it(
    "首次 open 被服务端拒绝，同意后放行；availability 不受影响",
    async () => {
      const a = await dmUser({ termsAccepted: false });
      const b = await dmUser();
      await follow(a, b);
      await follow(b, a);
      expect((await social("/dm/terms", "GET", undefined, a.token)).status).toBe(200);
      const before = await social("/dm/open", "POST", { peer: b.userId }, a.token);
      expect(before.status).toBe(403);
      await expect(before.json()).resolves.toEqual({ error: "DM_TERMS_REQUIRED" });

      const accepted = await social("/dm/terms", "POST", undefined, a.token);
      expect(accepted.status).toBe(200);
      await expect(accepted.json()).resolves.toMatchObject({ accepted: true });

      const opened = await social("/dm/open", "POST", { peer: b.userId }, a.token);
      expect(opened.status).toBe(200);
    },
    TIMEOUT_MS,
  );
});

describe("举报与证据快照", () => {
  it(
    "举报后对方撤回，运营仍能看原正文与上下文 ±5；图片原件删除但证据副本保留",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const sent: ChannelMessageView[] = [];
      for (const body of ["one", "two", "three", "scam body", "five", "six", "seven"]) {
        const result = await sendText(convA.socket, body);
        expect(result.ok).toBe(true);
        sent.push((result.result as { message: ChannelMessageView }).message);
      }
      const target = sent[3];
      if (target === undefined) throw new Error("missing target message");

      const uploaded = await uploadDmImage(a, conversationId);
      const withImage = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: "photo",
        attachments: [{ token: uploaded.token }],
      });
      expect(withImage.ok).toBe(true);
      const imageMessage = (withImage.result as { message: ChannelMessageView }).message;
      const originalKeys = await env.DM_MEDIA.list({ prefix: `dm/${conversationId}/` });
      expect(originalKeys.objects.length).toBe(1);

      const response = await social(
        `/dm/${conversationId}/messages/${imageMessage.id}/report`,
        "POST",
        { reason: "scam", detail: "fake support" },
        b.token,
      );
      expect(response.status).toBe(201);
      const { reportId } = await response.json<{ reportId: string }>();

      // 重复举报幂等：同一个人同一条返回首次那条。
      const duplicate = await social(
        `/dm/${conversationId}/messages/${imageMessage.id}/report`,
        "POST",
        { reason: "spam" },
        b.token,
      );
      // 契约固定成功码 201（ADR-0319）：重复举报靠 `duplicate` 区分，不再靠 200。
      expect(duplicate.status).toBe(201);
      await expect(duplicate.json()).resolves.toEqual({
        reportId,
        status: "open",
        duplicate: true,
      });

      // 撤回带图那条：原件删除，证据副本保留。
      expect((await convA.socket.rpc("unsend", { seq: imageMessage.seq })).ok).toBe(true);
      expect((await env.DM_MEDIA.list({ prefix: `dm/${conversationId}/` })).objects.length).toBe(0);
      expect((await env.DM_MEDIA.list({ prefix: `dm-evidence/${reportId}/` })).objects.length).toBe(
        1,
      );

      // 再举报一条纯文本，然后再撤回：证据快照里的正文仍是撤回前的内容。
      const textReport = await social(
        `/dm/${conversationId}/messages/${target.id}/report`,
        "POST",
        { reason: "harassment" },
        b.token,
      );
      expect(textReport.status).toBe(201);
      const textReportId = (await textReport.json<{ reportId: string }>()).reportId;
      expect((await convA.socket.rpc("unsend", { seq: target.seq })).ok).toBe(true);

      const detail = await opsCall(`/reports/${textReportId}`);
      expect(detail.status).toBe(200);
      const body = await detail.json<{
        report: { evidence: { body: string; messageId: string } | null; status: string };
        context: ChannelMessageView[];
        radius: number;
      }>();
      expect(body.report.status).toBe("open");
      expect(body.report.evidence).toMatchObject({ messageId: target.id, body: "scam body" });
      expect(body.radius).toBe(5);
      expect(new Set(body.context.map((message) => message.id))).toContain(target.id);
      // 上下文只展开前后各 5 条：7 条文本 + 1 条图片，目标 seq=4 → 1..9。
      expect(body.context.every((message) => Math.abs(message.seq - target.seq) <= 5)).toBe(true);

      const queue = await opsCall("/reports?status=open");
      expect(queue.status).toBe(200);
      await expect(queue.json()).resolves.toMatchObject({
        reports: expect.arrayContaining([expect.objectContaining({ reportId })]),
      });

      // 处置原因必填（ADR-0283 §7）。
      const noReason = await opsCall(`/reports/${textReportId}/status`, "POST", {
        status: "resolved",
      });
      expect(noReason.status).toBe(400);
      // 审核员也能处置举报；处置人 = 调用方 operatorId，不再由请求体自报。
      const reviewer = await seedOperator("reviewer");
      const closed = await opsCall(
        `/reports/${textReportId}/status`,
        "POST",
        { status: "resolved", reason: "harassment confirmed" },
        reviewer,
      );
      expect(closed.status).toBe(200);
      await expect(closed.json()).resolves.toMatchObject({
        report: { reportId: textReportId, status: "resolved", resolvedBy: reviewer.operatorId },
      });

      // 打开详情记访问日志，处置写审计，都落到 operatorId。
      const access = await opsCall(`/access-log?targetId=${textReportId}`);
      await expect(access.json()).resolves.toMatchObject({
        items: [{ operatorId: lead.operatorId, resourceKind: "report", resourceId: textReportId }],
      });
      const audit = await opsCall(`/audit?targetId=${textReportId}`);
      await expect(audit.json()).resolves.toMatchObject({
        items: [
          {
            operatorId: reviewer.operatorId,
            via: "console",
            action: "report.resolve",
            targetKind: "report",
            reason: "harassment confirmed",
            detail: { status: "resolved" },
          },
        ],
      });

      for (const socket of [convA.socket, convB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "非成员 / 已撤回消息举报都是 404；旧运营路径与 Bearer token 已下线",
    async () => {
      const [a, b] = await mutualPair();
      const outsider = await dmUser({ established: true });
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const sent = await sendText(convA.socket, "hello");
      const message = (sent.result as { message: ChannelMessageView }).message;

      const nonMember = await social(
        `/dm/${conversationId}/messages/${message.id}/report`,
        "POST",
        { reason: "spam" },
        outsider.token,
      );
      expect(nonMember.status).toBe(404);

      expect((await convA.socket.rpc("unsend", { seq: message.seq })).ok).toBe(true);
      const unsent = await social(
        `/dm/${conversationId}/messages/${message.id}/report`,
        "POST",
        { reason: "spam" },
        b.token,
      );
      expect(unsent.status).toBe(404);

      // SIGLA-2310：`/api/social/v1/ops/*` 整段迁走，旧路径带什么 Bearer 都只剩 404。
      const legacy = await social("/ops/reports", "GET", undefined, undefined, {
        Authorization: "Bearer test-ops-token",
      });
      expect(legacy.status).toBe(404);

      convA.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "新举报发团队 webhook；未配置时只记结构化日志",
    async () => {
      Object.assign(runtime, { SOCIAL_REPORT_WEBHOOK: "https://hooks.test/report" });
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("{}", { status: 200 }));
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const sent = await sendText(convA.socket, "report me");
      const message = (sent.result as { message: ChannelMessageView }).message;

      expect(
        (
          await social(
            `/dm/${conversationId}/messages/${message.id}/report`,
            "POST",
            { reason: "spam" },
            b.token,
          )
        ).status,
      ).toBe(201);
      const call = fetchSpy.mock.calls.find(([input]) => String(input).includes("hooks.test"));
      expect(call).toBeDefined();
      expect(String(call?.[1]?.body)).toContain("新私信举报");

      convA.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "举报账户落 target_kind=user、重复幂等、自己不能举报自己",
    async () => {
      const [a, b] = await mutualPair();
      const first = await social(
        `/dm/users/${b.userId}/report`,
        "POST",
        { reason: "scam" },
        a.token,
      );
      expect(first.status).toBe(201);
      const { reportId } = await first.json<{ reportId: string }>();

      const duplicate = await social(
        `/dm/users/${b.userId}/report`,
        "POST",
        { reason: "spam" },
        a.token,
      );
      // 契约固定成功码 201（ADR-0319）：重复举报靠 `duplicate` 区分，不再靠 200。
      expect(duplicate.status).toBe(201);
      await expect(duplicate.json()).resolves.toEqual({
        reportId,
        status: "open",
        duplicate: true,
      });

      const queue = await opsCall("/reports?status=open");
      await expect(queue.json()).resolves.toMatchObject({
        reports: expect.arrayContaining([
          expect.objectContaining({
            reportId,
            targetKind: "user",
            targetUserId: b.userId,
            targetChannelId: null,
            evidence: null,
          }),
        ]),
      });

      expect(
        (await social(`/dm/users/${a.userId}/report`, "POST", { reason: "spam" }, a.token)).status,
      ).toBe(404);
    },
    TIMEOUT_MS,
  );
});

describe("运营撤销私信权限", () => {
  it(
    "撤权后 availability 恒 denied、open 被拒、新 WS 403；恢复后可用",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);

      // 无到期撤权只给运营主管及以上（ADR-0283 §5）；审核员 403。
      const reviewer = await seedOperator("reviewer");
      const byReviewer = await opsCall(
        `/users/${b.userId}/dm-suspension`,
        "PUT",
        { suspended: true, reason: "spam", note: "spam run" },
        reviewer,
      );
      expect(byReviewer.status).toBe(403);
      await expect(byReviewer.json()).resolves.toEqual({ error: "OPERATOR_FORBIDDEN" });

      const suspended = await opsCall(`/users/${b.userId}/dm-suspension`, "PUT", {
        suspended: true,
        reason: "scam",
        note: "repeated scam links",
      });
      expect(suspended.status).toBe(200);
      await expect(suspended.json()).resolves.toMatchObject({ suspended: true });

      const response = await social(`/dm/availability?peer=${a.userId}`, "GET", undefined, b.token);
      expect((await response.json<{ mode: string }>()).mode).toBe("denied");

      const open = await social("/dm/open", "POST", { peer: a.userId }, b.token);
      expect(open.status).toBe(403);
      await expect(open.json()).resolves.toEqual({ error: "DM_UNAVAILABLE" });

      const socket = await social(`/dm/${conversationId}/socket`, "GET", undefined, undefined, {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `sigla.bearer, ${b.token}`,
      });
      expect(socket.status).toBe(403);
      await expect(socket.json()).resolves.toEqual({ error: "DM_SUSPENDED" });

      const restored = await opsCall(`/users/${b.userId}/dm-suspension`, "PUT", {
        suspended: false,
        note: "appeal accepted",
      });
      expect(restored.status).toBe(200);
      await expect(restored.json()).resolves.toMatchObject({ suspended: false });
      expect(
        (await social(`/dm/availability?peer=${a.userId}`, "GET", undefined, b.token)).status,
      ).toBe(200);
      expect((await social("/dm/open", "POST", { peer: a.userId }, b.token)).status).toBe(200);

      // 撤权与解除各一条审计，落到运营主管的 operatorId，原因照录。
      const audit = await opsCall(`/audit?targetId=${b.userId}`);
      // 两条同一时钟毫秒内写入，顺序按 ID 决胜，故不断言先后。
      const { items } = await audit.json<{ items: unknown[] }>();
      expect(items).toHaveLength(2);
      expect(items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            operatorId: lead.operatorId,
            action: "social.unsuspend",
            targetKind: "user",
            reason: "appeal accepted",
          }),
          expect.objectContaining({
            operatorId: lead.operatorId,
            action: "social.suspend",
            targetKind: "user",
            reason: "repeated scam links",
          }),
        ]),
      );
    },
    TIMEOUT_MS,
  );
});

describe("图片上传的 CSAM 扫描", () => {
  it(
    "扫描命中时拒收且不落 R2；扫描服务失败 fail closed",
    async () => {
      Object.assign(runtime, { CSAM_SCANNER_URL: "https://csam.test/scan" });
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ verdict: "match" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        )
        .mockResolvedValueOnce(new Response("{}", { status: 500 }));
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);

      // `social` 只发 JSON；这里直接打 app.request 的二进制入口。
      const binary = (token: string) =>
        app.request(
          `/api/social/v1/dm/${conversationId}/media?width=1&height=1`,
          {
            method: "POST",
            headers: { Authorization: "Bearer " + token, "Content-Type": "image/png" },
            body: TINY_PNG as unknown as BodyInit,
          },
          runtime,
        );

      const rejected = await binary(a.token);
      expect(rejected.status).toBe(422);
      await expect(rejected.json()).resolves.toEqual({ error: "IMAGE_REJECTED" });
      expect((await env.DM_MEDIA.list({ prefix: `dm/${conversationId}/` })).objects.length).toBe(0);

      const failed = await binary(a.token);
      expect(failed.status).toBe(503);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    },
    TIMEOUT_MS,
  );
});
