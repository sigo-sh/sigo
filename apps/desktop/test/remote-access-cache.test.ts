import { expect, test } from "vitest";

import {
  REFUSAL_TTL_MS,
  Refusals,
  RelayTargets,
  type RelayTargetSource,
} from "../src/remote-access-cache.ts";

// 桌面转发到另一台电脑（SIGO-97 review A5/A8）：账号 JWT 按 TTL、环境公钥按电脑缓存，转发不再每次打两次账号服务；
// 读失败、没登录或转发失败时不留缓存。被拒记录有有效期，过期或手动重试后重新接入。

const SERVICE = new URL("https://accounts.example");

function source(pins: Record<string, string> = { tokyo: "pin-tokyo", osaka: "pin-osaka" }) {
  const calls = { credential: 0, pin: [] as string[] };
  let failNext = false;
  const account: RelayTargetSource = {
    service: SERVICE,
    async relayCredential() {
      calls.credential++;
      if (failNext) {
        failNext = false;
        throw new Error("account service down");
      }
      return `jwt-${calls.credential}`;
    },
    async environmentPin(environmentId) {
      calls.pin.push(environmentId);
      return pins[environmentId];
    },
  };
  return { account, calls, failOnce: () => (failNext = true) };
}

test("同一台电脑的多次转发只读一次账号服务；JWT 过了刷新期才重读，公钥不随之重读", async () => {
  let now = 0;
  const { account, calls } = source();
  const targets = new RelayTargets(account, () => now);
  const first = await targets.target("tokyo");
  expect(first).toEqual({ service: SERVICE, credential: "jwt-1", pin: "pin-tokyo" });
  // 并发和之后的请求共用缓存。
  await Promise.all([targets.target("tokyo"), targets.target("tokyo")]);
  expect(await targets.target("osaka")).toMatchObject({ credential: "jwt-1", pin: "pin-osaka" });
  expect(calls).toEqual({ credential: 1, pin: ["tokyo", "osaka"] });

  now += 10 * 60 * 1000 + 1;
  expect(await targets.target("tokyo")).toMatchObject({ credential: "jwt-2", pin: "pin-tokyo" });
  expect(calls).toEqual({ credential: 2, pin: ["tokyo", "osaka"] });
});

test("读失败与账号里没有的电脑不缓存；转发失败后 forget 让这台电脑重读", async () => {
  const { account, calls, failOnce } = source();
  const targets = new RelayTargets(account);
  failOnce();
  await expect(targets.target("tokyo")).rejects.toThrow("account service down");
  expect(await targets.target("tokyo")).toMatchObject({ credential: "jwt-2" });
  expect(await targets.target("kyoto")).toBeUndefined();
  expect(await targets.target("kyoto")).toBeUndefined();
  // JWT 读失败那次读到的公钥仍有效，留着；账号里没有的 kyoto 每次重读。
  expect(calls.pin).toEqual(["tokyo", "kyoto", "kyoto"]);

  targets.forget("tokyo");
  await targets.target("tokyo");
  await targets.target("osaka");
  expect(calls).toEqual({
    credential: 3,
    pin: ["tokyo", "kyoto", "kyoto", "tokyo", "osaka"],
  });
});

test("没配置账号服务时什么都不读", async () => {
  const { account, calls } = source();
  const targets = new RelayTargets({ ...account, service: undefined });
  expect(await targets.target("tokyo")).toBeUndefined();
  expect(calls).toEqual({ credential: 0, pin: [] });
});

test("被拒记录在有效期内保留，过期或手动清掉后不再拦", () => {
  let now = 1_000;
  const refusals = new Refusals(() => now);
  refusals.refuse("tokyo", "device_revoked");
  refusals.refuse("osaka", "approval_denied");
  now += REFUSAL_TTL_MS - 1;
  expect(refusals.current("tokyo")).toBe("device_revoked");
  now += 1;
  expect(refusals.current("tokyo")).toBeUndefined();
  expect(refusals.current("osaka")).toBeUndefined();

  refusals.refuse("tokyo", "not_in_account");
  expect(refusals.current("tokyo")).toBe("not_in_account");
  refusals.clear("tokyo");
  expect(refusals.current("tokyo")).toBeUndefined();
});
