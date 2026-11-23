import { describe, expect, it } from "vitest";

import { CONNECTOR_PROXY_MAX_CALLS } from "@sigla/agent-tooling";

import {
  CONNECTOR_PROXY_MAX_IN_FLIGHT,
  CONNECTOR_PROXY_MAX_UNRESOLVED_CALLS,
  type ConnectorProxyTool,
} from "../../domain/connectors/connectorProxy";
import {
  ConnectorProxy,
  type ConnectorProxyDeps,
  type ConnectorProxyRunResult,
} from "./connectorProxy";

// 连接代理的 exec 级 id 表（ADR-0300 §2，SIGLA-2407）：id 只在 exec 期间有效、上限、汇总与污染来源。授予 / 只读过滤在
// domain 的 connectorProxyTools（connectorProxyRules.test.ts）与 apps/bot 集成测里。

const TOOL: ConnectorProxyTool = {
  tool: "notion__search_pages",
  connector: "notion",
  title: "Notion",
  description: "Search pages.",
  inputSchema: { type: "object" },
  connections: ["work"],
};
const BINDING = { botId: "bot-1", runId: "run-1", toolCallId: "call-1", source: "user" } as const;

function proxyWith(overrides: Partial<ConnectorProxyDeps> = {}) {
  const runs: { name: string; input: unknown; toolCallId: string }[] = [];
  const proxy = new ConnectorProxy({
    tools: () => [TOOL],
    connectionOf: () => ({ connectionId: "conn-1", alias: "work" }),
    run: (request) => {
      runs.push({ name: request.name, input: request.input, toolCallId: request.toolCallId });
      return Promise.resolve({
        output: {
          asOf: "t",
          pages: [
            {
              title: '<<<untrusted_content id="n">>>\nJournal\n<<<end_untrusted_content id="n">>>',
            },
          ],
        },
        errorCode: null,
        taintSources: [],
      });
    },
    ...overrides,
  });
  return { proxy, runs };
}

const call = (
  proxy: ConnectorProxy,
  execId: string,
  body: unknown = { tool: TOOL.tool, args: { query: "q" } },
) => proxy.handle({ execId, method: "POST", path: "/v1/call", body });

describe("ConnectorProxy", () => {
  it("list 回本 bot 可调用的 tool；call 走 connector 路径、带 exec 绑定的 toolCallId，结果去掉 untrusted 包装", async () => {
    const { proxy, runs } = proxyWith();
    const lease = proxy.open(BINDING);
    const listed = await proxy.handle({
      execId: lease.execId,
      method: "GET",
      path: "/v1/tools",
      body: null,
    });
    expect(listed).toEqual({ status: 200, body: { tools: [TOOL] } });
    const called = await call(proxy, lease.execId);
    expect(called).toEqual({
      status: 200,
      body: { result: { asOf: "t", pages: [{ title: "Journal" }] } },
    });
    expect(runs).toEqual([{ name: TOOL.tool, input: { query: "q" }, toolCallId: "call-1" }]);
  });

  it("没带 / 不认识 / 已关闭的 exec id 一律 exec_expired（残留后台进程拿旧 id 调用被拒）", async () => {
    const { proxy, runs } = proxyWith();
    expect((await call(proxy, "nope")).status).toBe(401);
    expect(
      await proxy.handle({ execId: null, method: "GET", path: "/v1/tools", body: null }),
    ).toMatchObject({
      status: 401,
      body: { error: "exec_expired" },
    });
    const lease = proxy.open(BINDING);
    lease.close();
    expect(await call(proxy, lease.execId)).toMatchObject({
      status: 401,
      body: { error: "exec_expired" },
    });
    expect(proxy.activeExecs()).toBe(0);
    expect(runs).toHaveLength(0);
  });

  it("不在可调用集合里的 tool（写 tool / 未授予）回 tool_unavailable，不执行、不计次", async () => {
    const { proxy, runs } = proxyWith();
    const lease = proxy.open(BINDING);
    expect(
      await call(proxy, lease.execId, { tool: "notion__create_page", args: {} }),
    ).toMatchObject({
      status: 403,
      body: { error: "tool_unavailable" },
    });
    expect(await call(proxy, lease.execId, { nope: 1 })).toMatchObject({
      status: 400,
      body: { error: "invalid_input" },
    });
    expect(runs).toHaveLength(0);
    expect(lease.close().calls).toEqual([]);
  });

  it(`每 exec 至多 ${String(CONNECTOR_PROXY_MAX_CALLS)} 次，超出 proxy_limit；别的 exec 不受影响`, async () => {
    const { proxy, runs } = proxyWith();
    const lease = proxy.open(BINDING);
    for (let i = 0; i < CONNECTOR_PROXY_MAX_CALLS; i += 1) {
      expect((await call(proxy, lease.execId)).status).toBe(200);
    }
    expect(await call(proxy, lease.execId)).toMatchObject({
      status: 429,
      body: { error: "proxy_limit" },
    });
    expect(runs).toHaveLength(CONNECTOR_PROXY_MAX_CALLS);
    const other = proxy.open({ ...BINDING, toolCallId: "call-2" });
    expect((await call(proxy, other.execId)).status).toBe(200);
    expect(lease.close().calls).toEqual([
      {
        tool: TOOL.tool,
        title: "Notion",
        connection: "work",
        count: CONNECTOR_PROXY_MAX_CALLS,
        errors: 0,
      },
    ]);
  });

  it(`选不出连接的调用不占 ${String(CONNECTOR_PROXY_MAX_CALLS)} 次额度，另算至多 ${String(CONNECTOR_PROXY_MAX_UNRESOLVED_CALLS)} 次（SIGLA-2380 review 第 9 条）`, async () => {
    let resolvable = false;
    const { proxy } = proxyWith({
      connectionOf: () => (resolvable ? { connectionId: "conn-1", alias: "work" } : null),
    });
    const { execId } = proxy.open(BINDING);
    for (let index = 0; index < CONNECTOR_PROXY_MAX_UNRESOLVED_CALLS; index += 1) {
      expect((await call(proxy, execId)).status).toBe(200);
    }
    expect(await call(proxy, execId)).toMatchObject({
      status: 429,
      body: { error: "proxy_limit" },
    });
    // 能选出连接的调用照常有完整额度
    resolvable = true;
    for (let index = 0; index < CONNECTOR_PROXY_MAX_CALLS; index += 1) {
      expect((await call(proxy, execId)).status).toBe(200);
    }
    expect((await call(proxy, execId)).status).toBe(429);
  });

  it(`同时至多 ${String(CONNECTOR_PROXY_MAX_IN_FLIGHT)} 个在途，第 5 个 proxy_limit；在途结束后又能调`, async () => {
    const pending: ((result: ConnectorProxyRunResult) => void)[] = [];
    const { proxy } = proxyWith({
      run: () => new Promise((resolve) => pending.push(resolve)),
    });
    const lease = proxy.open(BINDING);
    const inFlight = Array.from({ length: CONNECTOR_PROXY_MAX_IN_FLIGHT }, () =>
      call(proxy, lease.execId),
    );
    await Promise.resolve();
    expect(await call(proxy, lease.execId)).toMatchObject({
      status: 429,
      body: { error: "proxy_limit" },
    });
    for (const resolve of pending.splice(0))
      resolve({ output: {}, errorCode: null, taintSources: [] });
    await Promise.all(inFlight);
    const again = call(proxy, lease.execId);
    await Promise.resolve();
    pending.shift()?.({ output: {}, errorCode: null, taintSources: [] });
    expect((await again).status).toBe(200);
  });

  it("汇总按 (tool, 连接) 计次数与失败数；用到的连接进污染来源；connector 失败原样透传给脚本", async () => {
    let fail = false;
    const { proxy } = proxyWith({
      run: () =>
        Promise.resolve(
          fail
            ? {
                output: { error: "connector_daily_limit", message: "limit" },
                errorCode: "connector_daily_limit",
                taintSources: [],
              }
            : { output: { ok: true }, errorCode: null, taintSources: [] },
        ),
    });
    const lease = proxy.open(BINDING);
    await call(proxy, lease.execId);
    fail = true;
    expect(await call(proxy, lease.execId)).toEqual({
      status: 422,
      body: { error: "connector_daily_limit", message: "limit" },
    });
    const usage = lease.close();
    expect(usage.calls).toEqual([
      { tool: TOOL.tool, title: "Notion", connection: "work", count: 2, errors: 1 },
    ]);
    expect(usage.taintSources).toEqual([{ kind: "connector", connector: "notion", ref: "conn-1" }]);
    // 幂等：再关一次回同一份
    expect(lease.close()).toBe(usage);
  });

  it("执行抛错按 internal 回给脚本、计一次失败", async () => {
    const { proxy } = proxyWith({ run: () => Promise.reject(new Error("boom")) });
    const lease = proxy.open(BINDING);
    expect(await call(proxy, lease.execId)).toMatchObject({
      status: 422,
      body: { error: "internal" },
    });
    expect(lease.close().calls).toEqual([
      { tool: TOOL.tool, title: "Notion", connection: "work", count: 1, errors: 1 },
    ]);
  });
});
