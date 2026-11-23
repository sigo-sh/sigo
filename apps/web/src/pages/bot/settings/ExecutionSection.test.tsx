// @vitest-environment jsdom
// 设置页「执行端」区（SIGLA-2245，规格 §10.1）：摘要行状态、远程只能关不能开、移除二次确认、空态。
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import {
  executionTargetRuntimeSlot,
  type ComputerSettingsView,
  type DesktopNodeView,
} from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { act, fireEvent, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";
import { configureShellAdapter } from "@/platform/shell-adapter/shellAdapter";
import { webShellAdapter } from "@/platform/shell-adapter/webShellAdapter";

import { ExecutionSection } from "./ExecutionSection";

const state = vi.hoisted(() => ({
  nodes: [] as DesktopNodeView[],
  computer: undefined as ComputerSettingsView | undefined,
  confirm: vi.fn(),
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
vi.mock("@sigla/uikit/ui/alert-dialog", () => ({ confirm: state.confirm }));
// 同真实现：run 抛错被吞成 undefined（真实现弹错误 toast），不留未处理拒绝。
vi.mock("@sigla/uikit/ui/submit-toast", () => ({
  submitToast: ({ run }: { run: () => Promise<unknown> }) => run().catch(() => undefined),
}));

const SESSION = createTestBotOwnerSession();

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：列表 = `GET /desktop-nodes`，云电脑 = `GET /computer`，各动作是同路径下的写请求（入参在 `fake.calls` 断言）。
const fake = createTestBotRuntime({
  routes: {
    "GET /desktop-nodes": () => ({ nodes: state.nodes }),
    "GET /computer": () => state.computer,
    "POST /desktop-nodes/:nodeId/disable": () => undefined,
    "POST /desktop-nodes/:nodeId/trust": () => undefined,
    "POST /desktop-nodes/:nodeId/commands/:commandId/stop": () => ({}),
    "DELETE /desktop-nodes/:nodeId": () => undefined,
    "DELETE /desktop-nodes/:nodeId/approvers/:approverId": () => undefined,
    "PATCH /desktop-nodes/:nodeId": (request) => ({
      name: (request.body as { name: string }).name,
    }),
  },
});
/** 已发出的写请求（`"POST /desktop-nodes/n1/disable"`）。 */
const writes = () =>
  fake.calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.path}`);
let restoreFetch: () => void = () => undefined;

function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
          bindRuntime(executionTargetRuntimeSlot, fake.runtime),
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 让节点 / 云电脑两个读落定（响应解码 + React Query 的 setTimeout(0) 通知各让一拍）。 */
async function settle() {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function node(over: Partial<DesktopNodeView> = {}): DesktopNodeView {
  return {
    nodeId: "n1",
    name: "MacBook Pro",
    online: true,
    lastSeenAt: "2026-11-10T10:00:00.000Z",
    enabled: true,
    disabledRemotely: false,
    trusted: false,
    approvers: [],
    commands: [],
    activity: [],
    ...over,
  };
}

async function renderSection() {
  const view = render(<ExecutionSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />, {
    wrapper: Providers,
  });
  await settle();
  return view;
}

beforeEach(() => {
  // web 壳：没有「这台电脑」一项。
  configureShellAdapter(webShellAdapter);
  state.nodes = [];
  state.computer = { status: "idle", lastResetAt: null, lastResetBy: null, bannedAt: null };
  state.confirm.mockReset();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("电脑详情的后台命令（SIGLA-2256，ADR-0277 §8）", () => {
  const command = {
    commandId: "c1",
    botId: "b1",
    summary: "codex exec 'refactor the parser'",
    startedAt: "2026-11-11T08:00:00.000Z",
    state: "running",
    exitCode: null,
    killedReason: null,
    endedAt: null,
  } as const;

  it("列出在跑与 24 h 内结束的；在跑的能停（收紧，不二次确认），结束的没有停止按钮", async () => {
    state.nodes = [
      node({
        commands: [
          command,
          {
            ...command,
            commandId: "c2",
            state: "exited",
            exitCode: 1,
            endedAt: "2026-11-11T08:05:00.000Z",
          },
        ],
      }),
    ];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    const rows = screen.getAllByTestId("bot-settings-background-command");
    expect(rows.map((row) => row.dataset["phase"])).toEqual(["running", "exited"]);
    expect(rows[1]!.textContent).toContain("Finished after 5 min · exit code 1");
    const stops = screen.getAllByTestId("bot-settings-background-stop");
    expect(stops).toHaveLength(1);
    fireEvent.click(stops[0]!);
    await waitFor(() => expect(writes()).toEqual(["POST /desktop-nodes/n1/commands/c1/stop"]));
    expect(state.confirm).not.toHaveBeenCalled();
  });

  it("空态：一行说明，没有停止按钮", async () => {
    state.nodes = [node()];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    expect(screen.getByTestId("bot-settings-background-commands").textContent).toContain(
      "None in the last 24 hours",
    );
    expect(screen.queryByTestId("bot-settings-background-stop")).toBeNull();
  });
});

describe("ExecutionSection", () => {
  it("空态：云电脑行 + 一行安装引导", async () => {
    await renderSection();
    expect(screen.getByTestId("bot-settings-execution-computer").textContent).toContain(
      "Cloud computer",
    );
    expect(screen.getByTestId("bot-settings-execution-computer").textContent).toContain("Idle");
    expect(screen.getByTestId("bot-settings-execution-empty").textContent).toContain(
      "Install Sigla for Mac",
    );
    expect(screen.queryAllByTestId("bot-settings-execution-node")).toHaveLength(0);
  });

  it("摘要行：名字、在线 / 最后在线、已信任 / 需确认 / 已关", async () => {
    state.nodes = [
      node({ nodeId: "a", name: "Studio", online: true, trusted: true }),
      node({ nodeId: "b", name: "Air", online: false, trusted: false }),
      node({ nodeId: "c", name: "Old", online: false, lastSeenAt: null, enabled: false }),
    ];
    await renderSection();
    const rows = screen.getAllByTestId("bot-settings-execution-node");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Studio"),
      expect.stringContaining("Air"),
      expect.stringContaining("Old"),
    ]);
    const presence = screen.getAllByTestId("bot-settings-execution-node-presence");
    expect(presence[0]!.textContent).toBe("Online");
    expect(presence[1]!.textContent).toContain("Last online");
    expect(presence[2]!.textContent).toBe("Offline");
    const trust = screen.getAllByTestId("bot-settings-execution-node-trust");
    expect(trust.map((badge) => badge.textContent)).toEqual(["Trusted", "Asks first", "Off"]);
    expect(screen.queryByTestId("bot-settings-execution-empty")).toBeNull();
  });

  it("远程只能关：开着时关要二次确认，确认后才发；取消不发", async () => {
    state.nodes = [node()];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    const toggle = screen.getByTestId("bot-settings-node-enabled");
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    state.confirm.mockResolvedValueOnce(false);
    fireEvent.click(toggle);
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1));
    expect(writes()).toEqual([]);

    state.confirm.mockResolvedValueOnce(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(writes()).toEqual(["POST /desktop-nodes/n1/disable"]));
  });

  it("远程不能开：已关的电脑开关不可点，点了也不发任何请求", async () => {
    state.nodes = [node({ enabled: false, disabledRemotely: true, online: false })];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    const toggle = screen.getByTestId("bot-settings-node-enabled");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.hasAttribute("disabled")).toBe(true);
    fireEvent.click(toggle);
    expect(state.confirm).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("信任远程只能关：已信任时关要二次确认，未信任时开关不可点", async () => {
    state.nodes = [node({ trusted: true })];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    const toggle = screen.getByTestId("bot-settings-node-trust");
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    state.confirm.mockResolvedValueOnce(false);
    fireEvent.click(toggle);
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1));
    expect(writes()).toEqual([]);

    state.confirm.mockResolvedValueOnce(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(writes()).toEqual(["POST /desktop-nodes/n1/trust"]));
    expect(state.confirm.mock.calls[1]![0]).toMatchObject({
      title: "Turn off trust on “MacBook Pro”?",
    });
  });

  it("信任远程不能开：未信任时开关不可点，点了也不发任何请求", async () => {
    state.nodes = [node({ trusted: false })];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    const toggle = screen.getByTestId("bot-settings-node-trust");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.hasAttribute("disabled")).toBe(true);
    fireEvent.click(toggle);
    expect(state.confirm).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("改名（SIGLA-2258）：详情页填新名字后提交，经 DO 改（所有者内唯一由服务端算）", async () => {
    state.nodes = [node()];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    expect(screen.getByTestId("bot-settings-node-detail").textContent).toContain("MacBook Pro");

    fireEvent.click(screen.getByTestId("bot-settings-node-rename"));
    const input = screen.getByTestId("bot-settings-node-rename-name");
    fireEvent.change(input, { target: { value: "  Studio  " } });
    fireEvent.click(screen.getByTestId("bot-settings-node-rename-submit"));
    await waitFor(() => expect(writes()).toEqual(["PATCH /desktop-nodes/n1"]));
    expect(fake.calls.find((call) => call.method === "PATCH")?.body).toEqual({ name: "Studio" });
    await waitFor(() => expect(screen.queryByTestId("bot-settings-node-rename-dialog")).toBeNull());
  });

  it("移除要二次确认：取消不发，确认后发", async () => {
    state.nodes = [node()];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    state.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByTestId("bot-settings-node-remove"));
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1));
    expect(writes()).toEqual([]);
    expect(state.confirm.mock.calls[0]![0]).toMatchObject({ title: "Remove “MacBook Pro”?" });

    state.confirm.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByTestId("bot-settings-node-remove"));
    await waitFor(() => expect(writes()).toEqual(["DELETE /desktop-nodes/n1"]));
  });

  it("审批手机：详情页列出每部手机；删要二次确认，取消不发，确认后经 DO 下发（SIGLA-2252）", async () => {
    state.nodes = [
      node({
        approvers: [
          { approverId: "p1", deviceName: "iPhone 16" },
          { approverId: "p2", deviceName: "Pixel 9" },
        ],
      }),
    ];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    const rows = screen.getAllByTestId("bot-settings-approver");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("iPhone 16"),
      expect.stringContaining("Pixel 9"),
    ]);
    // 远程只能删：详情页没有「添加」入口（添加只能在这台电脑上扫码）。
    expect(screen.queryByTestId("bot-settings-add-approval-phone")).toBeNull();

    state.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getAllByTestId("bot-settings-approver-remove")[1]!);
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1));
    expect(writes()).toEqual([]);
    expect(state.confirm.mock.calls[0]![0]).toMatchObject({
      title: "Remove “Pixel 9” as an approval phone?",
    });

    state.confirm.mockResolvedValueOnce(true);
    fireEvent.click(screen.getAllByTestId("bot-settings-approver-remove")[1]!);
    await waitFor(() => expect(writes()).toEqual(["DELETE /desktop-nodes/n1/approvers/p2"]));
  });

  it("审批手机为空：说明怎么加", async () => {
    state.nodes = [node()];
    await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    expect(screen.getByTestId("bot-settings-approvers").textContent).toMatch(/None yet/);
    expect(screen.queryByTestId("bot-settings-approver")).toBeNull();
  });

  it("详情页看的电脑被别处移除：退回列表", async () => {
    state.nodes = [node()];
    const view = await renderSection();
    fireEvent.click(screen.getByTestId("bot-settings-execution-node"));
    expect(screen.getByTestId("bot-settings-node-detail")).toBeTruthy();
    state.nodes = [];
    view.unmount();
    await renderSection();
    expect(screen.queryByTestId("bot-settings-node-detail")).toBeNull();
    expect(screen.getByTestId("bot-settings-execution-empty")).toBeTruthy();
  });
});
