// 「Models」页的流程（SIGLA-1992）：托管 / 自带 key / 停用三态的内容，连接与更换只发 key，失败留在字段下，改槽失败不收 sheet。
// 🔴 这里不证明原生触摸投递和 detent 高度，那些只认真实 App（`verify-mobile`）。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type KeyFailure } from "@sigla/agent-tooling";
import { botRuntimeSlot, type ModelUsageView } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
  type TestBotRequest,
} from "@sigla/bot/testing";
import { modelAccessRuntimeSlot, type BotCredential, type ModelSlots } from "@sigla/model-access";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { nativeSheetFake } from "../../../ui/testing";
import { BotModelsScreen } from "./BotModelsScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 一个可手动放行的闸：服务端写请求停在这里，测试在「请求在途」这段时间里断言界面。 */
interface Gate<T> {
  readonly promise: Promise<T>;
  readonly open: (value: T) => void;
}

// 假 apps/bot 的服务端状态：路由表读它、写请求改它（线上 JSON 形状，hook 的真 decoder 照常解码）。
const state = vi.hoisted(() => ({
  credentials: [] as BotCredential[],
  keyFailures: [] as unknown[],
  slots: null as unknown,
  access: null as unknown,
  /** 写请求要回的失败码（服务端归一码，如 `invalid_key`）；没设 = 成功。 */
  failures: {} as Record<string, string | undefined>,
  /** 自定义端点探测出的模型。 */
  discovered: [] as string[],
  slotsGate: null as { promise: Promise<void>; open: (value: void) => void } | null,
  removeGate: null as {
    promise: Promise<"ok" | "fail">;
    open: (value: "ok" | "fail") => void;
  } | null,
  openUrl: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  router: {} as { push: unknown; back: unknown },
  from: undefined as string | undefined,
  clipboard: "",
  customEndpoints: false,
}));
state.router = { push: state.push, back: state.back };

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Linking: { openURL: state.openUrl },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 800, scale: 2, fontScale: 1 }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("expo-clipboard", () => ({ getStringAsync: async () => state.clipboard }));
vi.mock("expo-router", () => ({
  useRouter: () => state.router,
  useLocalSearchParams: () => ({ from: state.from }),
}));
vi.mock("@lingui/react", () => {
  const translate = (
    d: string | { id: string; message?: string; values?: Record<string, unknown> },
  ) => {
    if (typeof d === "string") return d;
    const template = d.message ?? d.id;
    return template.replace(/\{(\w+)\}/g, (_, name: string) => String(d.values?.[name] ?? ""));
  };
  return {
    Trans: (props: { id: string; message?: string; values?: Record<string, unknown> }) =>
      translate(props),
    useLingui: () => ({ i18n: { _: translate, date: () => "10:42" }, _: translate }),
  };
});
vi.mock("../../../platform/feedback/feedback", () => ({
  notify: vi.fn(),
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../../../platform/theme/ThemeScope", () => ({
  ThemeScope: ({ children }: { children: unknown }) => children,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ background: "#fff", foreground: "#000", text3: "#888", info: "#08f" }),
}));
vi.mock("../../../platform/navigation/screenDemandContext", async () => ({
  ...(await vi.importActual("../../../platform/navigation/screenDemandContext")),
  useScreenDemand: () => ({ data: true, display: true }),
}));
const SESSION = createTestBotOwnerSession({ userId: "u" });
vi.mock("../useBotOwnerSession", () => ({ useBotOwnerSession: () => SESSION }));
vi.mock("../../trade/useCancelSheetOnIdentityChange", () => ({
  useCancelSheetOnIdentityChange: () => undefined,
}));
vi.mock("./ProviderLogo", () => ({ ProviderLogo: "ProviderLogo" }));
vi.mock("../../../ui", async () => {
  const { createElement } = await vi.importActual<typeof import("react")>("react");
  const passthrough = ({ children }: { children?: unknown }) => children ?? null;
  return {
    ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
    ...(await vi.importActual("../../../ui/foundation/toneClass")),
    SheetScrollView: passthrough,
    sheetBodyListMaxHeight: (height: number) => height + 1,
    Card: passthrough,
    Callout: "Callout",
    Checkbox: "Checkbox",
    Button: "Button",
    Field: "Field",
    FieldError: "FieldError",
    Header: "Header",
    Icon: "Icon",
    LoadingPanel: "LoadingPanel",
    Screen: passthrough,
    SettingsGroup: passthrough,
    SettingsRow: (props: { control?: ReactNode }) =>
      createElement("SettingsRow", props, props.control),
    SheetHeader: "SheetHeader",
    Spinner: "Spinner",
    StatePanel: "StatePanel",
    Tag: "Tag",
    Toggle: "Toggle",
  };
});
const credential = (extra: Partial<BotCredential> = {}): BotCredential => ({
  id: "c1",
  provider: "deepseek",
  endpoint: null,
  region: null,
  keyLast4: "wxyz",
  status: "ok",
  statusChangedAt: "2026-11-05T02:42:00.000Z",
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
  balance: { kind: "amounts", amounts: [{ currency: "USD", amount: "4.21" }] },
  ...extra,
});
const KEY_FAILURE: KeyFailure = {
  credentialId: "c1",
  provider: "deepseek",
  endpointName: null,
  region: null,
  reason: "invalid_key",
  since: "2026-11-06T10:42:00.000Z",
  chat: false,
  check: true,
  pausedRoutines: 2,
  pausedBotIds: ["b"],
};
const SLOTS: ModelSlots = {
  chat: { credentialId: "c1", modelId: "deepseek-v4-pro" },
  check: { credentialId: "c1", modelId: "deepseek-v4-pro" },
};
const USAGE: ModelUsageView = {
  usedRatio: "0.28",
  exhausted: false,
  resetsAt: "2026-11-06T00:00:00.000Z",
  routinesPausedUntil: null,
  starterExpiresAt: null,
  history: [],
  computerRunSecondsToday: null,
};
/** 线上 `GET /model-access`：自带 key 模式照样带 usage 块（页面只在托管模式读它）。 */
const HOSTED = { mode: "hosted", hostedUnavailable: false, usage: USAGE };
const BYOK = { mode: "byok", hostedUnavailable: false, usage: USAGE };

function gate<T>(): Gate<T> {
  let open: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** 写请求的失败应答：服务端归一码 → 422 `{ error: "UPPER_CODE" }`。 */
const failureOf = (op: string) => {
  const code = state.failures[op];
  return code === undefined ? null : testBotResponse(422, { error: code.toUpperCase() });
};

const bodyOf = (request: TestBotRequest) => request.body as Record<string, unknown>;

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：凭证 / 模型槽 / 接入方式 / `/me` 读走路由表，写请求改服务端状态并在 `fake.calls` 断言入参。
const fake = createTestBotRuntime({
  routes: {
    "GET /credentials": () => ({ credentials: state.credentials }),
    "GET /model-slots": () => ({ slots: state.slots }),
    "GET /model-access": () => state.access,
    "GET /me": () => ({
      status: "ok",
      owner: {
        status: "active",
        purgeAt: null,
        keyFailures: state.keyFailures,
        modelAccess: (state.access as { mode?: string } | undefined)?.mode ?? "hosted",
      },
    }),
    "GET /custom-endpoints": () => ({ enabled: state.customEndpoints }),
    "POST /custom-endpoints/models": () => ({ models: state.discovered }),
    "POST /credentials": (request) => {
      const failure = failureOf("add");
      if (failure !== null) return failure;
      const { provider, apiKey } = bodyOf(request) as { provider: string; apiKey: string };
      const created = credential({
        id: `new-${provider}`,
        provider: provider as BotCredential["provider"],
        keyLast4: apiKey.slice(-4),
      });
      state.credentials = [...state.credentials, created];
      if (state.slots === null) {
        const choice = { credentialId: created.id, modelId: "deepseek-v4-pro" };
        state.slots = { chat: choice, check: choice };
        state.access = BYOK;
      }
      return { credential: created };
    },
    "POST /custom-endpoints": (request) => {
      const failure = failureOf("addCustom");
      if (failure !== null) return failure;
      const body = bodyOf(request) as { name?: string; baseUrl: string; models: string[] };
      const created = credential({
        id: "e-new",
        provider: "custom",
        endpoint: {
          name: body.name ?? "llm.example.com",
          baseUrl: body.baseUrl,
          models: body.models,
        },
        balance: null,
      });
      state.credentials = [...state.credentials, created];
      return { credential: created };
    },
    "PUT /credentials/:id": (request) => {
      // 新 key 无权用当前模型：带了改选的模型就放行
      const failure =
        bodyOf(request)["replacementModelId"] === undefined ? failureOf("rotate") : null;
      if (failure !== null) return failure;
      return { credential: state.credentials.find((item) => item.id === request.params["id"]) };
    },
    "POST /credentials/:id/verify": (request) =>
      failureOf("verify") ?? {
        credential: state.credentials.find((item) => item.id === request.params["id"]),
      },
    "DELETE /credentials/:id": async (request) => {
      if (state.removeGate !== null && (await state.removeGate.promise) === "fail")
        return testBotResponse(502, { error: "UPSTREAM_ERROR" });
      const id = request.params["id"];
      state.credentials = state.credentials.filter((item) => item.id !== id);
      const replacement = (request.body as { replacement?: unknown } | undefined)?.replacement;
      if (state.credentials.length === 0) {
        state.slots = null;
        state.access = HOSTED;
      } else if (replacement !== undefined && state.slots !== null) {
        state.slots = { chat: replacement, check: replacement };
      }
      return undefined;
    },
    "PUT /model-slots": async (request) => {
      const failure = failureOf("slots");
      if (failure !== null) return failure;
      state.slots = request.body;
      if (state.slotsGate !== null) await state.slotsGate.promise;
      return { slots: state.slots };
    },
    "PUT /model-access": (request) => {
      state.access = { ...(state.access as object), mode: bodyOf(request)["mode"] };
      return state.access;
    },
  },
});
let restoreFetch: () => void = () => undefined;
const calls = (method: string, path: string) =>
  fake.calls.filter((call) => call.method === method && call.path === path);

let client = new QueryClient();

const roots: ReturnType<typeof createRoot>[] = [];
beforeEach(() => {
  nativeSheetFake.autoSettle = true;
  state.credentials = [];
  state.keyFailures = [];
  state.slots = null;
  state.access = HOSTED;
  state.failures = {};
  state.discovered = [];
  state.slotsGate = null;
  state.removeGate = null;
  state.clipboard = "";
  state.customEndpoints = false;
  state.openUrl.mockClear();
  state.push.mockClear();
  state.back.mockClear();
  state.from = undefined;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  nativeSheetFake.reset();
  restoreFetch();
});

/** 等假 apps/bot 的请求与 React Query 落定。 */
const flush = () =>
  act(async () => {
    for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setTimeout(resolve, 4));
  });

/** 服务端状态变了（别的设备改的）：让页面重读。 */
async function reread(...keys: string[]) {
  await act(async () => {
    await Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key] })));
  });
  await flush();
}

async function render() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text", "Callout", "FieldError", "Button"] });
  act(() =>
    renderer.render(
      <QueryClientProvider client={client}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(modelAccessRuntimeSlot, fake.runtime),
          ]}
        >
          <BotModelsScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  roots.push(renderer);
  await flush();
  return renderer;
}

function node(container: TestInstance, testID: string): TestInstance {
  const found = container.queryAll((n) => n.props.testID === testID);
  if (found[0] === undefined) throw new Error(`missing ${testID}`);
  return found[0];
}
const has = (container: TestInstance, testID: string) =>
  container.queryAll((n) => n.props.testID === testID).length > 0;

async function press(container: TestInstance, testID: string) {
  act(() => (node(container, testID).props.onPress as () => void)());
  await flush();
}

function allText(container: TestInstance): string {
  return container.children
    .map((child) => (typeof child === "string" ? child : allText(child)))
    .join("");
}

function typeKey(container: TestInstance, value: string) {
  return act(async () =>
    (node(container, "bot-connect-api-key").props.onChangeText as (v: string) => void)(value),
  );
}

describe("模板模型修复交接", () => {
  it("从模板进入且模型已可用时返回模板详情", async () => {
    state.from = "templates";
    await render();
    await vi.waitFor(() => expect(state.back).toHaveBeenCalledTimes(1));
  });

  it("普通模型设置入口保持在当前页", async () => {
    await render();
    expect(state.back).not.toHaveBeenCalled();
  });
});

describe("托管态", () => {
  it("只有用量和添加入口，不露模型、服务商和金额", async () => {
    const screen = await render();
    expect(has(screen.container, "bot-models-add-key")).toBe(true);
    expect(has(screen.container, "bot-models-switch")).toBe(false);
    expect(has(screen.container, "bot-model-chat")).toBe(false);
    const text = allText(screen.container);
    expect(text).not.toContain("DeepSeek");
    expect(text).not.toContain("$");
    expect(has(screen.container, "bot-models-exhausted")).toBe(false);
  });

  it("额度用完：提示何时恢复并指向自带 key；开关关着（留着 key）时不提示", async () => {
    state.access = {
      mode: "hosted",
      hostedUnavailable: false,
      usage: { ...USAGE, usedRatio: "1", exhausted: true },
    };
    const hosted = await render();
    expect(has(hosted.container, "bot-models-exhausted")).toBe(true);
    act(() => roots.splice(0).forEach((root) => root.unmount()));

    state.credentials = [credential()];
    state.slots = SLOTS;
    const off = await render();
    expect(has(off.container, "bot-models-exhausted")).toBe(false);
  });
});

describe("连接", () => {
  it("列表只有已开放的服务商；表单只发 provider + key，去掉首尾空白；成功进结果页并点名默认模型", async () => {
    const screen = await render();
    await press(screen.container, "bot-models-add-key");
    expect(has(screen.container, "bot-models-provider-deepseek")).toBe(true);
    expect(has(screen.container, "bot-models-provider-openai")).toBe(true);
    expect(has(screen.container, "bot-models-provider-glm")).toBe(false);

    await press(screen.container, "bot-models-provider-deepseek");
    expect(has(screen.container, "bot-connect-api-key")).toBe(true);
    expect(has(screen.container, "bot-connect-coding-plan")).toBe(false);
    expect(allText(screen.container)).toContain("platform.deepseek.com");
    expect(allText(screen.container)).toContain("api.deepseek.com");
    expect(node(screen.container, "bot-connect-submit").props.disabled).toBe(true);

    act(() =>
      (node(screen.container, "bot-connect-api-key").props.onChangeText as (v: string) => void)(
        "  sk-new-key  ",
      ),
    );
    await press(screen.container, "bot-connect-submit");
    // 写完要等列表读回才算成功：结果页出来时凭证已在列表里
    await vi.waitFor(() => expect(has(screen.container, "bot-models-done")).toBe(true));
    expect(calls("POST", "/credentials")).toHaveLength(1);
    expect(calls("POST", "/credentials")[0]?.body).toEqual({
      provider: "deepseek",
      apiKey: "sk-new-key",
    });
    expect(allText(screen.container)).toContain("Chat and watch models now use DeepSeek V4 Pro");
  });

  it("Paste 读剪贴板填进字段；剪贴板为空不动已填内容", async () => {
    const screen = await render();
    await press(screen.container, "bot-models-add-key");
    await press(screen.container, "bot-models-provider-deepseek");
    const field = () => node(screen.container, "bot-connect-api-key").props;
    const right = () => (field().right as { props: { onPress: () => void } }).props;

    act(() => (field().onChangeText as (v: string) => void)("typed"));
    state.clipboard = "";
    await act(async () => right().onPress());
    expect(field().value).toBe("typed");

    state.clipboard = "sk-from-clipboard";
    await act(async () => right().onPress());
    expect(field().value).toBe("sk-from-clipboard");
  });

  it("失败写在字段下并点名服务商，改字段后清掉", async () => {
    state.failures["add"] = "invalid_key";
    const screen = await render();
    await press(screen.container, "bot-models-add-key");
    await press(screen.container, "bot-models-provider-deepseek");
    expect(has(screen.container, "bot-connect-error")).toBe(false);
    await typeKey(screen.container, "sk-bad");
    await press(screen.container, "bot-connect-submit");
    await vi.waitFor(() => expect(has(screen.container, "bot-connect-error")).toBe(true));
    expect(allText(node(screen.container, "bot-connect-error"))).toContain(
      "DeepSeek rejected this key",
    );

    await typeKey(screen.container, "x");
    expect(has(screen.container, "bot-connect-error")).toBe(false);
  });
});

describe("自带 key", () => {
  beforeEach(() => {
    state.credentials = [credential()];
    state.slots = SLOTS;
    state.access = BYOK;
  });

  it("行上有状态和余额；更换只发 key，提示原 key 继续可用", async () => {
    const screen = await render();
    expect(allText(node(screen.container, "bot-models-row-status-deepseek"))).toContain(
      "Balance $4.21",
    );

    await press(screen.container, "bot-models-row-deepseek");
    await press(screen.container, "bot-models-replace");
    expect(allText(screen.container)).toContain(
      "Your current key keeps working until the new one passes.",
    );
    await typeKey(screen.container, "sk-next-key");
    await press(screen.container, "bot-connect-submit");
    await vi.waitFor(() => expect(calls("PUT", "/credentials/c1")).toHaveLength(1));
    expect(calls("PUT", "/credentials/c1")[0]?.body).toEqual({ apiKey: "sk-next-key" });
  });

  it("重新检查发 verify；失败原因写在按钮组上方", async () => {
    state.failures["verify"] = "out_of_credit";
    const screen = await render();
    await press(screen.container, "bot-models-row-deepseek");
    expect(has(screen.container, "bot-models-manage-error")).toBe(false);
    await press(screen.container, "bot-models-check");
    await vi.waitFor(() => expect(has(screen.container, "bot-models-manage-error")).toBe(true));
    expect(allText(node(screen.container, "bot-models-manage-error"))).toContain(
      "Top up with DeepSeek",
    );
    expect(calls("POST", "/credentials/c1/verify")).toHaveLength(1);
  });

  it("断开最后一把：说明回到每日额度，确认才删", async () => {
    const screen = await render();
    await press(screen.container, "bot-models-row-deepseek");
    await press(screen.container, "bot-models-disconnect");
    expect(allText(node(screen.container, "bot-models-disconnect-body"))).toContain(
      "Bots go back to the daily usage limit",
    );
    expect(calls("DELETE", "/credentials/c1")).toHaveLength(0);
    await press(screen.container, "bot-models-disconnect-confirm");
    await vi.waitFor(() => expect(calls("DELETE", "/credentials/c1")).toHaveLength(1));
    expect(calls("DELETE", "/credentials/c1")[0]?.body).toBeUndefined();
  });

  it("开关关着断开最后一把：已在用每日额度，不说「回到」", async () => {
    state.credentials = [credential()];
    state.access = HOSTED;
    const screen = await render();
    await press(screen.container, "bot-models-row-deepseek");
    await press(screen.container, "bot-models-disconnect");
    const body = allText(node(screen.container, "bot-models-disconnect-body"));
    expect(body).not.toContain("daily usage limit");
    expect(body).toContain("The key is deleted from Sigla");
  });

  it("修好后失效卡消失：读模型不再列它", async () => {
    state.credentials = [credential()];
    state.keyFailures = [];
    const screen = await render();
    expect(has(screen.container, "bot-models-key-invalid")).toBe(false);
  });

  it("断开在用的 key（还有别的 key）：当场选替代，选了才能确认，只列别家的模型", async () => {
    state.credentials = [credential(), credential({ id: "c2", provider: "kimi", region: "cn" })];
    const screen = await render();
    await press(screen.container, "bot-models-row-deepseek");
    await press(screen.container, "bot-models-disconnect");
    expect(allText(node(screen.container, "bot-models-disconnect-body"))).toContain(
      "Your chat and watch models use this key",
    );
    expect(has(screen.container, "bot-models-replacement-deepseek-flash")).toBe(false);
    expect(node(screen.container, "bot-models-disconnect-confirm").props["disabled"]).toBe(true);

    await press(screen.container, "bot-models-replacement-kimi-k3.1-pro");
    expect(node(screen.container, "bot-models-disconnect-confirm").props["disabled"]).toBe(false);
    await press(screen.container, "bot-models-disconnect-confirm");
    await vi.waitFor(() => expect(calls("DELETE", "/credentials/c1")).toHaveLength(1));
    // DELETE 不带体：替代走查询串（SIG-228）
    const removal = calls("DELETE", "/credentials/c1")[0];
    expect(removal?.query.get("replacementCredentialId")).toBe("c2");
    expect(removal?.query.get("replacementModelId")).toBe("kimi-k3.1-pro");
  });

  it("确认后读回期间情形定住：槽先读回也不闪成「没有模型在用」；失败后回到现算", async () => {
    state.credentials = [credential(), credential({ id: "c2", provider: "kimi", region: "cn" })];
    // 删除请求停在服务端，直到测试放行并要它失败
    const removal = gate<"ok" | "fail">();
    state.removeGate = removal;
    const screen = await render();
    await press(screen.container, "bot-models-row-deepseek");
    await press(screen.container, "bot-models-disconnect");
    await press(screen.container, "bot-models-replacement-kimi-k3.1-pro");
    await press(screen.container, "bot-models-disconnect-confirm");
    await vi.waitFor(() => expect(calls("DELETE", "/credentials/c1")).toHaveLength(1));

    // 服务端已把槽换到 kimi，页面读回了新槽，删除还没回
    const onKimi = { credentialId: "c2", modelId: "kimi-k3.1-pro" };
    state.slots = { chat: onKimi, check: onKimi };
    await reread("bot-model-slots");
    expect(allText(node(screen.container, "bot-models-disconnect-body"))).toContain(
      "Your chat and watch models use this key",
    );

    await act(async () => removal.open("fail"));
    await flush();
    expect(allText(node(screen.container, "bot-models-disconnect-body"))).toContain(
      "No model uses this key",
    );
  });

  it("断开没被引用的 key：不选替代，直接确认", async () => {
    state.credentials = [credential(), credential({ id: "c2", provider: "kimi", region: "cn" })];
    const screen = await render();
    await press(screen.container, "bot-models-row-kimi");
    await press(screen.container, "bot-models-disconnect");
    expect(has(screen.container, "bot-models-replacement-deepseek-flash")).toBe(false);
    await press(screen.container, "bot-models-disconnect-confirm");
    await vi.waitFor(() => expect(calls("DELETE", "/credentials/c2")).toHaveLength(1));
    expect(calls("DELETE", "/credentials/c2")[0]?.body).toBeUndefined();
  });

  it("换 key 被 model_unavailable 拒：出同一家的改选，带替代模型重试；改 key 收起", async () => {
    state.failures["rotate"] = "model_unavailable";
    const screen = await render();
    await press(screen.container, "bot-models-row-deepseek");
    await press(screen.container, "bot-models-replace");
    expect(has(screen.container, "bot-connect-models")).toBe(false);

    await typeKey(screen.container, "sk-new-key-1234");
    await press(screen.container, "bot-connect-submit");
    await vi.waitFor(() => expect(has(screen.container, "bot-connect-models")).toBe(true));
    expect(has(screen.container, "bot-connect-model-deepseek-v4-pro")).toBe(false);

    await press(screen.container, "bot-connect-model-deepseek-flash");
    await press(screen.container, "bot-connect-submit");
    await vi.waitFor(() => expect(calls("PUT", "/credentials/c1")).toHaveLength(2));
    expect(calls("PUT", "/credentials/c1")[1]?.body).toEqual({
      apiKey: "sk-new-key-1234",
      replacementModelId: "deepseek-flash",
    });
  });

  it("key 失效：告警点名服务商和范围，「更换」直达表单；余额不足外链到服务商", async () => {
    state.credentials = [credential({ status: "invalid_key" })];
    state.keyFailures = [KEY_FAILURE];
    const screen = await render();
    expect(allText(node(screen.container, "bot-models-key-invalid"))).toContain("DeepSeek");
    expect(allText(node(screen.container, "bot-models-key-invalid"))).toContain(
      "Chat still works.",
    );
    await press(screen.container, "bot-models-alert-replace");
    expect(has(screen.container, "bot-connect-form")).toBe(true);
    act(() => roots.splice(0).forEach((root) => root.unmount()));

    state.credentials = [credential({ status: "out_of_credit" })];
    state.keyFailures = [{ ...KEY_FAILURE, reason: "out_of_credit" }];
    const second = await render();
    await press(second.container, "bot-models-alert-top-up");
    expect(state.openUrl).toHaveBeenCalledWith("https://platform.deepseek.com/top_up");
  });

  it("开关：关掉发 hosted；关着时 key 保留、不显示「使用的模型」", async () => {
    const on = await render();
    expect(has(on.container, "bot-model-chat")).toBe(true);
    await act(async () =>
      (node(on.container, "bot-models-switch").props.onChange as (v: boolean) => void)(false),
    );
    await vi.waitFor(() => expect(calls("PUT", "/model-access")).toHaveLength(1));
    expect(calls("PUT", "/model-access")[0]?.body).toEqual({ mode: "hosted" });
    act(() => roots.splice(0).forEach((root) => root.unmount()));

    state.access = HOSTED;
    const off = await render();
    expect(has(off.container, "bot-model-chat")).toBe(false);
    expect(allText(node(off.container, "bot-models-row-status-deepseek"))).toContain(
      "Key kept · not in use",
    );
    expect(node(off.container, "bot-models-switch").props.on).toBe(false);
  });

  it("改槽：按凭证 + 模型发，另一个槽不动；成功才收 sheet；选当前项不发请求", async () => {
    // 服务端验活停在这里：请求在途时 sheet 留着
    const verifying = gate<void>();
    state.slotsGate = verifying;
    const screen = await render();
    await press(screen.container, "bot-model-check");
    await press(screen.container, "bot-model-check-deepseek-flash");
    await vi.waitFor(() => expect(calls("PUT", "/model-slots")).toHaveLength(1));
    expect(calls("PUT", "/model-slots")[0]?.body).toEqual({
      chat: SLOTS.chat,
      check: { credentialId: "c1", modelId: "deepseek-flash" },
    });
    expect(has(screen.container, "bot-model-slot-body")).toBe(true);
    await act(async () => verifying.open());
    await flush();
    expect(has(screen.container, "bot-model-slot-body")).toBe(false);

    // 现在巡检槽就是 flash：再选它 = 当前项，不发请求，sheet 直接收
    await press(screen.container, "bot-model-check");
    await press(screen.container, "bot-model-check-deepseek-flash");
    expect(calls("PUT", "/model-slots")).toHaveLength(1);
    expect(has(screen.container, "bot-model-slot-body")).toBe(false);
  });

  it("切对话槽写成功后等读回期间（slots 已是新值）：进度仍说对话槽，不判成巡检槽", async () => {
    // 服务端已落新槽、验活回执还没到：页面读回的槽已是新值，写请求仍在途
    state.slotsGate = gate<void>();
    const screen = await render();
    await press(screen.container, "bot-model-chat");
    await press(screen.container, "bot-model-chat-deepseek-flash");
    await vi.waitFor(() => expect(calls("PUT", "/model-slots")).toHaveLength(1));
    await reread("bot-model-slots");
    const text = allText(screen.container);
    expect(text).toContain("Switching chat model to DeepSeek Flash");
    expect(text).toContain("Checking DeepSeek Flash with your key");
    expect(text).not.toContain("Switching watch model");
    await act(async () => state.slotsGate?.open());
  });

  it("改槽失败：sheet 和页面都写明原因，原选择不变", async () => {
    state.failures["slots"] = "upstream_error";
    const screen = await render();
    await press(screen.container, "bot-model-check");
    await press(screen.container, "bot-model-check-deepseek-flash");
    await vi.waitFor(() => expect(has(screen.container, "bot-model-slot-sheet-error")).toBe(true));
    expect(allText(node(screen.container, "bot-model-slot-sheet-error"))).toContain(
      "DeepSeek Flash",
    );
    expect(allText(node(screen.container, "bot-models-slot-error"))).toContain(
      "Couldn’t switch to DeepSeek Flash, so the watch model stays on DeepSeek V4 Pro",
    );
    expect(node(screen.container, "bot-model-check").props.value).toBe("DeepSeek V4 Pro");
  });

  it("改槽失败后目标凭证被断开：旧错误不再显示（否则只剩裸模型 id 和错误的原因）", async () => {
    state.credentials = [credential(), credential({ id: "c2", provider: "kimi", region: "cn" })];
    state.failures["slots"] = "upstream_error";
    const screen = await render();
    await press(screen.container, "bot-model-check");
    await press(screen.container, "bot-model-check-kimi-k3.1-pro");
    await vi.waitFor(() => expect(has(screen.container, "bot-models-slot-error")).toBe(true));

    // 别的设备把 kimi 断开了
    state.credentials = [credential()];
    await reread("bot-credentials");
    expect(has(screen.container, "bot-models-slot-error")).toBe(false);
  });
});

const ENDPOINT = credential({
  id: "e1",
  provider: "custom",
  endpoint: { name: "my-llm", baseUrl: "https://llm.example.com/v1", models: ["qwen3-72b"] },
  balance: null,
});

describe("自定义端点（SIGLA-1997，流程与 Web 相同）", () => {
  const type = (container: TestInstance, testID: string, value: string) =>
    act(() => (node(container, testID).props.onChangeText as (v: string) => void)(value));
  const blur = async (container: TestInstance, testID: string) => {
    act(() => (node(container, testID).props.onBlur as () => void)());
    await flush();
  };

  async function openForm() {
    state.customEndpoints = true;
    const screen = await render();
    await press(screen.container, "bot-models-add-key");
    await press(screen.container, "bot-models-provider-custom");
    return screen;
  }

  it("开关关着：列表里没有 Custom endpoint", async () => {
    const screen = await render();
    await press(screen.container, "bot-models-add-key");
    expect(has(screen.container, "bot-models-provider-deepseek")).toBe(true);
    expect(has(screen.container, "bot-models-provider-custom")).toBe(false);
  });

  it("填完地址和 key 离开即探测；列出的第一个默认勾上，提交名称 / 地址 / key / 模型，成功页提示每笔确认", async () => {
    state.discovered = ["qwen3-72b", "llama-4"];
    const screen = await openForm();
    expect(has(screen.container, "bot-custom-warning")).toBe(true);
    expect(node(screen.container, "bot-custom-submit").props.disabled).toBe(true);
    type(screen.container, "bot-custom-name", " my-llm ");
    type(screen.container, "bot-custom-url", " https://llm.example.com/v1 ");
    await blur(screen.container, "bot-custom-url");
    // 只有地址：不探测
    expect(calls("POST", "/custom-endpoints/models")).toHaveLength(0);
    type(screen.container, "bot-custom-key", "sk-endpoint");
    await blur(screen.container, "bot-custom-key");
    expect(calls("POST", "/custom-endpoints/models")).toHaveLength(1);
    expect(calls("POST", "/custom-endpoints/models")[0]?.body).toEqual({
      baseUrl: "https://llm.example.com/v1",
      apiKey: "sk-endpoint",
    });
    // 同一对地址 + key 不重复探测
    await blur(screen.container, "bot-custom-url");
    expect(calls("POST", "/custom-endpoints/models")).toHaveLength(1);

    expect(node(screen.container, "bot-custom-model-qwen3-72b").props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
    await press(screen.container, "bot-custom-model-llama-4");
    await press(screen.container, "bot-custom-submit");
    await vi.waitFor(() => expect(calls("POST", "/custom-endpoints")).toHaveLength(1));
    expect(calls("POST", "/custom-endpoints")[0]?.body).toEqual({
      name: "my-llm",
      baseUrl: "https://llm.example.com/v1",
      apiKey: "sk-endpoint",
      models: ["qwen3-72b", "llama-4"],
    });

    await vi.waitFor(() => expect(has(screen.container, "bot-models-done")).toBe(true));
    expect(allText(screen.container)).toContain("my-llm connected");
    expect(has(screen.container, "bot-models-custom-done")).toBe(true);
  });

  it("探测没有列表：转手填，可加第二个；空行和重复不提交", async () => {
    state.discovered = [];
    const screen = await openForm();
    type(screen.container, "bot-custom-url", "https://llm.example.com/v1");
    type(screen.container, "bot-custom-key", "sk-endpoint");
    await blur(screen.container, "bot-custom-key");
    expect(allText(screen.container)).toContain("doesn’t list its models");
    type(screen.container, "bot-custom-model-input-0", " qwen3-72b ");
    await press(screen.container, "bot-custom-add-model");
    type(screen.container, "bot-custom-model-input-1", "qwen3-72b");
    await press(screen.container, "bot-custom-submit");
    await vi.waitFor(() => expect(calls("POST", "/custom-endpoints")).toHaveLength(1));
    expect((calls("POST", "/custom-endpoints")[0]?.body as { models: string[] }).models).toEqual([
      "qwen3-72b",
    ]);
  });

  /** 填好地址 + key、探出一个模型并提交（写请求按 `state.failures` 回应）。 */
  async function submitCustom(screen: Awaited<ReturnType<typeof openForm>>) {
    state.discovered = ["qwen3-72b"];
    type(screen.container, "bot-custom-url", "https://llm.example.com/v1");
    type(screen.container, "bot-custom-key", "sk-endpoint");
    await blur(screen.container, "bot-custom-key");
    await press(screen.container, "bot-custom-submit");
  }

  it("失败按字段落位：地址错误在 Base URL 下，key 被拒点名端点、不说服务商", async () => {
    state.failures["addCustom"] = "endpoint_url_invalid";
    const screen = await openForm();
    await submitCustom(screen);
    await vi.waitFor(() => expect(has(screen.container, "bot-custom-url-error")).toBe(true));
    expect(allText(node(screen.container, "bot-custom-url-error"))).toContain("https://");
    expect(has(screen.container, "bot-custom-key-error")).toBe(false);
    act(() => roots.splice(0).forEach((root) => root.unmount()));

    state.failures["addCustom"] = "invalid_key";
    const again = await openForm();
    await submitCustom(again);
    await vi.waitFor(() => expect(has(again.container, "bot-custom-key-error")).toBe(true));
    expect(allText(node(again.container, "bot-custom-key-error"))).toBe(
      "This endpoint rejected the key. Check it and try again.",
    );
  });

  it("管理页列地址与选中的模型，说明每笔确认；模型槽选端点时用途说明换成每笔确认", async () => {
    state.access = BYOK;
    state.credentials = [ENDPOINT];
    state.slots = {
      chat: { credentialId: "e1", modelId: "qwen3-72b" },
      check: { credentialId: "e1", modelId: "qwen3-72b" },
    };
    const screen = await render();
    expect(node(screen.container, "bot-model-chat").props.sub).toBe(
      "Every order needs your confirmation",
    );
    await press(screen.container, "bot-models-row-custom-e1");
    expect(node(screen.container, "bot-models-manage-address").props.value).toBe(
      "https://llm.example.com/v1",
    );
    expect(node(screen.container, "bot-models-manage-models").props.value).toBe("qwen3-72b");
    expect(allText(node(screen.container, "bot-models-manage-note"))).toContain(
      "needs your confirmation",
    );
  });
});
