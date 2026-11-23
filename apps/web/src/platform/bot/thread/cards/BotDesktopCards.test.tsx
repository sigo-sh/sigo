// @vitest-environment jsdom
// 桌面节点线程卡（SIGLA-2246，规格 §4.3 / §7 / §10.6）：网页卡、确认状态卡 6 态（卡上无批准按钮）、错误卡只含导航动作、
// 卡头「在 <电脑名> 上」。
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import {
  executionTargetRuntimeSlot,
  type DesktopBackgroundCommandView,
  type DesktopThreadCard,
} from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { act, fireEvent, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { BotDesktopThreadCard } from "./BotDesktopCards";

const live = vi.hoisted(() => ({
  commands: [] as DesktopBackgroundCommandView[],
}));

// 后台命令卡的真 hook 跑在假 apps/bot 上（ADR-0323 §5）：DO 镜像 = `GET /desktop-nodes`，停止 = `POST …/commands/:commandId/stop`；
// 读模型（`desktopBackgroundDisplay`）也用真的。
const fake = createTestBotRuntime({
  routes: {
    "GET /desktop-nodes": () => ({
      nodes: [
        {
          nodeId: "n1",
          name: "MacBook Pro",
          online: true,
          lastSeenAt: "2026-11-11T08:00:00.000Z",
          enabled: true,
          disabledRemotely: false,
          trusted: false,
          approvers: [],
          commands: live.commands,
          activity: [],
        },
      ],
    }),
    "POST /desktop-nodes/:nodeId/commands/:commandId/stop": () => ({}),
  },
});
let restoreFetch: () => void = () => undefined;
beforeEach(() => {
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());
// 同真实现：run 抛错被吞成 undefined（真实现弹错误 toast），不留未处理拒绝。
vi.mock("@sigla/uikit/ui/submit-toast", () => ({
  submitToast: ({ run }: { run: () => Promise<unknown> }) => run().catch(() => undefined),
}));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params: { locale: string };
    children: ReactNode;
  }) => (
    <a href={to.replace("$locale", params.locale)} {...rest}>
      {children}
    </a>
  ),
}));

const target = { kind: "desktop", nodeId: "n1", name: "MacBook Pro" } as const;

function renderCard(card: DesktopThreadCard) {
  return render(<BotDesktopThreadCard card={card} />);
}

describe("终端卡（SIGLA-2255）", () => {
  const command = {
    kind: "desktop.command",
    command: "git status",
    cwd: "/Users/a/code",
    status: "exited",
    exitCode: 1,
    durationMs: 1_234,
    timeoutSec: 120,
    executionTarget: target,
  } as const;

  it("复用云电脑终端卡：命令 / exit 1 · 1.2s / 输出；标出放行来源与残留进程", () => {
    renderCard({
      kind: "command",
      toolCallId: "c1",
      card: { ...command, leftoverProcesses: 2, side: "phone" },
      output: "fatal: not a git repository\n",
    });
    expect(screen.getByTestId("bot-card-execution-target").textContent).toBe("On MacBook Pro");
    const terminal = screen.getByTestId("bot-computer-exec-c1");
    expect(terminal.dataset["status"]).toBe("exited");
    expect(terminal.textContent).toContain("git status");
    expect(terminal.textContent).toContain("exit 1 · 1.2s");
    expect(terminal.textContent).toContain("fatal: not a git repository");
    expect(screen.getByTestId("bot-desktop-command-side").textContent).toBe(
      "Allowed on your phone",
    );
    expect(screen.getByTestId("bot-desktop-command-side").dataset["side"]).toBe("phone");
    expect(screen.getByTestId("bot-desktop-command-leftovers").textContent).toBe(
      "2 leftover processes were stopped",
    );
  });

  it("被停止：终端卡切到 Stopped 并保留已产生的输出", () => {
    renderCard({
      kind: "command",
      toolCallId: "c3",
      card: {
        ...command,
        status: "stopped",
        exitCode: null,
        durationMs: 900,
        side: "desktop",
      },
      output: "partial output\n",
    });
    const terminal = screen.getByTestId("bot-computer-exec-c3");
    expect(terminal.dataset["status"]).toBe("stopped");
    expect(terminal.textContent).toContain("Stopped");
    expect(terminal.textContent).toContain("partial output");
    expect(screen.getByTestId("bot-desktop-command-side").textContent).toBe(
      "Allowed on MacBook Pro",
    );
  });

  it("已信任：显示「不用再问」；超时卡标时限并默认展开输出", () => {
    renderCard({
      kind: "command",
      toolCallId: "c2",
      card: {
        ...command,
        status: "timeout",
        exitCode: null,
        durationMs: 120_000,
        timeoutSec: 120,
        side: "trusted",
      },
      output: "partial output\n",
    });
    const terminal = screen.getByTestId("bot-computer-exec-c2");
    expect(terminal.dataset["status"]).toBe("timeout");
    expect(terminal.textContent).toContain("Timed out · 120s");
    expect(terminal.textContent).toContain("partial output");
    expect(screen.getByTestId("bot-desktop-command-side").textContent).toBe(
      "Ran without asking (MacBook Pro is trusted)",
    );
    expect(screen.queryByTestId("bot-desktop-command-leftovers")).toBeNull();
  });
});

describe("文件卡（SIGLA-2254）", () => {
  const file = {
    kind: "desktop.file",
    path: "/Users/a/notes/todo.md",
    executionTarget: target,
  } as const;

  it("写：文件名 + 完整路径 + 大小与「覆盖已有文件」；卡头标电脑名；不给任何按钮", () => {
    renderCard({
      kind: "file",
      toolCallId: "w1",
      card: { ...file, op: "write", sizeBytes: 2_560, overwrote: true },
    });
    const card = screen.getByTestId("bot-desktop-file");
    expect(card.dataset["op"]).toBe("write");
    expect(card.textContent).toContain("todo.md");
    expect(card.textContent).toContain("/Users/a/notes/todo.md");
    expect(card.textContent).toContain("2.5 KB · replaced the existing file");
    expect(card.textContent).toContain("Wrote");
    expect(screen.getByTestId("bot-card-execution-target").textContent).toBe("On MacBook Pro");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("写新文件：字节数 + 「新文件」", () => {
    renderCard({
      kind: "file",
      toolCallId: "w2",
      card: { ...file, op: "write", sizeBytes: 12, overwrote: false },
    });
    expect(screen.getByTestId("bot-desktop-file").textContent).toContain("12 bytes · new file");
  });

  it("读：行范围；列：目录名与条数", () => {
    renderCard({
      kind: "file",
      toolCallId: "r1",
      card: { ...file, op: "read", sizeBytes: 40, lines: { from: 1, count: 2_000, total: 2_500 } },
    });
    expect(screen.getByTestId("bot-desktop-file").textContent).toContain("Lines 1–2,000 of 2,500");
    renderCard({
      kind: "file",
      toolCallId: "l1",
      card: { ...file, op: "list", path: "/Users/a/notes/", count: 3 },
    });
    const list = screen.getAllByTestId("bot-desktop-file").at(-1)!;
    expect(list.textContent).toContain("notes");
    expect(list.textContent).toContain("3 items");
    expect(list.textContent).toContain("Listed");
  });

  it("复制到云电脑（SIGLA-2257）：源路径 → 云电脑路径 + 大小；卡头标电脑名", () => {
    renderCard({
      kind: "file",
      toolCallId: "p1",
      card: {
        ...file,
        op: "copy",
        sizeBytes: 2_560,
        computerPath: "/workspace/uploads/todo.md",
      },
    });
    const card = screen.getByTestId("bot-desktop-file");
    expect(card.dataset["op"]).toBe("copy");
    expect(card.textContent).toContain("/Users/a/notes/todo.md");
    expect(card.textContent).toContain("2.5 KB · copied to the cloud computer");
    expect(card.textContent).toContain("Copied");
    expect(screen.getByTestId("bot-desktop-file-target").textContent).toBe(
      "/workspace/uploads/todo.md",
    );
    expect(screen.getByTestId("bot-card-execution-target").textContent).toBe("On MacBook Pro");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("网页卡", () => {
  it("标题 + 站点；卡头标「在 <电脑名> 上」；不显示正文", () => {
    renderCard({
      kind: "browser",
      toolCallId: "c1",
      card: {
        kind: "desktop.browser",
        url: "https://example.com/posts/1?secret=1",
        title: "A post",
        tabId: "3",
        capturedAt: "2026-11-10T00:00:00.000Z",
        executionTarget: target,
      },
    });
    const card = screen.getByTestId("bot-desktop-browser");
    expect(card.textContent).toContain("A post");
    expect(card.textContent).toContain("example.com");
    expect(card.textContent).toContain("Read");
    expect(screen.getByTestId("bot-card-execution-target").textContent).toBe("On MacBook Pro");
    // 不展示正文 / 查询串
    expect(card.textContent).not.toContain("secret=1");
  });
});

describe("确认状态卡 6 态", () => {
  const cases = [
    ["pending", "Waiting for your OK"],
    ["allowed", "Allowed"],
    ["denied", "Declined"],
    ["timeout", "No answer"],
    ["user_away", "You weren't at the computer"],
    ["trusted", "Started without asking"],
  ] as const;

  for (const [state, title] of cases) {
    it(`${state}：状态文案 + 没有批准按钮`, () => {
      renderCard({
        kind: "confirmation",
        toolCallId: "c1",
        live: false,
        card: {
          kind: "desktop.confirmation",
          state,
          by: state === "allowed" ? "phone" : null,
          action: "desktop__browser_read",
          executionTarget: target,
        },
      });
      const card = screen.getByTestId("bot-desktop-confirmation");
      expect(card.getAttribute("data-state")).toBe(state);
      expect(card.textContent).toContain(title);
      expect(screen.queryAllByRole("button")).toHaveLength(0);
      expect(screen.getByTestId("bot-card-execution-target").textContent).toBe("On MacBook Pro");
    });
  }

  it("已允许时写清由哪一端批的", () => {
    renderCard({
      kind: "confirmation",
      toolCallId: "c1",
      live: false,
      card: {
        kind: "desktop.confirmation",
        state: "allowed",
        by: "phone",
        action: "desktop__browser_read",
        executionTarget: target,
      },
    });
    expect(screen.getByTestId("bot-desktop-confirmation").textContent).toContain(
      "You allowed it on your phone.",
    );
  });

  it("手机批准带手机名：已允许（由 <手机名>）（SIGLA-2253）", () => {
    renderCard({
      kind: "confirmation",
      toolCallId: "c1",
      live: false,
      card: {
        kind: "desktop.confirmation",
        state: "allowed",
        by: "phone",
        byName: "Pixel 9",
        action: "desktop__browser_read",
        executionTarget: target,
      },
    });
    expect(screen.getByTestId("bot-desktop-confirmation").textContent).toContain(
      "You allowed it on Pixel 9.",
    );
  });
});

describe("错误卡", () => {
  it("离线：带电脑名与最后在线，只有「打开执行端设置」一个导航动作", () => {
    renderCard({
      kind: "error",
      toolCallId: "c1",
      code: "desktop_offline",
      name: "MacBook Pro",
      lastSeenAt: "2026-11-09T00:00:00.000Z",
    });
    const card = screen.getByTestId("bot-desktop-error");
    expect(card.getAttribute("data-code")).toBe("desktop_offline");
    expect(card.textContent).toContain("MacBook Pro is offline");
    expect(card.textContent).toContain("Last seen");
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe("/en-US/bot/settings");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("资金类站点：说明只读、不会换个方式做", () => {
    renderCard({
      kind: "error",
      toolCallId: "c1",
      code: "blocked_finance_site",
      name: null,
      lastSeenAt: null,
    });
    const card = screen.getByTestId("bot-desktop-error");
    expect(card.textContent).toContain("Exchange and wallet pages are read-only");
    expect(card.textContent).toContain("never act on them");
    // 硬拦没有能改的设置 → 不给导航（SIGLA-2264）。
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});

describe("后台命令卡（SIGLA-2256，ADR-0277 §8）", () => {
  const card = {
    kind: "background",
    toolCallId: "bg1",
    card: {
      kind: "desktop.background",
      commandId: "cmd-1",
      command: "claude -p 'fix the failing tests'",
      cwd: "/Users/a/code",
      startedAt: "2026-11-11T08:00:00.000Z",
      side: "trusted",
      executionTarget: target,
    },
  } as const;
  const view = (over: Partial<DesktopBackgroundCommandView>): DesktopBackgroundCommandView => ({
    commandId: "cmd-1",
    botId: "b1",
    summary: "claude -p 'fix the failing tests'",
    startedAt: "2026-11-11T08:00:00.000Z",
    state: "running",
    exitCode: null,
    killedReason: null,
    endedAt: null,
    ...over,
  });
  const renderBackground = async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(executionTargetRuntimeSlot, fake.runtime),
          ]}
        >
          <BotDesktopThreadCard card={card} session={createTestBotOwnerSession()} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    );
    // 让 DO 镜像读落定
    for (let tick = 0; tick < 3; tick += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  it("运行中：命令 + 「Running since」，卡上只给「停止」；点了按 nodeId + commandId 发停止", async () => {
    live.commands = [view({})];
    await renderBackground();
    expect(screen.getByTestId("bot-card-execution-target").textContent).toBe("On MacBook Pro");
    const body = screen.getByTestId("bot-desktop-background");
    expect(body.dataset["phase"]).toBe("running");
    expect(body.textContent).toContain("claude -p 'fix the failing tests'");
    expect(body.textContent).toContain("Running since");
    fireEvent.click(screen.getByTestId("bot-desktop-background-stop"));
    await waitFor(() =>
      expect(fake.calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual([
        "/desktop-nodes/n1/commands/cmd-1/stop",
      ]),
    );
  });

  it("已结束：时长 + 退出码，没有停止按钮", async () => {
    live.commands = [view({ state: "exited", exitCode: 0, endedAt: "2026-11-11T08:42:00.000Z" })];
    await renderBackground();
    const body = screen.getByTestId("bot-desktop-background");
    expect(body.dataset["phase"]).toBe("exited");
    expect(body.textContent).toContain("Finished after 42 min · exit code 0");
    expect(screen.queryByTestId("bot-desktop-background-stop")).toBeNull();
  });

  it("已停止：时长 + 原因（6 小时上限），没有停止按钮", async () => {
    live.commands = [
      view({ state: "killed", killedReason: "max_duration", endedAt: "2026-11-11T14:00:00.000Z" }),
    ];
    await renderBackground();
    const body = screen.getByTestId("bot-desktop-background");
    expect(body.dataset["phase"]).toBe("stopped");
    expect(body.textContent).toContain("Stopped after 6 h 0 min · hit the 6-hour limit");
    expect(screen.queryByTestId("bot-desktop-background-stop")).toBeNull();
  });

  it("镜像里已没有（过了 24 h / 电脑已移除）：只显示开始时刻，不给停止", async () => {
    live.commands = [];
    await renderBackground();
    expect(screen.getByTestId("bot-desktop-background").dataset["phase"]).toBe("unknown");
    expect(screen.queryByTestId("bot-desktop-background-stop")).toBeNull();
  });
});
