// 扫码添加审批手机（SIGLA-2252 AC4）：扫到码即在安全硬件取公钥、算 mac 经 DO 交给电脑；等电脑上点「添加」；结果页各态。
import { act, type ReactElement, type ReactNode } from "react";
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
import { executionTargetRuntimeSlot } from "@sigla/execution-target";
import { DESKTOP_APPROVAL_VECTOR as V } from "@sigla/execution-target/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { ApproverPairingRun } from "./ApproverPairingRun";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  session: null as unknown,
  /** 轮询端点的应答（线上 JSON 或 `testBotResponse`）。 */
  pollResponse: { status: "pending" } as unknown,
  /** 钉住端点的应答。 */
  pairResponse: { pairingId: "pr1", approverId: "a1" } as unknown,
  nativeFails: false,
  back: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ canGoBack: () => true, back: state.back, replace: vi.fn() }),
}));
vi.mock("../../../bot/useBotOwnerSession", () => ({ useBotOwnerSession: () => state.session }));
vi.mock("../../../../platform/users/loginInstallationInfo", () => ({
  loginInstallationInfo: () => Promise.resolve({ name: "iPhone 16" }),
}));
vi.mock("../../../../platform/desktop-approval/approvalKeyNative", () => ({
  approvalKeyNative: {
    publicKey: () =>
      state.nativeFails
        ? Promise.reject(new Error("approval_key_unavailable"))
        : Promise.resolve({
            publicKey: Buffer.from(V.approverPubKey, "base64url").toString("base64"),
            hardware: "secure_enclave",
          }),
    hmacSha256: async (key: string, message: string) => {
      const { createHmac } = await import("node:crypto");
      return createHmac("sha256", Buffer.from(key, "base64"))
        .update(Buffer.from(message, "base64"))
        .digest("base64");
    },
  },
}));
vi.mock("../../../../ui", () => ({
  Spinner: "Spinner",
  Button: ({ children, ...props }: { children: ReactNode }) => (
    <stub-button {...props}>{children}</stub-button>
  ),
  IconHero: ({ title, children }: { title: string; children: ReactNode }) => (
    <stub-hero>
      <stub-text>{title}</stub-text>
      <stub-text>{children}</stub-text>
    </stub-hero>
  ),
}));
vi.mock("./ProblemCard", () => ({
  ProblemCard: ({
    testID,
    title,
    action,
  }: {
    testID: string;
    title: string;
    action: { onPress: () => void };
  }) => (
    <stub-problem testID={testID} onPress={action.onPress}>
      <stub-text>{title}</stub-text>
    </stub-problem>
  ),
}));

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- 给测试替身元素声明 JSX 内建类型
  namespace React.JSX {
    interface IntrinsicElements {
      "stub-button": Record<string, unknown>;
      "stub-hero": Record<string, unknown>;
      "stub-text": Record<string, unknown>;
      "stub-problem": Record<string, unknown>;
    }
  }
}

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：钉住 = `POST /desktop-nodes/:nodeId/approvers`，结果页轮询 = `GET …/approver-pairings/:pairingId`。
const fake = createTestBotRuntime({
  routes: {
    "POST /desktop-nodes/:nodeId/approvers": () => state.pairResponse,
    "GET /desktop-nodes/:nodeId/approver-pairings/:pairingId": () => state.pollResponse,
  },
});
const pairCalls = () => fake.calls.filter((call) => call.method === "POST");
const polled = () => fake.calls.filter((call) => call.method === "GET");
let restoreFetch: () => void = () => undefined;

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
const CODE = {
  nodeId: V.nodeId,
  nodePubKey: V.nodePubKey,
  k: V.k,
  expiresAt: Date.now() + 120_000,
};

async function render(node: ReactElement): Promise<Root> {
  const renderer = createRoot({ textComponentTypes: ["Text", "stub-text", "stub-button"] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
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
            {node}
          </RuntimeRegistryProvider>
        </QueryClientProvider>
      </I18nProvider>,
    ),
  );
  // 钉住 / 轮询请求落定（响应解码 + React Query 通知各让几拍）
  for (let tick = 0; tick < 4; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return renderer;
}

const run = (overrides: Partial<typeof CODE> = {}, onRescan = vi.fn()) =>
  render(
    <ApproverPairingRun
      code={{ ...CODE, ...overrides }}
      backdrop={(content) => <>{content}</>}
      onRescan={onRescan}
    />,
  );

function byTestId(renderer: Root, testID: string) {
  return renderer.container.queryAll((element) => element.props["testID"] === testID);
}

function text(renderer: Root): string {
  return renderer.container
    .queryAll((element) => element.type === "Text" || element.type === "stub-text")
    .map((element) => element.children.filter((child) => typeof child === "string").join(""))
    .join("|");
}

beforeEach(() => {
  state.session = createTestBotOwnerSession({ userId: "u1" });
  state.pollResponse = { status: "pending" };
  state.pairResponse = { pairingId: "pr1", approverId: "a1" };
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
  state.nativeFails = false;
  state.back.mockReset();
});
afterEach(() => restoreFetch());

describe("ApproverPairingRun（扫码页 → 结果页）", () => {
  it("扫到码：安全硬件公钥 + mac 经 DO 交给电脑（设备名随行），然后等电脑上确认", async () => {
    state.pollResponse = { status: "pending" };
    const renderer = await run();
    expect(pairCalls()).toMatchObject([
      {
        path: `/desktop-nodes/${V.nodeId}/approvers`,
        body: { approverPubKey: V.approverPubKey, deviceName: "iPhone 16", mac: V.mac },
      },
    ]);
    expect(polled().at(-1)?.path).toBe(`/desktop-nodes/${V.nodeId}/approver-pairings/pr1`);
    expect(byTestId(renderer, "approver-pairing-waiting")).toHaveLength(1);
    expect(text(renderer)).toContain("Confirm on your computer");
  });

  it("电脑上点了「添加」→ 成功页，Done 返回", async () => {
    state.pollResponse = { status: "added" };
    const renderer = await run();
    expect(byTestId(renderer, "approver-pairing-added")).toHaveLength(1);
    expect(text(renderer)).toContain("Approval phone added");
    await act(async () => byTestId(renderer, "approver-pairing-done")[0]?.props["onPress"]());
    expect(state.back).toHaveBeenCalledOnce();
  });

  it.each([
    ["denied", "Not added"],
    ["invalid", "Couldn’t verify this code"],
    ["expired", "This code has expired"],
    ["unavailable", "The computer couldn’t add this phone"],
  ])("电脑回 %s → 结果页说明，可重扫", async (status, title) => {
    state.pollResponse = { status };
    const onRescan = vi.fn();
    const renderer = await run({}, onRescan);
    expect(byTestId(renderer, `approver-pairing-${status}`)).toHaveLength(1);
    expect(text(renderer)).toContain(title);
    await act(async () => byTestId(renderer, `approver-pairing-${status}`)[0]?.props["onPress"]());
    expect(onRescan).toHaveBeenCalledOnce();
  });

  it("轮询查不到这次请求（404）→ 结束等待、说明并可重扫；网络抖动则继续等", async () => {
    state.pollResponse = testBotResponse(500);
    const waiting = await run();
    expect(byTestId(waiting, "approver-pairing-waiting")).toHaveLength(1);
    state.pollResponse = testBotResponse(404);
    const renderer = await run();
    expect(byTestId(renderer, "approver-pairing-invalid")).toHaveLength(1);
  });

  it("二维码已过期：不取密钥、不发请求", async () => {
    const renderer = await run({ expiresAt: Date.now() - 1 });
    expect(pairCalls()).toEqual([]);
    expect(byTestId(renderer, "approver-pairing-expired")).toHaveLength(1);
  });

  it("电脑离线（DO 409）→ 说明电脑离线", async () => {
    state.pairResponse = testBotResponse(409);
    const renderer = await run();
    expect(byTestId(renderer, "approver-pairing-offline")).toHaveLength(1);
  });

  it("手机没有安全硬件（原生拒绝生成）→ 不能当审批手机，不发请求", async () => {
    state.nativeFails = true;
    const renderer = await run();
    expect(pairCalls()).toEqual([]);
    expect(byTestId(renderer, "approver-pairing-no_hardware")).toHaveLength(1);
  });

  it("手机没登录 → 先登录", async () => {
    state.session = null;
    const renderer = await run();
    expect(pairCalls()).toEqual([]);
    expect(byTestId(renderer, "approver-pairing-no_session")).toHaveLength(1);
  });
});
