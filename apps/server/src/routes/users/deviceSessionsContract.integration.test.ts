/**
 * `GET /me/sessions` 走契约门（ADR-0319，SIG-73）：真 workerd 上打整个 app，用 `@sigla/users/contract` 描述符的样例驱动——
 * 样例请求能打通、真实响应合 response schema 且不多带契约外字段（严出）、客户端输入严格、方法门来自描述符。
 */
import { beforeEach, describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";
import {
  deviceSessionWireSchema,
  listDeviceSessionsEndpoint,
  USER_API_BASE,
} from "@sigla/users/contract";

import { call, pairComputer, phoneLogin, redeem, resetUsers } from "./testing/pairingTestKit";

const PATH = listDeviceSessionsEndpoint.path.slice(USER_API_BASE.length);

beforeEach(resetUsers);

describe("GET /me/sessions × listDeviceSessionsEndpoint", () => {
  it("样例自身合契约", () => {
    expect(contractProblems(listDeviceSessionsEndpoint)).toEqual([]);
  });

  it.each(listDeviceSessionsEndpoint.examples)(
    "样例「$name」的请求打通：响应合 response schema，字段集合与契约逐一对上（不多带）",
    async (example) => {
      const phone = await phoneLogin();
      const { pairing } = await pairComputer(phone);
      expect((await redeem(pairing)).status).toBe(200);
      const query = new URLSearchParams(example.request as Record<string, string>).toString();
      const response = await call(
        `${PATH}${query ? `?${query}` : ""}`,
        "GET",
        undefined,
        phone.token,
      );
      expect(response.status).toBe(listDeviceSessionsEndpoint.status);
      const body = await response.json<{ items: Record<string, unknown>[] }>();
      expect(listDeviceSessionsEndpoint.response.safeParse(body).success).toBe(true);
      expect(body.items.map((item) => item["client"]).sort()).toEqual(["mobile", "web"]);
      const contractKeys = Object.keys(deviceSessionWireSchema.shape).sort();
      for (const item of body.items) expect(Object.keys(item).sort()).toEqual(contractKeys);
    },
  );

  it("客户端输入严格：契约外的查询参数 → 400 VALIDATION_ERROR", async () => {
    const phone = await phoneLogin();
    const response = await call(`${PATH}?cursor=x`, "GET", undefined, phone.token);
    expect([response.status, await response.json()]).toEqual([400, { error: "VALIDATION_ERROR" }]);
  });

  it("方法门来自描述符：POST → 405，Allow 只列 GET", async () => {
    const phone = await phoneLogin();
    const response = await call(PATH, "POST", {}, phone.token);
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, OPTIONS");
  });

  it("没带 / 带了无效 Bearer → 401（会话门不变）", async () => {
    expect((await call(PATH)).status).toBe(401);
    expect((await call(PATH, "GET", undefined, "z".repeat(43))).status).toBe(401);
  });
});
