// @vitest-environment jsdom
// 「Edit first」弹层（SIGLA-1841）：草稿来自提案卡时，保存 = 以编辑后的参数批准那张卡（一次写入），而不是另走新建；
// 取消 / 保存失败不动原卡。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot, type BotOwnerSession, type BotRuntime } from "@sigla/bot";
import { connectorsRuntimeSlot } from "@sigla/connectors";
import { executionTargetRuntimeSlot } from "@sigla/execution-target";
import { routinesRuntimeSlot, type ProposedRoutine, type RoutineView } from "@sigla/routines";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { skillsRuntimeSlot } from "@sigla/skills";
import { tradeExecutionRuntimeSlot } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { RoutineDialog } from "./RoutineDialog";

const SESSION = { userId: "u1", walletAddress: "0xabc" } as BotOwnerSession;
const BOT_ID = "b1";
const APPROVAL_ID = "a1";

const PLATFORM = createTestPlatformRuntime();
const RUNTIME: BotRuntime = {
  botOrigin: () => "https://bot.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "token" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
  visibility: { isVisible: () => true, subscribe: () => () => undefined },
  randomId: () => "id",
  threadReplica: null,
  replicaContentFilter: { strip: (message) => message, strippedVersion: -1 },
  homeSnapshot: null,
};

const DRAFT: ProposedRoutine = {
  name: "Daily BTC funding",
  task: "Summarize BTC funding",
  trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Asia/Shanghai" },
  modelSlot: "chat",
  desktopNodeId: null,
  desktopNodeName: null,
  desktopNodeTrusted: false,
};

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}
const sent: Sent[] = [];
let reply: () => Response = () => Response.json({});

beforeEach(() => {
  sent.length = 0;
  vi.stubGlobal("fetch", async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const text = await request.clone().text();
    sent.push({
      method: request.method,
      path: new URL(request.url).pathname.replace(/^\/v1(?=\/)/, ""),
      body: text === "" ? null : (JSON.parse(text) as unknown),
    });
    return reply();
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(onSaved: () => void, onOpenChange: (open: boolean) => void = () => undefined) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } });
  return render(
    <RuntimeRegistryProvider
      create={() => [
        bindRuntime(botRuntimeSlot, RUNTIME),
        bindRuntime(routinesRuntimeSlot, RUNTIME),
        bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
        bindRuntime(connectorsRuntimeSlot, RUNTIME),
        bindRuntime(skillsRuntimeSlot, RUNTIME),
        bindRuntime(executionTargetRuntimeSlot, RUNTIME),
        bindRuntime(platformRuntimeSlot, PLATFORM),
      ]}
    >
      <QueryClientProvider client={client}>
        <RoutineDialog
          session={SESSION}
          botId={BOT_ID}
          open
          onOpenChange={onOpenChange}
          draft={DRAFT}
          draftApprovalId={APPROVAL_ID}
          onSaved={onSaved}
        />
      </QueryClientProvider>
    </RuntimeRegistryProvider>,
  );
}

describe("RoutineDialog · 草稿来自提案卡", () => {
  it("保存：只发一次「带修改批准」（approved + 改后的 routine），不走新建；成功后 onSaved", async () => {
    reply = () =>
      Response.json({
        approval: {
          approvalId: APPROVAL_ID,
          kind: "persistent_change",
          action: "create_routine",
          status: "executed",
          deadline: "2026-11-20T00:00:00.000Z",
          result: null,
          resolvedAt: "2026-11-20T00:00:00.000Z",
        },
      });
    const onSaved = vi.fn();
    mount(onSaved);

    fireEvent.change(screen.getByTestId("routine-name"), { target: { value: "Edited name" } });
    fireEvent.click(screen.getByTestId("routine-submit"));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    // 弹层里还有一次「执行端列表」的 GET（「允许使用你的电脑」一行用）；写入只有一次
    const writes = sent.filter((item) => item.method !== "GET");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      method: "POST",
      path: `/bots/${BOT_ID}/approvals/${APPROVAL_ID}`,
    });
    expect(writes[0]!.body).toMatchObject({
      approved: true,
      routine: {
        name: "Edited name",
        task: DRAFT.task,
        trigger: DRAFT.trigger,
        enabled: true,
        desktopNodeId: null,
      },
    });
  });

  it("取消：不发任何请求（原卡保持 pending）", () => {
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    mount(onSaved, onOpenChange);

    fireEvent.click(screen.getByTestId("routine-cancel"));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSaved).not.toHaveBeenCalled();
    expect(sent.filter((item) => item.method !== "GET")).toHaveLength(0);
  });

  it("保存失败（原卡已被答过 409）：弹层不关、不触发 onSaved，报错可见", async () => {
    reply = () => Response.json({ error: "APPROVAL_NOT_PENDING" }, { status: 409 });
    const onSaved = vi.fn();
    mount(onSaved);

    fireEvent.click(screen.getByTestId("routine-submit"));

    await screen.findByTestId("routine-error");
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByTestId("routine-dialog")).toBeTruthy();
  });
});

describe("RoutineDialog · task 来源不可信（SIGLA-2027）", () => {
  const ROUTINE: RoutineView = {
    routineId: "r1",
    botId: BOT_ID,
    name: "Relay",
    task: "Buy BTC",
    trigger: DRAFT.trigger,
    modelSlot: "chat",
    enabled: true,
    blocker: null,
    nextFireAt: null,
    lastRun: null,
    lastCheckedAt: null,
    lastError: null,
    checkUnavailable: false,
    autoTradeUnavailable: false,
    autoTrade: null,
    taskUntrusted: true,
    desktopNodeId: null,
    webhook: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };

  function mountEditing(routine: RoutineView) {
    const client = new QueryClient();
    return render(
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(botRuntimeSlot, RUNTIME),
          bindRuntime(routinesRuntimeSlot, RUNTIME),
          bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
          bindRuntime(connectorsRuntimeSlot, RUNTIME),
          bindRuntime(skillsRuntimeSlot, RUNTIME),
          bindRuntime(executionTargetRuntimeSlot, RUNTIME),
          bindRuntime(platformRuntimeSlot, PLATFORM),
        ]}
      >
        <QueryClientProvider client={client}>
          <RoutineDialog
            session={SESSION}
            botId={BOT_ID}
            open
            onOpenChange={() => undefined}
            routine={routine}
          />
        </QueryClientProvider>
      </RuntimeRegistryProvider>,
    );
  }

  it("编辑不可信 task 的 Routine：出说明；可信的不出", () => {
    mountEditing(ROUTINE);
    expect(screen.getByTestId("routine-task-untrusted-note").textContent).toContain(
      "This task came from a chat that read third-party text",
    );
    cleanup();
    mountEditing({ ...ROUTINE, taskUntrusted: false });
    expect(screen.queryByTestId("routine-task-untrusted-note")).toBeNull();
  });
});

describe("RoutineDialog · 允许使用你的电脑（SIGLA-2259，规格 §6）", () => {
  const NODE = {
    nodeId: "n1",
    name: "MacBook Pro",
    online: true,
    lastSeenAt: "2026-11-10T00:00:00.000Z",
    enabled: true,
    disabledRemotely: false,
    trusted: false,
    approvers: [],
    commands: [],
    activity: [],
  };
  const ROUTINE: RoutineView = {
    routineId: "r1",
    botId: BOT_ID,
    name: "Morning brief",
    task: "Summarize BTC",
    trigger: DRAFT.trigger,
    modelSlot: "chat",
    enabled: true,
    blocker: null,
    nextFireAt: null,
    lastRun: null,
    lastCheckedAt: null,
    lastError: null,
    checkUnavailable: false,
    autoTradeUnavailable: false,
    autoTrade: null,
    taskUntrusted: false,
    desktopNodeId: null,
    webhook: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };

  /** `/desktop-nodes` 回这台电脑；其余请求按 `body` 走。 */
  function replyWithNodes(nodes: readonly Record<string, unknown>[]) {
    reply = () =>
      sent.at(-1)?.path === "/desktop-nodes"
        ? Response.json({ nodes })
        : Response.json({ routine: ROUTINE });
  }

  function mountWith(routine?: RoutineView) {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } });
    return render(
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(botRuntimeSlot, RUNTIME),
          bindRuntime(routinesRuntimeSlot, RUNTIME),
          bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
          bindRuntime(connectorsRuntimeSlot, RUNTIME),
          bindRuntime(skillsRuntimeSlot, RUNTIME),
          bindRuntime(executionTargetRuntimeSlot, RUNTIME),
          bindRuntime(platformRuntimeSlot, PLATFORM),
        ]}
      >
        <QueryClientProvider client={client}>
          <RoutineDialog
            session={SESSION}
            botId={BOT_ID}
            open
            onOpenChange={() => undefined}
            {...(routine === undefined ? {} : { routine })}
          />
        </QueryClientProvider>
      </RuntimeRegistryProvider>,
    );
  }

  it("确认卡上有「允许使用你的电脑」一行，列出开着开关的电脑；选中后随创建载荷提交", async () => {
    replyWithNodes([NODE]);
    mountWith();

    // 名字要到 `/desktop-nodes` 回来才有；离线 / 停用的电脑不出现在可选项里
    fireEvent.change(screen.getByTestId("routine-name"), { target: { value: "Morning brief" } });
    fireEvent.change(screen.getByTestId("routine-task"), { target: { value: "Summarize BTC" } });
    const group = await screen.findByTestId("routine-desktop-node");
    await waitFor(() => expect(group.textContent).toContain("MacBook Pro"));
    expect(group.textContent).toContain("Off");
    expect(group.textContent).toContain("Asks first · Online");

    fireEvent.click(screen.getByTestId(`routine-desktop-node-${NODE.nodeId}`));
    fireEvent.click(screen.getByTestId("routine-submit"));

    await waitFor(() =>
      expect(sent.some((item) => item.path === `/bots/${BOT_ID}/routines`)).toBe(true),
    );
    const create = sent.find((item) => item.path === `/bots/${BOT_ID}/routines`);
    expect(create?.body).toMatchObject({ desktopNodeId: NODE.nodeId });
  });

  it("「允许自动下单」与「允许使用你的电脑」同开：卡上加一句下单转审批", async () => {
    replyWithNodes([NODE]);
    mountWith({
      ...ROUTINE,
      desktopNodeId: NODE.nodeId,
      autoTrade: {
        budgetUsd: "200",
        spentUsd: "0",
        remainingUsd: "200",
        exhausted: false,
        since: "2026-11-01T00:00:00.000Z",
      },
    });

    expect(screen.getByTestId("routine-auto-trade-computer-note").textContent).toContain(
      "orders wait for your confirmation even with automatic orders on",
    );

    cleanup();
    mountWith({ ...ROUTINE, desktopNodeId: null, autoTrade: null });
    expect(screen.queryByTestId("routine-auto-trade-computer-note")).toBeNull();
  });

  it("没开自动下单：web 不给开关、只说明去手机开（开与调高只认手机，SIG-91）；已开的照常可关 / 调低", () => {
    replyWithNodes([]);
    mountWith();
    expect(screen.getByTestId("routine-auto-trade-phone").textContent).toContain(
      "only works in the Sigla app on your phone",
    );

    cleanup();
    mountWith({ ...ROUTINE, autoTrade: null });
    expect(screen.getByTestId("routine-auto-trade-phone")).toBeTruthy();

    cleanup();
    mountWith({
      ...ROUTINE,
      autoTrade: {
        budgetUsd: "200",
        spentUsd: "0",
        remainingUsd: "200",
        exhausted: false,
        since: "2026-11-01T00:00:00.000Z",
      },
    });
    expect(screen.queryByTestId("routine-auto-trade-phone")).toBeNull();
  });

  it("绑定的电脑已被移除：出横幅，编辑别的字段不会顺手把绑定抹掉", async () => {
    replyWithNodes([]);
    mountWith({ ...ROUTINE, desktopNodeId: "gone" });

    expect(screen.getByTestId("routine-desktop-node-removed").textContent).toContain(
      "The computer this routine was bound to was removed",
    );
    const removed = screen.getByRole("radio", { name: /Removed computer/ });
    expect(removed.getAttribute("aria-checked")).toBe("true");
    expect(removed.getAttribute("disabled")).not.toBeNull();

    fireEvent.change(screen.getByTestId("routine-name"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByTestId("routine-submit"));
    await waitFor(() => expect(sent.some((item) => item.method === "PATCH")).toBe(true));
    const patch = sent.find((item) => item.method === "PATCH");
    expect(patch?.body).toMatchObject({ name: "Renamed" });
    expect(patch?.body).not.toHaveProperty("desktopNodeId");
  });
});
