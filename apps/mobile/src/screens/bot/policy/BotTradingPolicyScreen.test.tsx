import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { modelAccessRuntimeSlot } from "@sigla/model-access";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot, type TradingPolicyView } from "@sigla/trade-execution";
import { DEFAULT_TRADING_POLICY } from "@sigla/trade-execution/shell";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { BotTradingPolicyScreen } from "./BotTradingPolicyScreen";

// 交易限额（SIGLA-1833）：手机是唯一能调松的端——切闸内自动先过风险确认，保存整份替换。

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  view: undefined as TradingPolicyView | undefined,
  /** 已连的服务商（`GET /credentials` 的线上 JSON 由它拼出）。 */
  credentials: [] as { provider: string }[],
  /** 解除 kill switch 是否被拒（非手机会话）。 */
  resumeRejected: false,
  confirm: vi.fn(),
  push: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en" } }),
    Trans: "Trans",
  };
});
vi.mock("../../../ui", () => ({
  Button: "Button",
  Callout: "Callout",
  Field: "Field",
  FieldError: "FieldError",
  FormScrollView: "FormScrollView",
  Header: "Header",
  LoadingPanel: "LoadingPanel",
  Screen: "Screen",
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
  StatePanel: "StatePanel",
  Toggle: "Toggle",
  useConfirmDestructive: () => mocks.confirm,
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
const SESSION = createTestBotOwnerSession({ userId: "u-1" });
vi.mock("../useBotOwnerSession", () => ({ useBotOwnerSession: () => SESSION }));
function view(over: Partial<TradingPolicyView> = {}): TradingPolicyView {
  return {
    policy: DEFAULT_TRADING_POLICY,
    killSwitch: { engaged: false, changedAt: null, changedBy: null },
    updatedAt: null,
    defaults: DEFAULT_TRADING_POLICY,
    canLoosen: true,
    usage: null,
    ...over,
  };
}

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：策略视图 / 凭证走路由表，保存 / 拉下 / 解除的请求入参在 `fake.calls` 断言。
const fake = createTestBotRuntime({
  routes: {
    "GET /trading-policy": () => mocks.view ?? new Promise<never>(() => undefined),
    "GET /credentials": () => ({
      credentials: mocks.credentials.map(({ provider }, index) => ({
        id: `c${index}`,
        provider,
        endpoint:
          provider === "custom"
            ? { name: "my-llm", baseUrl: "https://llm.example.com/v1", models: ["qwen3-72b"] }
            : null,
        region: null,
        keyLast4: "wxyz",
        status: "ok",
        statusChangedAt: "2026-11-05T02:42:00.000Z",
        createdAt: "2026-11-05T00:00:00.000Z",
        updatedAt: "2026-11-05T00:00:00.000Z",
        balance: null,
      })),
    }),
    // 服务端规范化后回整份视图
    "PUT /trading-policy": (request) =>
      view({
        ...mocks.view,
        policy: (request.body as { policy: TradingPolicyView["policy"] }).policy,
      }),
    "POST /trading-policy/kill-switch": (request) => {
      const { engaged } = request.body as { engaged: boolean };
      if (!engaged && mocks.resumeRejected)
        return testBotResponse(403, { error: "PHONE_REQUIRED" });
      return view({
        ...mocks.view,
        killSwitch: { engaged, changedAt: "2026-11-18T10:42:00.000Z", changedBy: "mobile" },
      });
    },
  },
});
let restoreFetch: () => void = () => undefined;
const writes = () => fake.calls.filter((call) => call.method !== "GET");

/** 渲染并等策略视图 / 凭证落定。 */
async function mount() {
  root = createRoot();
  await act(async () =>
    root.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
            bindRuntime(modelAccessRuntimeSlot, fake.runtime),
          ]}
        >
          <BotTradingPolicyScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    for (let tick = 0; tick < 4; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

let root: Root;
const byTestId = (id: string) =>
  root.container.queryAll((element) => element.props["testID"] === id);
const prop = <T,>(id: string, name: string) => byTestId(id)[0]?.props[name] as T;
/** 开关挂在设置行的 `control` 槽里（行是假件，不渲染槽）。 */
const toggleOf = (rowId: string) =>
  prop<{ props: { on: boolean; onChange: (next: boolean) => void } }>(rowId, "control").props;

beforeEach(() => {
  mocks.notify.mockReset();
  mocks.confirm.mockReset();
  mocks.push.mockReset();
  mocks.credentials = [];
  mocks.resumeRejected = false;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => {
  act(() => root.unmount());
  restoreFetch();
});

describe("BotTradingPolicyScreen", () => {
  it("切到闸内自动先过风险确认；确认后保存整份策略（改过的额度一并提交）", async () => {
    mocks.view = view();
    await mount();
    expect(toggleOf("bot-trading-policy-auto").on).toBe(false);
    act(() => toggleOf("bot-trading-policy-auto").onChange(true));
    expect(mocks.confirm).toHaveBeenCalledOnce();
    // 没确认前还是每笔确认档
    expect(toggleOf("bot-trading-policy-auto").on).toBe(false);
    act(() => (mocks.confirm.mock.calls[0]![0] as { onConfirm: () => void }).onConfirm());
    expect(toggleOf("bot-trading-policy-auto").on).toBe(true);
    act(() => prop<(text: string) => void>("bot-trading-policy-order", "onChangeText")("250"));
    await act(async () => prop<() => void>("bot-trading-policy-save", "onPress")());
    // 成功：草稿换成服务端规范化后的值、提示已保存（表单不重挂，回调不会丢）
    await vi.waitFor(() =>
      expect(mocks.notify).toHaveBeenCalledWith("Trading limits saved.", "success"),
    );
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ method: "PUT", path: "/trading-policy" });
    expect(writes()[0]?.body).toEqual({
      policy: { ...DEFAULT_TRADING_POLICY, mode: "auto", maxOrderNotionalUsd: "250" },
    });
    expect(prop("bot-trading-policy-order", "value")).toBe("250");
  });

  it("切回每笔确认不用确认", async () => {
    mocks.view = view({ policy: { ...DEFAULT_TRADING_POLICY, mode: "auto" } });
    await mount();
    act(() => toggleOf("bot-trading-policy-auto").onChange(false));
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(toggleOf("bot-trading-policy-auto").on).toBe(false);
  });
});

describe("BotTradingPolicyScreen · 自定义端点告知（SIGLA-1997）", () => {
  it("没有端点不显示；连过端点在档位组下常驻告知", async () => {
    mocks.view = view();
    mocks.credentials = [{ provider: "deepseek" }];
    await mount();
    expect(byTestId("bot-trading-policy-custom-endpoint")).toHaveLength(0);
    act(() => root.unmount());
    mocks.credentials = [{ provider: "custom" }];
    await mount();
    expect(prop("bot-trading-policy-custom-endpoint", "title")).toBe(
      "Custom endpoints: every order needs your confirmation",
    );
  });
});

// kill switch（SIGLA-2343）：手机是唯一能解除的端；拉下 / 解除都先过系统 action sheet，确认后才写。
describe("BotTradingPolicyScreen · kill switch", () => {
  type ConfirmRequest = { title: string; confirmLabel: string; onConfirm: () => void };
  const render = () => mount();
  const lastConfirm = () => mocks.confirm.mock.calls.at(-1)![0] as ConfirmRequest;

  it("没拉下：顶部红字行，确认后拉下并提示", async () => {
    mocks.view = view();
    await render();
    expect(byTestId("bot-trading-policy-kill-switch-stopped")).toHaveLength(0);
    act(() => prop<() => void>("bot-trading-policy-kill-switch-stop", "onPress")());
    expect(lastConfirm().confirmLabel).toBe("Stop bot trading");
    expect(writes()).toHaveLength(0);
    await act(async () => lastConfirm().onConfirm());
    await vi.waitFor(() =>
      expect(mocks.notify).toHaveBeenCalledWith("Bot trading stopped.", "success"),
    );
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      method: "POST",
      path: "/trading-policy/kill-switch",
      body: { engaged: true },
    });
  });

  it("已拉下：横幅写明哪端拉下，Resume 确认后解除", async () => {
    mocks.view = view({
      killSwitch: { engaged: true, changedAt: "2026-11-18T10:42:00.000Z", changedBy: "web" },
    });
    await render();
    expect(byTestId("bot-trading-policy-kill-switch-stop")).toHaveLength(0);
    const footer = prop<{ props: { children: string } }>(
      "bot-trading-policy-kill-switch-stopped",
      "footer",
    );
    expect(footer.props.children).toMatch(/^Stopped on web · /);
    const action = prop<{ onPress: () => void; label: string }>(
      "bot-trading-policy-kill-switch-stopped",
      "action",
    );
    expect(action.label).toBe("Resume");
    act(() => action.onPress());
    expect(lastConfirm().confirmLabel).toBe("Resume bot trading");
    await act(async () => lastConfirm().onConfirm());
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({
      method: "POST",
      path: "/trading-policy/kill-switch",
      body: { engaged: false },
    });
  });

  it("解除被拒（非手机会话）给出重新登录的提示", async () => {
    mocks.view = view({
      killSwitch: { engaged: true, changedAt: "2026-11-18T10:42:00.000Z", changedBy: "mobile" },
    });
    mocks.resumeRejected = true;
    await render();
    expect(byTestId("bot-trading-policy-kill-switch-error")).toHaveLength(0);
    const action = prop<{ onPress: () => void }>(
      "bot-trading-policy-kill-switch-stopped",
      "action",
    );
    act(() => action.onPress());
    await act(async () => lastConfirm().onConfirm());
    await vi.waitFor(() =>
      expect(byTestId("bot-trading-policy-kill-switch-error")[0]?.props["children"]).toBe(
        "Resuming needs your phone session. Sign in again and retry.",
      ),
    );
  });
});
