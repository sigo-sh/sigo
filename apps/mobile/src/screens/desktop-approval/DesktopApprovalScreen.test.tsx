// 手机批准卡（SIGLA-2253 AC4，规格 §4.3 / §4.4）：同一份结构化动作 + 恒在的污染提示；拒绝 / 允许一次；
// 签名器跑接缝 F 向量（交给原生的字节 = 向量规范字节，DER → 线格式 = 向量签名）。
import { act, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import {
  executionTargetRuntimeSlot,
  type DesktopApprovalRequestView,
} from "@sigla/execution-target";
import { DESKTOP_APPROVAL_VECTOR as V } from "@sigla/execution-target/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { DesktopApprovalScreen } from "./DesktopApprovalScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const VIEW: DesktopApprovalRequestView = {
  requestId: V.approval.requestId,
  nodeId: V.approval.nodeId,
  nodeName: "MacBook Pro",
  actionHash: V.approval.actionHash,
  content: {
    botName: "Scout",
    userIntent: "Post my funding summary",
    category: "browser",
    fields: [
      { kind: "url", value: "https://example.com/post/1" },
      { kind: "element", value: "button “Send”" },
      { kind: "text", value: "hello" },
    ],
    // 本次对话没读过外部内容：污染提示照样在（恒在）
    tainted: false,
    background: false,
  },
  expiresAt: "2026-11-11T00:05:00.000Z",
  status: "pending",
  by: null,
  byName: null,
  approverId: V.approverId,
};

const state = vi.hoisted(() => ({
  session: null as unknown,
  view: undefined as DesktopApprovalRequestView | undefined,
  /** 提交端点的应答：undefined = 202 已转达。 */
  submitResponse: undefined as unknown,
  signed: [] as { tag: string; message: string }[],
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ r: "act_01JDESKTOPAPPROVALVECTOR" }),
}));
vi.mock("../bot/useBotOwnerSession", () => ({ useBotOwnerSession: () => state.session }));
vi.mock("../../platform/desktop-approval/approvalKeyNative", () => ({
  approvalKeyNative: {
    sign: (tag: string, message: string) => {
      state.signed.push({ tag, message });
      // 原生层回 DER（标准 base64）
      return Promise.resolve(Buffer.from(V.signatureDer, "base64url").toString("base64"));
    },
  },
}));
vi.mock("../../ui", () => ({
  Screen: ({ children }: { children: ReactNode }) => <stub-screen>{children}</stub-screen>,
  Header: ({ title }: { title: string }) => <stub-text>{title}</stub-text>,
  LoadingPanel: () => <stub-text>loading</stub-text>,
  StatePanel: ({ testID, message }: { testID: string; message: string }) => (
    <stub-panel testID={testID}>
      <stub-text>{message}</stub-text>
    </stub-panel>
  ),
  Card: ({ children, testID }: { children: ReactNode; testID?: string }) => (
    <stub-card testID={testID}>{children}</stub-card>
  ),
  Tag: ({ children }: { children: ReactNode }) => <stub-text>{children}</stub-text>,
  Icon: () => <stub-icon />,
  Callout: ({ children, testID }: { children: ReactNode; testID?: string }) => (
    <stub-callout testID={testID}>
      <stub-text>{children}</stub-text>
    </stub-callout>
  ),
  IconHero: ({
    title,
    children,
    testID,
  }: {
    title: string;
    children: ReactNode;
    testID?: string;
  }) => (
    <stub-hero testID={testID}>
      <stub-text>{title}</stub-text>
      <stub-text>{children}</stub-text>
    </stub-hero>
  ),
  BottomActionBar: ({ children, testID }: { children: ReactNode; testID?: string }) => (
    <stub-bar testID={testID}>{children}</stub-bar>
  ),
  Button: ({ children, ...props }: { children: ReactNode }) => (
    <stub-button {...props}>{children}</stub-button>
  ),
}));

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- 给测试替身元素声明 JSX 内建类型
  namespace React.JSX {
    interface IntrinsicElements {
      "stub-screen": Record<string, unknown>;
      "stub-text": Record<string, unknown>;
      "stub-panel": Record<string, unknown>;
      "stub-card": Record<string, unknown>;
      "stub-callout": Record<string, unknown>;
      "stub-hero": Record<string, unknown>;
      "stub-icon": Record<string, unknown>;
      "stub-bar": Record<string, unknown>;
      "stub-button": Record<string, unknown>;
    }
  }
}

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：批准卡 = `GET /desktop-approvals/:requestId`（线上 JSON 即 VIEW），提交 = `POST` 同路径。
const fake = createTestBotRuntime({
  routes: {
    "GET /desktop-approvals/:requestId": () => state.view,
    "POST /desktop-approvals/:requestId": () => state.submitResponse,
  },
});
const submitted = () =>
  fake.calls.filter((call) => call.method === "POST").map((call) => call.body);
let restoreFetch: () => void = () => undefined;

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

async function render(): Promise<Root> {
  const renderer = createRoot({ textComponentTypes: ["Text", "stub-text", "stub-button"] });
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } });
  await act(async () =>
    renderer.render(
      <I18nProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(botRuntimeSlot, fake.runtime),
              bindRuntime(executionTargetRuntimeSlot, fake.runtime),
            ]}
          >
            <DesktopApprovalScreen />
          </RuntimeRegistryProvider>
        </QueryClientProvider>
      </I18nProvider>,
    ),
  );
  // 让批准卡查询落定
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return renderer;
}

function byTestId(renderer: Root, testID: string) {
  return renderer.container.queryAll((element) => element.props["testID"] === testID);
}

function text(renderer: Root): string {
  return renderer.container
    .queryAll(
      (element) =>
        element.type === "Text" || element.type === "stub-text" || element.type === "stub-button",
    )
    .map((element) => element.children.filter((child) => typeof child === "string").join(""))
    .join("|");
}

async function press(renderer: Root, testID: string): Promise<void> {
  await act(async () => {
    byTestId(renderer, testID)[0]?.props["onPress"]();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  state.session = createTestBotOwnerSession({ userId: "u1" });
  state.view = VIEW;
  state.submitResponse = undefined;
  state.signed = [];
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(V.approval.ts);
});
afterEach(() => {
  restoreFetch();
  vi.useRealTimers();
});

describe("DesktopApprovalScreen（手机批准卡）", () => {
  it("同一份结构化动作：bot 名 + 电脑名、类别、精确参数；污染提示恒在", async () => {
    const renderer = await render();
    const all = text(renderer);
    expect(all).toContain("Scout wants to do something on MacBook Pro");
    expect(all).toContain("Browser");
    expect(all).toContain("https://example.com/post/1");
    expect(all).toContain("button “Send”");
    expect(all).toContain("hello");
    // 用户原话摘要（SIGLA-2266）：同电脑确认窗「Your request」
    expect(byTestId(renderer, "desktop-approval-intent")).toHaveLength(1);
    expect(all).toContain("Post my funding summary");
    expect(byTestId(renderer, "desktop-approval-taint")).toHaveLength(1);
    expect(all).toContain("This request may have been prompted by a web page or file.");
    // 手机上只有拒绝 / 允许一次，不能打开信任
    expect(byTestId(renderer, "desktop-approval-allow")).toHaveLength(1);
    expect(byTestId(renderer, "desktop-approval-deny")).toHaveLength(1);
    expect(all).not.toMatch(/trust/i);
  });

  it("允许一次：签名器跑接缝 F 向量（规范字节 = 向量，DER → 线格式 = 向量签名），经 DO 交给电脑", async () => {
    const renderer = await render();
    await press(renderer, "desktop-approval-allow");
    expect(state.signed).toEqual([
      {
        tag: "https://api.test|u1",
        message: Buffer.from(V.approvalMessageHex, "hex").toString("base64"),
      },
    ]);
    expect(submitted()).toEqual([
      {
        approverId: V.approverId,
        decision: "allow_once",
        ts: V.approval.ts,
        signature: V.signature,
      },
    ]);
  });

  it("拒绝也签名提交（decision = deny）", async () => {
    const renderer = await render();
    await press(renderer, "desktop-approval-deny");
    expect(submitted()).toEqual([expect.objectContaining({ decision: "deny" })]);
  });

  it("不是这台电脑的审批手机：只读，没有按钮", async () => {
    state.view = { ...VIEW, approverId: null };
    const renderer = await render();
    expect(byTestId(renderer, "desktop-approval-actions")).toHaveLength(0);
    expect(byTestId(renderer, "desktop-approval-not-approver")).toHaveLength(1);
  });

  it.each([
    [
      { status: "allowed", by: "phone", byName: "Pixel 9" },
      "desktop-approval-allowed",
      "Allowed on Pixel 9.",
    ],
    [
      { status: "allowed", by: "desktop", byName: null },
      "desktop-approval-allowed",
      "Allowed on the computer.",
    ],
    [
      { status: "denied", by: "desktop", byName: null },
      "desktop-approval-denied",
      "Declined on the computer.",
    ],
    [
      { status: "closed", by: null, byName: null },
      "desktop-approval-closed",
      "nothing will happen",
    ],
  ] as const)("别的端先决定 / 不再等 → 落定、按钮消失（%o）", async (patch, testID, copy) => {
    state.view = { ...VIEW, ...patch };
    const renderer = await render();
    expect(byTestId(renderer, testID)).toHaveLength(1);
    expect(text(renderer)).toContain(copy);
    expect(byTestId(renderer, "desktop-approval-actions")).toHaveLength(0);
  });

  it("提交时已有结论（409）→ 说明已被回答", async () => {
    state.submitResponse = testBotResponse(409, { error: "ALREADY_RESOLVED" });
    const renderer = await render();
    await press(renderer, "desktop-approval-allow");
    expect(byTestId(renderer, "desktop-approval-error")).toHaveLength(1);
    expect(text(renderer)).toContain("This request was already answered.");
  });

  it("没登录：说明先登录，不拉卡", async () => {
    state.session = null;
    state.view = undefined;
    const renderer = await render();
    expect(byTestId(renderer, "desktop-approval-unavailable")).toHaveLength(1);
  });
});
