import {
  CoreInputUnavailable,
  CoreSessionError,
  CoreSessions,
  isWriteOutcomeUnknown,
  type CoreSession,
} from "@sigo/environment/server";
import { layoutEditSchema } from "@sigo/layout/contract";
import { createTerminal, type CoreDocuments, type TerminalLauncher } from "@sigo/layout/server";
import { replyToRequest, TerminalControl } from "@sigo/terminals/server";
import { describe, expect, test } from "vitest";

import {
  handleWorkbenchApi,
  TerminalReruns,
  type WorkbenchAccess,
  type WorkbenchOptions,
} from "../src/workbench.ts";
import { memoryDocuments } from "./memory-documents.ts";

const seed = {
  spaces: [
    {
      id: "sp-a",
      name: "sigo",
      folder: "",
      tabs: [
        {
          id: "tb-1",
          name: "主标签",
          root: {
            id: "tb-1",
            type: "row",
            children: [{ id: "p-1", type: "block", content: { terminal: "t7" } }],
          },
        },
      ],
    },
  ],
};

function createEdit(version: number, name?: string) {
  const parsed = layoutEditSchema.parse({
    coreId: "core-1",
    version,
    intent: {
      kind: "create-terminal",
      id: crypto.randomUUID(),
      placement: { kind: "tab", spaceId: "sp-a" },
      run: { kind: "shell" },
      worktree: null,
      ...(name && { name }),
    },
  });
  if (parsed.intent.kind !== "create-terminal") throw new Error("not create-terminal");
  return { ...parsed, intent: parsed.intent };
}

function ownerAccess(overrides: Partial<WorkbenchAccess> = {}): WorkbenchAccess {
  return {
    controlScopeId: "owner-1",
    mayControl: () => true,
    holder: () => ({ kind: "computer" }),
    active: () => true,
    authorize: () => undefined,
    watch: () => () => undefined,
    ...overrides,
  };
}

describe("Companion 与领域层写操作结果未知语义（SIGO-260）", () => {
  test("createTerminal：doc.set 回执丢失（outcomeUnknown）时不收回刚开的终端，与明确失败收回严格区分", async () => {
    const layout = memoryDocuments(seed);
    const runs: number[] = [];
    const kills: string[] = [];
    const launcher: TerminalLauncher = {
      cwd: async () => "/work",
      addWorktree: async () => ({ rejected: "failed" }),
      run: async () => {
        runs.push(runs.length + 1);
        return { address: `t${100 + runs.length}`, cwd: "/work" };
      },
      kill: async (address) => {
        kills.push(address);
      },
    };

    const unknownDocs: CoreDocuments = {
      read: layout.documents.read,
      write: async () => {
        throw new CoreSessionError("rpc", "timeout", {
          method: "doc.set",
          outcomeUnknown: true,
        });
      },
    };

    await expect(
      createTerminal(unknownDocs, launcher, "/bin/zsh", createEdit(1, "未知任务")),
    ).rejects.toSatisfy((error: unknown) => isWriteOutcomeUnknown(error));
    // doc.set 可能已在 core 成功，绝不能误杀刚启动的终端，也不重放 terminal.run。
    expect(runs).toHaveLength(1);
    expect(kills).toEqual([]);

    // 对照：写布局前明确失败（非 outcomeUnknown）照常收回刚开的终端。
    const definiteFailDocs: CoreDocuments = {
      read: layout.documents.read,
      write: async () => {
        throw new CoreSessionError("stream", "closed", {
          method: "doc.set",
          outcomeUnknown: false,
        });
      },
    };
    await expect(
      createTerminal(definiteFailDocs, launcher, "/bin/zsh", createEdit(1, "明确失败")),
    ).rejects.toBeInstanceOf(CoreSessionError);
    expect(kills).toEqual(["t102"]);
  });

  test("/api/layout/edit：terminal.run 回执丢失返回 504 outcome_unknown，不重放且不降级为 401/503", async () => {
    const layout = memoryDocuments(seed);
    let runCalls = 0;
    let active = true;
    const fakeCore: CoreSession = {
      coreId: "core-1",
      name: "default",
      directory: { terminals: [{ address: "t7", state: "live" }] },
      documents: () => layout.documents,
      follow: async () => {
        throw new Error("unused");
      },
      observe: async function* () {},
      terminal: async () => undefined,
      run: async () => {
        runCalls += 1;
        // 模拟写操作已发出期间会话突然失效且回执丢失：仍必须回 504 outcome_unknown，绝不回 401。
        active = false;
        throw new CoreSessionError("stream", "closed", {
          method: "terminal.run",
          outcomeUnknown: true,
        });
      },
      kill: async () => {},
      label: async () => {},
      screen: async () => undefined,
      openActive: async () => {
        throw new Error("unused");
      },
      input: async () => {},
    };
    const coreSessions = {
      find: async (coreId: string) => (coreId === "core-1" ? fakeCore : undefined),
    } as unknown as CoreSessions;
    const options: WorkbenchOptions = {
      coreSessions,
      terminalControl: new TerminalControl(coreSessions, "env-1"),
      environmentId: "env-1",
      reruns: new TerminalReruns(coreSessions, "env-1"),
    };

    const editBody = createEdit(1, "断线新建");
    const response = await handleWorkbenchApi(
      {
        method: "POST",
        path: "/api/layout/edit",
        json: async () => editBody,
      },
      options,
      ownerAccess({ active: () => active }),
    );
    expect(response.status).toBe(504);
    await expect(response.json()).resolves.toEqual({
      error: "outcome_unknown",
      outcomeUnknown: true,
    });
    expect(runCalls).toBe(1);
  });

  test("/api/terminal/input：写入异常返回 504 outcome_unknown，写入前不可用返回 503，冲突返回 409", async () => {
    let sendMode: "throw_unknown" | "false" = "throw_unknown";
    const fakeCore: CoreSession = {
      coreId: "core-1",
      name: "default",
      directory: { terminals: [{ address: "t7", state: "live" }] },
      documents: () => memoryDocuments(seed).documents,
      follow: async () => {
        throw new Error("unused");
      },
      observe: async function* () {},
      terminal: async () => ({ address: "t7", state: "live" }),
      run: async () => "t8",
      kill: async () => {},
      label: async () => {},
      screen: async () => undefined,
      openActive: async () => ({
        send: () => {
          if (sendMode === "throw_unknown") {
            throw new CoreSessionError("stream", "closed", {
              method: "terminal.input",
              outcomeUnknown: true,
            });
          }
          return false;
        },
        closed: new Promise(() => {}),
      }),
      input: async () => {},
    };
    const coreSessions = {
      find: async (coreId: string) => (coreId === "core-1" ? fakeCore : undefined),
    } as unknown as CoreSessions;
    const control = new TerminalControl(coreSessions, "env-1");
    const options: WorkbenchOptions = {
      coreSessions,
      terminalControl: control,
      environmentId: "env-1",
      reruns: new TerminalReruns(coreSessions, "env-1"),
    };

    let latestEvent: { streamId: string; generation: string } | undefined;
    const unwatch = control.watch(
      { environmentId: "env-1", coreId: "core-1", address: "t7" },
      "owner-1",
      (ev) => {
        latestEvent = { streamId: ev.streamId, generation: ev.generation };
      },
    );
    try {
      expect(latestEvent).toBeDefined();
      const taken = await control.take(
        "owner-1",
        latestEvent!,
        { cols: 80, rows: 24 },
        { kind: "computer" },
      );
      if (taken === "conflict" || taken === "unavailable") throw new Error("take failed");

      // 1. 写入过程断链 -> 504 outcome_unknown
      const unknownRes = await handleWorkbenchApi(
        {
          method: "POST",
          path: "/api/terminal/input",
          json: async () => ({
            streamId: latestEvent!.streamId,
            generation: taken.generation,
            receipt: taken.receipt,
            command: { kind: "data", data: Buffer.from("ls\n").toString("base64") },
          }),
        },
        options,
        ownerAccess(),
      );
      expect(unknownRes.status).toBe(504);
      await expect(unknownRes.json()).resolves.toEqual({
        error: "outcome_unknown",
        outcomeUnknown: true,
      });

      // 2. 写入前 socket 不可写 -> 503 core_unavailable（未发送）
      sendMode = "false";
      const unsentRes = await handleWorkbenchApi(
        {
          method: "POST",
          path: "/api/terminal/input",
          json: async () => ({
            streamId: latestEvent!.streamId,
            generation: taken.generation,
            receipt: taken.receipt,
            command: { kind: "data", data: Buffer.from("a").toString("base64") },
          }),
        },
        options,
        ownerAccess(),
      );
      expect(unsentRes.status).toBe(503);
      await expect(unsentRes.json()).resolves.toEqual({ error: "core_unavailable" });

      // 3. 过期回执 -> 409 control_changed（明确拒绝）
      const conflictRes = await handleWorkbenchApi(
        {
          method: "POST",
          path: "/api/terminal/input",
          json: async () => ({
            streamId: latestEvent!.streamId,
            generation: crypto.randomUUID(),
            receipt: taken.receipt,
            command: { kind: "data", data: Buffer.from("b").toString("base64") },
          }),
        },
        options,
        ownerAccess(),
      );
      expect(conflictRes.status).toBe(409);
    } finally {
      unwatch();
    }
  });

  test("TerminalControl.reply 与 replyToRequest：输入回执丢失返回 unknown/outcome_unknown，与明确拒绝区分且只调用 core.input 一次", async () => {
    let inputCalls = 0;
    let mode: "unknown" | "rejected" = "unknown";
    const blockedTerminal = {
      address: "t7",
      name: "agent",
      title: "claude",
      state: "live",
      reported: true,
      status: { state: "blocked", app: "claude", msg: "需要确认" },
      created_ms: 1_000,
      status_ms: 5_000,
      turn: 2,
      parent: null,
      foreground: { cwd: "/work" },
    };
    const fakeCore: CoreSession = {
      coreId: "core-1",
      name: "default",
      directory: { terminals: [blockedTerminal] },
      documents: () => memoryDocuments(seed).documents,
      follow: async () => {
        throw new Error("unused");
      },
      observe: async function* () {},
      terminal: async () => blockedTerminal,
      run: async () => "t8",
      kill: async () => {},
      label: async () => {},
      screen: async () => undefined,
      openActive: async () => {
        throw new Error("unused");
      },
      input: async () => {
        inputCalls += 1;
        if (mode === "unknown") {
          throw new CoreSessionError("rpc", "timeout", {
            method: "terminal.keys",
            outcomeUnknown: true,
          });
        }
        throw new CoreInputUnavailable();
      },
    };
    const coreSessions = {
      list: async () => [fakeCore],
      find: async (coreId: string) => (coreId === "core-1" ? fakeCore : undefined),
    } as unknown as CoreSessions;
    const control = new TerminalControl(coreSessions, "env-1");
    const request = {
      reference: { environmentId: "env-1", coreId: "core-1", address: "t7" },
      createdAt: 1_000,
      turn: 2,
      blockedAt: 5_000,
    };

    const unknownOutcome = await replyToRequest(
      { coreSessions, environmentId: "env-1", control },
      request,
      { kind: "key", key: "enter" },
      { kind: "computer" },
      AbortSignal.timeout(5_000),
    );
    expect(unknownOutcome).toBe("outcome_unknown");
    expect(inputCalls).toBe(1);

    mode = "rejected";
    const rejectedOutcome = await control.reply(
      request.reference,
      { kind: "computer" },
      { kind: "key", key: "enter" },
      AbortSignal.timeout(5_000),
    );
    expect(rejectedOutcome).toBe("unavailable");
    expect(inputCalls).toBe(2);
  });
});
