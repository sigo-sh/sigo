// 暂停 / 恢复的两个入口（设置重构 v2，SIGLA-2072）：Settings › Bot 状态卡 + Bot 列表暂停横幅，共用 `useBotOwnerPause`。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { BotPausedBanner } from "../BotPausedBanner";
import { BotOwnerStatusCard } from "./BotOwnerStatusCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  /** `GET /me` 里的 owner 块（没摆 = 还在读）。 */
  owner: undefined as unknown,
  /** 恢复请求是否回失败。 */
  resumeFails: false,
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return {
    useLingui: () => ({
      _: translate,
      i18n: { _: translate, date: () => "Nov 30, 2026" },
    }),
    Trans: "Trans",
  };
});
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ warning: "#f90", long: "#0a0", text3: "#999" }),
}));
vi.mock("../BotStatusCard", () => ({
  BotStatusCard: ({ title, action }: { title: string; action: unknown }) =>
    createElement("BotStatusCard", { title, action }),
}));
vi.mock("../../../ui", () => ({
  Button: ({ children, ...props }: { children?: ReactNode }) =>
    createElement("Button", props, children),
  Card: ({ children }: { children?: ReactNode }) => createElement("Card", null, children),
  FieldError: ({ children, ...props }: { children?: ReactNode }) =>
    createElement("FieldError", props, children),
  Icon: "Icon",
}));
const DEMAND = { display: true, data: true };
const SESSION = createTestBotOwnerSession({ userId: "u1" });

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：所有者状态走 `GET /me`，暂停 / 恢复是 `POST /owner/stop|resume`，请求在 `fake.calls` 断言。
const fake = createTestBotRuntime({
  routes: {
    "GET /me": () =>
      mocks.owner === undefined
        ? new Promise<never>(() => undefined)
        : { status: "ok", owner: mocks.owner },
    "POST /owner/stop": () => ({ owner: { ...(mocks.owner as object), status: "stopped" } }),
    "POST /owner/resume": () =>
      mocks.resumeFails
        ? testBotResponse(500, { error: "BOOM" })
        : { owner: { ...(mocks.owner as object), status: "active" } },
  },
});
let restoreFetch: () => void = () => undefined;
const owner = (status: string) => ({
  status,
  purgeAt: null,
  keyFailures: null,
  modelAccess: "hosted",
});
const posts = (path: string) =>
  fake.calls.filter((call) => call.method === "POST" && call.path === path);

async function render(node: ReactElement): Promise<TestInstance> {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "FieldError"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
          ]}
        >
          {node}
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 等 `/me` 落定
  await act(async () => {
    for (let tick = 0; tick < 4; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return renderer.container;
}

function find(container: TestInstance, type: string) {
  return container.queryAll((node) => node.type === type);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.owner = owner("active");
  mocks.resumeFails = false;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("BotOwnerStatusCard", () => {
  it("运行中 ⇒ 报数 + Pause；点按停用", async () => {
    const card = find(
      await render(<BotOwnerStatusCard session={SESSION} demand={DEMAND} botCount={3} />),
      "BotStatusCard",
    )[0]!;
    expect(card.props["title"]).toBe("3 bots running");
    const action = card.props["action"] as { label: string; onPress: () => void };
    expect(action.label).toBe("Pause bots");
    await act(async () => action.onPress());
    await vi.waitFor(() => expect(posts("/owner/stop")).toHaveLength(1));
    expect(posts("/owner/resume")).toHaveLength(0);
  });

  it("暂停 ⇒ Resume；点按恢复", async () => {
    mocks.owner = owner("stopped");
    const card = find(
      await render(<BotOwnerStatusCard session={SESSION} demand={DEMAND} botCount={3} />),
      "BotStatusCard",
    )[0]!;
    expect(card.props["title"]).toBe("Bots are paused");
    const action = card.props["action"] as { label: string; onPress: () => void };
    expect(action.label).toBe("Resume bots");
    await act(async () => action.onPress());
    await vi.waitFor(() => expect(posts("/owner/resume")).toHaveLength(1));
  });

  it("没读到所有者状态 ⇒ 不渲染", async () => {
    mocks.owner = undefined;
    const container = await render(
      <BotOwnerStatusCard session={SESSION} demand={DEMAND} botCount={undefined} />,
    );
    expect(find(container, "BotStatusCard")).toHaveLength(0);
  });
});

describe("BotPausedBanner", () => {
  it("运行中 ⇒ 不出现", async () => {
    expect(
      find(await render(<BotPausedBanner session={SESSION} demand={DEMAND} />), "Button"),
    ).toHaveLength(0);
  });

  it("暂停 ⇒ 常驻，Resume 生效", async () => {
    mocks.owner = owner("stopped");
    const [resume] = find(
      await render(<BotPausedBanner session={SESSION} demand={DEMAND} />),
      "Button",
    );
    await act(async () => (resume!.props["onPress"] as () => void)());
    await vi.waitFor(() => expect(posts("/owner/resume")).toHaveLength(1));
  });

  it("恢复请求失败 ⇒ 横幅下挂一句说明", async () => {
    mocks.owner = owner("stopped");
    mocks.resumeFails = true;
    const container = await render(<BotPausedBanner session={SESSION} demand={DEMAND} />);
    expect(find(container, "FieldError")).toHaveLength(0);
    const [resume] = find(container, "Button");
    await act(async () => (resume!.props["onPress"] as () => void)());
    await vi.waitFor(() => expect(find(container, "FieldError")).toHaveLength(1));
  });
});
