import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  applyInboxEvent,
  inboxEventSchema,
  type InboxEntry,
  type TerminalInbox,
} from "../../contexts/terminals/src/contract.ts";
import {
  createDevice,
  environmentStream,
  environmentRequest,
  proveDevice,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// Inbox 流对照真实隔离 core：探针按 stdin 指令上报 OSC 7501，每一步 Inbox 流里的条目都与 `hc get`
// 逐字段一致；未上报终端只出现在降级列表；子终端带父引用；core 重启后从新快照恢复。

/** 领域模型第 0 节的分组表（独立于实现的期望来源）。 */
const GROUPS: Record<string, string> = {
  blocked: "attention",
  error: "attention",
  working: "active",
  done: "done",
  idle: "idle",
};

const PROBE = String.raw`
import base64, subprocess, sys
hc = sys.argv[1]
b = lambda text: base64.b64encode(text.encode()).decode()
def report(fields): print('\x1b]7501;' + fields + '\x1b\\', end='', flush=True)
for line in sys.stdin:
    command = line.strip()
    if command == 'w': report('state=working:progress=40:title=' + b('整理提交'))
    elif command == 'b': report('state=blocked:app=claude:kind=question:msg=' + b('要继续推送吗？'))
    elif command == 'd': report('state=done')
    elif command == 'i': report('state=idle')
    elif command == 'e': report('state=error')
    elif command == 'c':
        subprocess.run([hc, 'run', '--bg', '--no-notify', '--name', 'helper', 'python3', '-u', '-c',
            "import time; print('\\x1b]7501;state=working\\x1b\\\\', end='', flush=True); time.sleep(600)"],
            check=True, stdout=subprocess.DEVNULL)
    elif command == 'x': break
`;

interface CoreTerminal {
  address: string;
  name: string | null;
  title: string;
  state: string;
  reported: boolean;
  status: {
    state: string;
    app?: string;
    kind?: string | null;
    msg?: string;
    title?: string;
    progress?: number | null;
  } | null;
  status_ms: number | null;
  created_ms: number;
  turn: number;
  parent: string | null;
  foreground: { cwd: string } | null;
}

/** 按 ticket 字段口径从 `hc get` 写出期望条目。 */
function expectedEntry(coreId: string, terminal: CoreTerminal) {
  const reference = { environmentId: expect.any(String), coreId, address: terminal.address };
  const status = terminal.status;
  return {
    reference,
    group: status ? GROUPS[status.state] : "idle",
    state: status?.state ?? null,
    title: status?.title || terminal.name || terminal.title || terminal.address,
    agent: status?.app ?? null,
    kind: status?.kind ?? null,
    message: status?.msg ?? null,
    progress: status?.progress ?? null,
    since: terminal.status_ms,
    turn: terminal.turn,
    parent: terminal.parent ? { ...reference, address: terminal.parent } : null,
    cwd: terminal.foreground?.cwd ?? null,
    request:
      status?.state === "blocked"
        ? {
            reference,
            createdAt: terminal.created_ms,
            turn: terminal.turn,
            blockedAt: terminal.status_ms,
          }
        : null,
    createdAt: terminal.created_ms,
    mark: { read: false, snoozedUntil: null, remindedAt: null, muted: false },
  };
}

/** 后台读一条 Inbox 流，随时可取最新的 Inbox。 */
async function followInbox(linked: LinkedEnvironment, device: TestDevice, session: string) {
  const proof = await proveDevice(linked.target, device, "inbox", session);
  const stream = await environmentStream(linked.target, "/api/inbox/stream", proof, session);
  expect(stream.status).toBe(200);
  const state: { inbox: TerminalInbox | undefined; ended: boolean } = {
    inbox: undefined,
    ended: false,
  };
  void (async () => {
    try {
      for await (const line of stream.lines)
        state.inbox = applyInboxEvent(state.inbox, inboxEventSchema.parse(line));
    } catch {
      // 流被关闭或断开；由 ended 标出。
    } finally {
      state.ended = true;
    }
  })();
  return { state, close: () => stream.close() };
}

test("Inbox 流随探针五种状态与 hc get 逐字段一致，并在 core 重启后从新快照恢复", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const hc = process.env.SIGO_TEST_HC;
  test.skip(!hc, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-agent-inbox-");
  const environment = {
    PATH: process.env.PATH,
    HOME: root,
    HC_SOCKET: join(root, "hc.sock"),
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  function core(...args: string[]) {
    return execFileSync(hc!, args, {
      env: environment,
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
  }
  function get(address: string): CoreTerminal {
    return JSON.parse(core("get", address, "--json")) as CoreTerminal;
  }
  writeFileSync(join(root, "probe.py"), PROBE);
  let linked: LinkedEnvironment | undefined;
  let coreStarted = false;
  try {
    core("server", "start");
    coreStarted = true;
    const run = (...args: string[]) =>
      (
        JSON.parse(core("run", "--bg", "--no-parent", "--no-notify", ...args)) as {
          address: string;
        }
      ).address;
    const probe = run("--name", "probe", "python3", "-u", join(root, "probe.py"), hc!);
    const plain = run("--name", "plain", "python3", "-c", "import time; time.sleep(600)");
    linked = await startLinkedEnvironment({ browser, root, coreSocket: environment.HC_SOCKET });
    const device = await createDevice();
    const session = await linked.trust(device);
    await expect
      .poll(async () => {
        const proof = await proveDevice(linked!.target, device, "inbox", session);
        return (await environmentRequest(linked!.target, "/api/inbox", proof, session)).status;
      })
      .toBe(200);
    let follower = await followInbox(linked, device, session);

    // 没有任何已上报终端：降级为 live 终端列表，两个都在。
    await expect
      .poll(() => follower.state.inbox?.fallback?.map(({ title }) => title).sort())
      .toEqual(["plain", "probe"]);
    expect(follower.state.inbox?.entries).toEqual([]);
    const coreId = follower.state.inbox!.fallback![0]!.reference.coreId;

    const entryOf = (address: string) =>
      follower.state.inbox?.entries.find((entry) => entry.reference.address === address);
    /** 每次重读 `hc get`，直到流里的条目与它逐字段一致。 */
    const matchesCore = async (address: string, present = true) => {
      if (present) await expect.poll(() => entryOf(address), { timeout: 10_000 }).toBeDefined();
      await expect(() => {
        const terminal = get(address);
        expect(entryOf(address)).toEqual(
          terminal.state === "live" && terminal.reported && terminal.foreground
            ? expectedEntry(coreId, terminal)
            : undefined,
        );
      }).toPass({ timeout: 10_000 });
    };
    for (const [command, state] of [
      ["w", "working"],
      ["b", "blocked"],
      ["d", "done"],
      ["i", "idle"],
      ["e", "error"],
    ] as const) {
      core("keys", probe, command, "enter");
      await expect.poll(() => get(probe).status?.state, { timeout: 15_000 }).toBe(state);
      await matchesCore(probe);
      const expected = expectedEntry(coreId, get(probe));
      expect(expected.group).toBe(GROUPS[state]);
      if (state === "working") expect(expected).toMatchObject({ title: "整理提交", progress: 40 });
      if (state === "blocked")
        expect(expected).toMatchObject({
          agent: "claude",
          kind: "question",
          message: "要继续推送吗？",
        });
      // agent 类型随每条上报：这一条没带 app 时条目不显示 agent 名。
      else expect(expected).toMatchObject({ agent: null });
      expect(follower.state.inbox?.fallback).toBeNull();
      // 未上报的终端始终不进 Inbox。
      expect(entryOf(plain)).toBeUndefined();
    }

    // 探针带父终端启动的子终端：条目带父引用，与 hc get 一致。
    core("keys", probe, "c", "enter");
    let helper: string | undefined;
    await expect
      .poll(
        () => {
          const listed = JSON.parse(core("ls", "--json")) as { terminals: CoreTerminal[] };
          helper = listed.terminals.find(({ name }) => name === "helper")?.address;
          return helper && get(helper).status?.state;
        },
        { timeout: 15_000 },
      )
      .toBe("working");
    expect(get(helper!).parent).toBe(probe);
    await matchesCore(helper!);
    expect((entryOf(helper!) as InboxEntry).parent?.address).toBe(probe);

    // core 计划内重启（程序保留）：订阅被打断，流结束；重新订阅后从新快照恢复同样的条目。
    core("server", "restart");
    await expect.poll(() => follower.state.ended, { timeout: 20_000 }).toBe(true);
    follower.close();
    await expect
      .poll(
        async () => {
          const proof = await proveDevice(linked!.target, device, "inbox", session);
          return (await environmentRequest(linked!.target, "/api/inbox", proof, session)).status;
        },
        { timeout: 20_000 },
      )
      .toBe(200);
    follower = await followInbox(linked, device, session);
    // 探针是 error（等你处理），helper 是 working（进行中）：分组顺序固定。
    await expect(() =>
      expect(follower.state.inbox?.entries).toEqual([
        expectedEntry(coreId, get(probe)),
        expectedEntry(coreId, get(helper!)),
      ]),
    ).toPass({ timeout: 10_000 });

    // 探针退出：条目离开 Inbox；流在重连后的这条订阅上继续增量。
    core("keys", probe, "x", "enter");
    await expect.poll(() => get(probe).state, { timeout: 15_000 }).toBe("finished");
    await expect.poll(() => entryOf(probe)).toBeUndefined();
    // helper 是否随父终端结束由 core 决定；条目与 hc get 保持一致。
    await matchesCore(helper!, false);

    // core 停止再启动：旧终端全部结束，新快照里只有新探针，不残留旧条目。
    core("server", "stop");
    coreStarted = false;
    await expect.poll(() => follower.state.ended, { timeout: 20_000 }).toBe(true);
    follower.close();
    core("server", "start");
    coreStarted = true;
    const next = run("--name", "probe-2", "python3", "-u", join(root, "probe.py"), hc!);
    core("keys", next, "b", "enter");
    await expect.poll(() => get(next).status?.state, { timeout: 15_000 }).toBe("blocked");
    await expect
      .poll(
        async () => {
          const proof = await proveDevice(linked!.target, device, "inbox", session);
          return (await environmentRequest(linked!.target, "/api/inbox", proof, session)).status;
        },
        { timeout: 20_000 },
      )
      .toBe(200);
    follower = await followInbox(linked, device, session);
    await expect(() =>
      expect(follower.state.inbox?.entries).toEqual([expectedEntry(coreId, get(next))]),
    ).toPass({ timeout: 15_000 });
    follower.close();
  } finally {
    try {
      await linked?.dispose();
    } finally {
      try {
        if (coreStarted) core("server", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
