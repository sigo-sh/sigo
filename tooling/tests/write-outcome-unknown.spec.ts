import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  CoreInputUnavailable,
  CoreSessionError,
  CoreSessions,
  isWriteOutcomeUnknown,
} from "../../contexts/environment/src/server.ts";
import { startCoreFaultProxy, type CoreFaultProxy } from "./core-fault-fixture.ts";
import { cleanUp, coreRpc, layoutRpc, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-260 端到端验收：写操作回执丢失时显示结果未知、严禁自动重放、恢复后经共享目录核对并拒绝迟到旧回执。
// 同时支持默认协议夹具与真实隔离 `hc`（设置 `SIGO_TEST_HC=/abs/path/to/hc`）。

const hex = (text: string) => Buffer.from(text).toString("hex");

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

async function seedSpace(socketPath: string, address = "t7") {
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-write",
        name: "写操作核对",
        folder: "",
        tabs: [
          {
            id: "tb-write",
            name: "主标签",
            root: { id: "p-write", type: "block", content: { terminal: address } },
          },
        ],
      },
    ],
  };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value });
  expect(reply.result).toEqual({ version: version + 1 });
}

test("输入写操作（terminal.keys / terminal.send）：丢弃回执返回结果未知、区分明确拒绝与未发送、断线重连与重订阅零重放", async () => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-write-input-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let sessions: CoreSessions | undefined;

  try {
    core = await startCore(join(root, "core"), "write-input-probe", join(root, "upstream.sock"));
    proxy = await startCoreFaultProxy(core.socketPath, join(root, "proxy.sock"));
    sessions = new CoreSessions([proxy.socketPath], {
      persistent: true,
      environmentId: "env-write-input",
    });

    const [session] = await sessions.list(AbortSignal.timeout(10_000));
    expect(session).toBeDefined();
    const initialDir = (await coreRpc(core.socketPath, "terminal.list", { all: true })).result as {
      terminals: { address: string; name?: string | null; state: string }[];
    };
    const probeAddress =
      initialDir.terminals.find((t) => t.name === "write-input-probe")?.address ??
      initialDir.terminals.find((t) => t.state === "live")?.address ??
      "t7";
    expect(probeAddress).toBe("t7");

    await expect
      .poll(
        () =>
          core!.probe().then(
            () => true,
            () => false,
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
    const probeBefore = await core.probe();

    // 1. 对照组 A：发出前取消 -> outcomeUnknown === false（未发送），core 收到 0 次调用。
    const preAborted = AbortSignal.abort(new Error("cancelled before send"));
    const preAbortError = await captureRejection(
      session!.input(probeAddress, { keys: ["z"] }, preAborted),
    );
    expect(preAbortError).toBeInstanceOf(CoreSessionError);
    expect(isWriteOutcomeUnknown(preAbortError)).toBe(false);
    expect(proxy.stats().methodCounts["terminal.keys"] ?? 0).toBe(0);

    // 2. 对照组 B：core 明确拒绝（不存在的终端）-> CoreInputUnavailable（非 outcomeUnknown）。
    const missingError = await captureRejection(
      session!.input("t9999", { keys: ["q"] }, AbortSignal.timeout(5_000)),
    );
    expect(missingError).toBeInstanceOf(CoreInputUnavailable);
    expect(isWriteOutcomeUnknown(missingError)).toBe(false);

    // 3. 故障注入：terminal.keys 发出后丢弃回执 -> 调用方得到 outcomeUnknown = true。
    const keysBefore = proxy.stats().methodCounts["terminal.keys"] ?? 0;
    const droppedKeys = proxy.dropNextReply("terminal.keys");
    const keysPending = captureRejection(
      session!.input(probeAddress, { keys: ["k"] }, AbortSignal.timeout(5_000)),
    );
    await droppedKeys;
    // 紧接着主动断链，验证在途写操作立即进入 outcomeUnknown 且断线重连/重订阅绝不自动重放。
    proxy.closeAllConnections();
    const keysError = await keysPending;
    expect(isWriteOutcomeUnknown(keysError)).toBe(true);

    // 等待共享会话自动重连并恢复到新代次，同时重订阅事件流。
    await expect
      .poll(
        async () => {
          const latest = await sessions!.list(AbortSignal.timeout(5_000)).catch(() => []);
          return (
            latest[0]?.status?.state === "connected" && (latest[0]?.status?.generation ?? 0) >= 2
          );
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    // 探针与故障代理统计共同证明：terminal.keys 恰好发生 1 次，断线重连与重订阅零重放。
    await expect
      .poll(async () => countOccurrences((await core!.probe()).keys, hex("k")), { timeout: 10_000 })
      .toBe(1);
    expect((proxy.stats().methodCounts["terminal.keys"] ?? 0) - keysBefore).toBe(1);

    // 4. 故障注入：terminal.send 发出后丢弃回执（迟到/超时），不重放且探针仅收到恰好 1 份字节。
    const [recoveredSession] = await sessions.list(AbortSignal.timeout(10_000));
    expect(recoveredSession).toBeDefined();
    const sendToken = "ONCE260";
    const sendBefore = proxy.stats().methodCounts["terminal.send"] ?? 0;
    const heldSend = proxy.holdNextReply("terminal.send");
    const sendPending = captureRejection(
      recoveredSession!.input(probeAddress, { text: sendToken }, AbortSignal.timeout(300)),
    );
    await heldSend.held;
    const sendError = await sendPending;
    expect(isWriteOutcomeUnknown(sendError)).toBe(true);

    // 放行迟到旧回执并再次触发断链重连，确认旧回执被安全丢弃且探针仍恰好只有 1 份字节。
    heldSend.release();
    proxy.closeAllConnections();
    await expect
      .poll(
        async () => {
          const latest = await sessions!.list(AbortSignal.timeout(5_000)).catch(() => []);
          return (
            latest[0]?.status?.state === "connected" && (latest[0]?.status?.generation ?? 0) >= 3
          );
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    await expect
      .poll(async () => countOccurrences((await core!.probe()).keys, hex(sendToken)), {
        timeout: 10_000,
      })
      .toBe(1);
    const probeAfter = await core.probe();
    expect(probeAfter.pid).toBe(probeBefore.pid);
    expect((proxy.stats().methodCounts["terminal.send"] ?? 0) - sendBefore).toBe(1);
  } finally {
    await cleanUp(
      () => sessions?.close(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("创建终端（terminal.run / doc.set）：回执丢失展示结果未知、断线重连零重放、恢复后经共享目录核对并忽略迟到旧回执", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-write-create-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let env: LocalEnvironment | undefined;

  try {
    core = await startCore(join(root, "core"), "write-create-probe", join(root, "upstream.sock"));
    const initialList = (await coreRpc(core.socketPath, "terminal.list", { all: true })).result as {
      terminals: { address: string; name?: string | null; state: string }[];
    };
    const initialAddress =
      initialList.terminals.find((t) => t.name === "write-create-probe")?.address ??
      initialList.terminals.find((t) => t.state === "live")?.address ??
      "t7";
    await seedSpace(core.socketPath, initialAddress);

    proxy = await startCoreFaultProxy(core.socketPath, join(root, "proxy.sock"));
    env = await startLocalEnvironment({ root, coreSocket: proxy.socketPath });
    const owner = await env.owner();

    await env.signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(env.href);

    const pane = page.locator('[data-slot="pane-card"]');
    await expect(pane).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "写操作核对" })).toBeVisible();

    const dirRes = await owner("/api/terminals");
    expect(dirRes.status).toBe(200);
    const { cores } = (await dirRes.json()) as { cores: { coreId: string }[] };
    const coreId = cores[0]?.coreId;
    expect(coreId).toBeTruthy();

    // ---- 对照组：明确拒绝（非法 worktree / 不存在 core）绝不返回 outcome_unknown ----
    const rejectedWorktree = await owner("/api/layout/edit", {
      coreId,
      version: 1,
      intent: {
        kind: "create-terminal",
        id: crypto.randomUUID(),
        placement: { kind: "tab", spaceId: "sp-write" },
        run: { kind: "shell" },
        worktree: "/non-existent-worktree-260",
      },
    });
    expect(rejectedWorktree.status).toBe(400);
    await expect(rejectedWorktree.json()).resolves.toEqual({ error: "invalid_worktree" });

    const missingCore = await owner("/api/layout/edit", {
      coreId: "core-missing-260",
      version: 1,
      intent: {
        kind: "create-terminal",
        id: crypto.randomUUID(),
        placement: { kind: "tab", spaceId: "sp-write" },
        run: { kind: "shell" },
        worktree: null,
      },
    });
    expect(missingCore.status).toBe(404);
    await expect(missingCore.json()).resolves.toEqual({ error: "core_unavailable" });

    // ---- 场景 A：terminal.run 发出后丢弃回执 + 断线重连 ----
    const runCountBeforeA = proxy.stats().methodCounts["terminal.run"] ?? 0;
    const droppedRun = proxy.dropNextReply("terminal.run");

    // 打开「新建终端」弹窗并提交创建（选择 shell 预设）
    await page.getByRole("button", { name: "New terminal" }).click();
    const dialog = page.getByRole("dialog", { name: "New terminal" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: /shell/i }).click();
    await dialog.getByLabel(/Task name/).fill("回执丢失核对A");
    await dialog.getByRole("button", { name: /Create/ }).click();

    // 等 terminal.run 已到达 core 且回执被故障代理丢弃，然后立即断链模拟连接中断。
    await droppedRun;
    proxy.closeAllConnections();

    // 界面进入结果未知核对流程，且连接恢复同步共享目录后，自动从目录发现新建终端并阻止重复提交。
    const banner = dialog.locator('[data-slot="create-outcome-banner"]');
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(banner).toContainText(
      /Found the new terminal \(.+\) in the shared directory\. Do not create again\./,
      {
        timeout: 20_000,
      },
    );
    expect(await banner.getAttribute("data-outcome")).toBe("found_in_directory");
    await expect(dialog.getByRole("button", { name: /Create/ })).toBeDisabled();

    // 核实 core 记录：terminal.run 恰好只发生 1 次，且 core 中新增终端恰好 1 个。
    expect((proxy.stats().methodCounts["terminal.run"] ?? 0) - runCountBeforeA).toBe(1);
    const listAfterA = (await coreRpc(core.socketPath, "terminal.list", { all: true })).result as {
      terminals: { address: string }[];
    };
    expect(listAfterA.terminals.length).toBe(initialList.terminals.length + 1);

    await dialog.locator("form").getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);

    // ---- 场景 B：doc.set 发出后扣住回执（迟到回执）+ 超时返回 outcome_unknown + 恢复后布局与目录核对 ----
    const runCountBeforeB = proxy.stats().methodCounts["terminal.run"] ?? 0;
    const docSetBeforeB = proxy.stats().methodCounts["doc.set"] ?? 0;
    const heldDocSet = proxy.holdNextReply("doc.set");

    await page.getByRole("button", { name: "New terminal" }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: /shell/i }).click();
    await dialog.getByLabel(/Task name/).fill("布局回执丢失B");
    await dialog.getByRole("button", { name: /Create/ }).click();

    // 等待 doc.set 已写入 core 且回复被扣住；不手动断链，等待单次 RPC 超时（3s）返回 504 outcome_unknown。
    await heldDocSet.held;

    const bannerB = dialog.locator('[data-slot="create-outcome-banner"]');
    await expect(bannerB).toBeVisible({ timeout: 15_000 });
    // 因为 doc.set 已在 core 落盘且 createTerminal 未误杀刚开的终端，核对后确认在布局与目录中已建成。
    await expect(bannerB).toContainText(
      "Confirmed in the shared directory and layout that the terminal was created.",
      {
        timeout: 20_000,
      },
    );
    expect(await bannerB.getAttribute("data-outcome")).toBe("found_in_layout");

    // 放行迟到的旧 doc.set 回执并断链重连一次，验证迟到旧回执被安全丢弃、不触发重放、不改新会话状态。
    heldDocSet.release();
    proxy.closeAllConnections();
    await page.waitForTimeout(400);

    expect((proxy.stats().methodCounts["terminal.run"] ?? 0) - runCountBeforeB).toBe(1);
    expect((proxy.stats().methodCounts["doc.set"] ?? 0) - docSetBeforeB).toBe(1);

    const listAfterB = (await coreRpc(core.socketPath, "terminal.list", { all: true })).result as {
      terminals: { address: string }[];
    };
    expect(listAfterB.terminals.length).toBe(initialList.terminals.length + 2);

    // 点「打开新终端」直接切入已建好的窗格，不再次发起创建。
    await dialog.getByRole("button", { name: "Open new terminal" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "布局回执丢失B" })).toBeVisible({ timeout: 10_000 });
    expect((proxy.stats().methodCounts["terminal.run"] ?? 0) - runCountBeforeB).toBe(1);
    expect((proxy.stats().methodCounts["doc.set"] ?? 0) - docSetBeforeB).toBe(1);
  } finally {
    await cleanUp(
      () => env?.dispose(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
