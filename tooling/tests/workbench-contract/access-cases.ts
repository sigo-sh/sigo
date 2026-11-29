import { expect } from "@playwright/test";

import {
  issuedTicketSchema,
  ownerDevicesSchema,
  trustedDevicesSchema,
} from "../../../contexts/access/src/contract.ts";
import type { ContractCase } from "./cases.ts";
import type { WorkbenchClient } from "./harness.ts";

// 设备管理与 AccessPolicy 的契约（SIGO-166）：本机主人经 `/api/access/*` 不带证明管理设备、开关与「添加手机」
// ticket；受信设备调这组端点一律 403 owner_only，仍按原规则用带证明的 `/api/devices`、`/api/policy`；
// 本机主人调设备专用端点 403 device_only。传输不同、判定相同。

/** 不存在的设备标识（形状合法）。 */
const UNKNOWN_DEVICE = "a".repeat(64);

const isOwner = (client: WorkbenchClient) => client.holder.kind === "computer";

async function statusOf(client: WorkbenchClient, path: string, body: object = {}) {
  const { status, body: reply } = await client.request(path, body);
  return { status, body: reply };
}

export const ACCESS_CASES: readonly ContractCase[] = [
  {
    id: "owner-devices",
    title: "设备管理：本机主人读设备、开关「新设备需批准」；受信设备调本机主人端点 403 且开关不变",
    async run({ env }) {
      const client = await env.client("contract-owner-devices");
      if (!isOwner(client)) {
        const refused = [
          await statusOf(client, "/api/access/devices"),
          await statusOf(client, "/api/access/policy", { policy: "approve" }),
          await statusOf(client, "/api/access/devices/revoke", { deviceId: UNKNOWN_DEVICE }),
          await statusOf(client, "/api/access/approvals/approve", { deviceId: UNKNOWN_DEVICE }),
        ];
        expect(refused).toEqual(
          Array.from({ length: 4 }, () => ({ status: 403, body: { error: "owner_only" } })),
        );
        // 被拒的开关请求没有生效：受信设备照原规则读到的仍是默认策略。
        const own = await client.request("/api/devices");
        expect(own.status).toBe(200);
        expect(trustedDevicesSchema.parse(own.body).policy).toBe("trust");
        return;
      }
      const listed = await client.request("/api/access/devices");
      expect(listed.status).toBe(200);
      expect(ownerDevicesSchema.parse(listed.body)).toMatchObject({
        policy: "trust",
        approvals: [],
        revoked: [],
      });
      expect(await statusOf(client, "/api/access/policy", { policy: "approve" })).toEqual({
        status: 200,
        body: { policy: "approve" },
      });
      const changed = ownerDevicesSchema.parse((await client.request("/api/access/devices")).body);
      expect(changed.policy).toBe("approve");
      expect(await statusOf(client, "/api/access/policy", { policy: "trust" })).toEqual({
        status: 200,
        body: { policy: "trust" },
      });
      // 设备或请求已不存在：404，不报成功；请求体不合法：400。
      const replies = [];
      for (const [path, body] of [
        ["/api/access/devices/confirm", { deviceId: UNKNOWN_DEVICE }],
        ["/api/access/devices/revoke", { deviceId: UNKNOWN_DEVICE }],
        ["/api/access/devices/restore", { deviceId: UNKNOWN_DEVICE }],
        ["/api/access/approvals/approve", { deviceId: UNKNOWN_DEVICE }],
        ["/api/access/approvals/deny", { deviceId: UNKNOWN_DEVICE }],
        ["/api/access/policy", { policy: "open" }],
        ["/api/access/devices/revoke", { deviceId: "short" }],
      ] as const)
        replies.push(await statusOf(client, path, body));
      expect(replies).toEqual([
        { status: 404, body: { error: "unknown_device" } },
        { status: 404, body: { error: "unknown_device" } },
        { status: 404, body: { error: "unknown_device" } },
        { status: 404, body: { error: "unknown_request" } },
        { status: 404, body: { error: "unknown_request" } },
        { status: 400, body: { error: "invalid_request" } },
        { status: 400, body: { error: "invalid_request" } },
      ]);
      // 撤销不存在的设备不留下撤销记录。
      expect(
        ownerDevicesSchema.parse((await client.request("/api/access/devices")).body).revoked,
      ).toEqual([]);
    },
  },
  {
    id: "owner-tickets",
    title: "添加手机：本机主人签 AddDeviceTicket、查状态、作废；受信设备 403 owner_only",
    async run({ env }) {
      const client = await env.client("contract-owner-tickets");
      const issued = await client.request("/api/access/tickets/issue");
      if (!isOwner(client)) {
        expect({ status: issued.status, body: issued.body }).toEqual({
          status: 403,
          body: { error: "owner_only" },
        });
        return;
      }
      expect(issued.status).toBe(200);
      const ticket = issuedTicketSchema.parse(issued.body);
      expect(ticket.environmentId).toBe(env.environmentId);
      expect(ticket.expiresAt).toBeGreaterThan(Date.now());
      const waiting = await statusOf(client, "/api/access/tickets/status", {
        ticket: ticket.ticket,
      });
      expect(waiting).toEqual({
        status: 200,
        body: { state: "waiting", expiresAt: ticket.expiresAt },
      });
      expect(
        await statusOf(client, "/api/access/tickets/cancel", { ticket: ticket.ticket }),
      ).toEqual({ status: 200, body: { done: true } });
      expect(
        await statusOf(client, "/api/access/tickets/status", { ticket: ticket.ticket }),
      ).toEqual({ status: 200, body: { state: "expired" } });
      expect(await statusOf(client, "/api/access/tickets/status", { ticket: "x" })).toEqual({
        status: 400,
        body: { error: "invalid_request" },
      });
    },
  },
  {
    id: "device-policy",
    title: "AccessPolicy 设备端点：受信设备凭 policy 证明照原规则修改；本机主人 403 device_only",
    async run({ env }) {
      const client = await env.client("contract-device-policy");
      if (isOwner(client)) {
        expect([
          await statusOf(client, "/api/policy", { policy: "approve" }),
          await statusOf(client, "/api/devices"),
        ]).toEqual([
          { status: 403, body: { error: "device_only" } },
          { status: 403, body: { error: "device_only" } },
        ]);
        return;
      }
      expect(await statusOf(client, "/api/policy", { policy: "approve" })).toEqual({
        status: 200,
        body: { policy: "approve" },
      });
      expect(trustedDevicesSchema.parse((await client.request("/api/devices")).body).policy).toBe(
        "approve",
      );
      expect(await statusOf(client, "/api/policy", { policy: "trust" })).toEqual({
        status: 200,
        body: { policy: "trust" },
      });
    },
  },
];
