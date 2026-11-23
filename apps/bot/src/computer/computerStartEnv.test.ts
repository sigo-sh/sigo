// 容器启动参数的无密钥不变量（ADR-0256 §6，SIGLA-2198）：`buildComputerStartEnv` 产出的键 ⊆ 类型化白名单，且不撞任何 Worker
// secret binding 的名字——部署配置的 Secrets Store binding 读 wrangler.jsonc（两个 env），`wrangler secret` 录的那些读 bindings.ts
// 手写的可选项。新加 secret 忘了这里也照样被扫到。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ConnectorProxy, newConnectorProxyExecId } from "@sigla/connectors/server";
import { buildComputerStartEnv, COMPUTER_START_ENV_KEYS } from "@sigla/execution-target/server";

import { readWranglerConfig } from "../../tests/testing/wranglerConfig";

const config = readWranglerConfig("wrangler.jsonc");
const BINDINGS_TS = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../bindings.ts"),
  "utf8",
);

function secretBindingNames(): string[] {
  const store = [config, config.env?.mainnet ?? {}].flatMap((env) =>
    (env.secrets_store_secrets ?? []).map((secret) => secret.binding),
  );
  const workerSecrets = [
    ...BINDINGS_TS.matchAll(/readonly ([A-Z0-9_]*(?:KEY|KEK|SECRET|TOKEN|WEBHOOK)[A-Z0-9_]*)\?/g),
  ].map((match) => match[1] ?? "");
  return [...new Set([...store, ...workerSecrets])];
}

describe("云电脑启动参数 × Worker secret binding", () => {
  it("扫到了部署配置与 bindings.ts 里的 secret（防扫描本身失效）", () => {
    expect(secretBindingNames()).toEqual(
      expect.arrayContaining(["CREDENTIAL_KEK", "TOKEN_MAC_ROOT", "EXA_API_KEY"]),
    );
  });

  it("实际键 ⊆ 类型化白名单，且不含任何 secret binding 名", () => {
    const env = buildComputerStartEnv({
      network: "mainnet",
      accountAddresses: ["0x00000000000000000000000000000000000000aa"],
    });
    const keys = Object.keys(env);
    for (const key of keys) expect(COMPUTER_START_ENV_KEYS).toContain(key);
    for (const secret of secretBindingNames()) {
      expect(keys).not.toContain(secret);
      expect(COMPUTER_START_ENV_KEYS).not.toContain(secret);
    }
  });
});

// 连接代理的 exec id（ADR-0300 §2 / ADR-0256 §6 补充，SIGLA-2407）：每次 exec 进程环境多一个 `SIGLA_EXEC_ID`，它不是 Worker secret——
// 不是任何 secret binding、不进容器启动参数、不从 env 派生（每次现发 256 bit 随机），exec 结束即失效（失效断言见 contexts/bot 的
// connectorProxy.test.ts）。
describe("SIGLA_EXEC_ID 不是 Worker secret", () => {
  it("不是 secret binding 名，也不在容器启动参数白名单里（只在每条 exec 的进程环境）", () => {
    expect(secretBindingNames()).not.toContain("SIGLA_EXEC_ID");
    expect(COMPUTER_START_ENV_KEYS).not.toContain("SIGLA_EXEC_ID");
  });

  it("每次现发的高熵随机值：互不相同、只含 base64url 字符（容器里按它 grep -x 认领进程）", () => {
    const ids = Array.from({ length: 64 }, () => newConnectorProxyExecId());
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("代理表发的 id 只在 exec 期间有效：close 后同一 id 被拒（exec_expired）", async () => {
    const proxy = new ConnectorProxy({
      tools: () => [],
      connectionOf: () => null,
      run: () => Promise.reject(new Error("not called")),
    });
    const lease = proxy.open({ botId: "b", runId: "r", toolCallId: "c", source: "user" });
    const live = await proxy.handle({
      execId: lease.execId,
      method: "GET",
      path: "/v1/tools",
      body: null,
    });
    expect(live.status).toBe(200);
    lease.close();
    const stale = await proxy.handle({
      execId: lease.execId,
      method: "GET",
      path: "/v1/tools",
      body: null,
    });
    expect(stale).toMatchObject({ status: 401, body: { error: "exec_expired" } });
  });
});
