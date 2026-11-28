import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AccountSessionExpired, GrantRefused } from "@sigo/accounts/client";
import type { DeviceKey } from "@sigo/relay/contract";
import { afterEach, describe, expect, test } from "vitest";

import {
  forgetLegacyDeviceKeys,
  issueRelayGrant,
  readRelayCredential,
} from "../src/relay-account.ts";

// 桌面渲染进程复用 Web 的中继客户端（SIGO-167）：账号 Bearer 留在主进程，渲染进程只能拿到中继放行用的
// 短期账号 JWT 和绑定自己设备公钥的一次性 grant。主进程不再持有设备钥，升级时清掉旧的设备钥文件。

const COMPUTER = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";
const KEY: DeviceKey = {
  kty: "EC",
  crv: "P-256",
  x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU",
  y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0",
};

function account(issue: (environmentId: string, key: DeviceKey) => Promise<string>) {
  const calls: { environmentId: string; key: DeviceKey }[] = [];
  return {
    calls,
    issueGrant: async (environmentId: string, key: DeviceKey) => {
      calls.push({ environmentId, key });
      return issue(environmentId, key);
    },
    relayCredential: async () => "jwt",
  };
}

describe("issueRelayGrant", () => {
  test("合法的电脑 id 与设备公钥：返回账号服务签的 grant", async () => {
    const source = account(async () => "grant-1");
    expect(await issueRelayGrant(source, COMPUTER, KEY)).toEqual({ grant: "grant-1" });
    expect(source.calls).toEqual([{ environmentId: COMPUTER, key: KEY }]);
  });

  test.each([
    ["电脑 id 不合法", "not-a-uuid", KEY],
    ["电脑 id 不是字符串", 42, KEY],
    ["公钥缺坐标", COMPUTER, { kty: "EC", crv: "P-256", x: KEY.x }],
    ["公钥带私钥分量", COMPUTER, { ...KEY, d: KEY.x }],
    ["不是 P-256", COMPUTER, { ...KEY, crv: "P-384" }],
  ])("%s：直接拒绝，不请求账号服务", async (_name, environmentId, key) => {
    const source = account(async () => "grant-1");
    await expect(issueRelayGrant(source, environmentId, key)).rejects.toThrow(
      "Invalid grant request.",
    );
    expect(source.calls).toEqual([]);
  });

  test.each([
    ["账号不肯代签", (): Error => new GrantRefused("refused")],
    ["账号会话已失效", (): Error => new AccountSessionExpired("expired")],
  ])("%s：回 not_in_account，不带凭据或错误详情", async (_name, refusal) => {
    const source = account(async () => {
      throw refusal();
    });
    expect(await issueRelayGrant(source, COMPUTER, KEY)).toEqual({ refused: "not_in_account" });
  });

  test("其他失败（连不上账号服务）照常抛出", async () => {
    const source = account(async () => {
      throw new Error("offline");
    });
    await expect(issueRelayGrant(source, COMPUTER, KEY)).rejects.toThrow("offline");
  });
});

describe("readRelayCredential", () => {
  test("已登录：返回账号 JWT；未登录或会话失效：null", async () => {
    expect(await readRelayCredential({ relayCredential: async () => "jwt" })).toBe("jwt");
    expect(await readRelayCredential({ relayCredential: async () => undefined })).toBeNull();
  });
});

describe("forgetLegacyDeviceKeys", () => {
  let directory: string | undefined;
  afterEach(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
    directory = undefined;
  });

  test("升级前主进程存的设备钥文件被删掉，其他文件不动；没有文件时什么也不做", () => {
    directory = mkdtempSync(join(tmpdir(), "sigo-desktop-"));
    writeFileSync(join(directory, "remote-devices.bin"), "old");
    writeFileSync(join(directory, "account-session.bin"), "session");
    forgetLegacyDeviceKeys(directory);
    expect(readdirSync(directory)).toEqual(["account-session.bin"]);
    forgetLegacyDeviceKeys(directory);
    expect(readdirSync(directory)).toEqual(["account-session.bin"]);
  });
});
