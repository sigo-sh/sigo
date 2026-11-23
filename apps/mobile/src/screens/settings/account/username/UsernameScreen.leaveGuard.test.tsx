// 设名 / 改名屏的离开确认（SIGLA-1632，Q14）：脏态弹确认、干净直返、系统返回、身份失效强制离开、
// blocked 复位不复活旧确认层与原生 Modal a11y。表单 / 提交文案见 `UsernameScreen.test.tsx`。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UsernameFormPorts, UsernameSubmitResult } from "./username.types";
import { UsernameScreen, type UsernameScreenProps } from "./UsernameScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const nav = vi.hoisted(() => ({
  blocked: false,
  prevent: null as null | ((arg: { data: { action: unknown } }) => void),
  dispatch: vi.fn(),
  setOptions: vi.fn(),
  popped: 0,
}));
const announce = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  Modal: "Modal",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  AccessibilityInfo: { announceForAccessibility: announce },
}));
vi.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ setOptions: nav.setOptions, dispatch: nav.dispatch }),
  usePreventRemove: (blocked: boolean, callback: (arg: { data: { action: unknown } }) => void) => {
    nav.blocked = blocked;
    nav.prevent = callback;
  },
}));
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
  ) => {
    if (typeof descriptor === "string") return descriptor;
    const message = descriptor.message ?? descriptor.id;
    return message.replace(/\{(\w+)\}/g, (_, key: string) =>
      String(descriptor.values?.[key] ?? `{${key}}`),
    );
  };
  // `<Plural>` 在 macro 后并入 `<Trans>` 的 ICU message：这里按 one / other 选支并替换 #。
  const renderPlural = (message: string, values?: Record<string, unknown>) =>
    message.replace(
      /\{(\d+), plural, one \{([^}]*)\} other \{([^}]*)\}\}/g,
      (_match: string, index: string, one: string, other: string) => {
        const value = Number(values?.[index] ?? 0);
        return (value === 1 ? one : other).replace(/#/g, String(value));
      },
    );
  return {
    useLingui: () => ({
      _: translate,
      t: (strings: TemplateStringsArray, ...values: unknown[]) =>
        strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
      i18n: { _: translate, locale: "en-US" },
    }),
    Trans: ({ message, values }: { message?: string; values?: Record<string, unknown> }) =>
      message === undefined ? null : renderPlural(message, values),
  };
});
// 服务端时间只断言「按给定时刻展示」，不把时区差异带进断言；其余导出保留真身（ui 链会用到）。
vi.mock("@sigla/shared-kernel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/shared-kernel")>()),
  formatDateTime: (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " "),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ scrim: "scrim" }),
}));
vi.mock("../../../../ui", () => ({
  Screen: "Screen",
  BottomActionBar: "BottomActionBar",
  Button: "Button",
  Callout: "Callout",
  Card: "Card",
  Field: "Field",
  FieldError: "FieldError",
  FormScrollView: "FormScrollView",
  Toggle: "Toggle",
  Header: "Header",
  IconHero: "IconHero",
  Row: "Row",
}));

function makePorts(overrides: Partial<UsernameFormPorts> = {}): UsernameFormPorts {
  return {
    checkAvailability: vi.fn<UsernameFormPorts["checkAvailability"]>(() =>
      Promise.resolve({ status: "answered", available: true }),
    ),
    submit: vi.fn<UsernameFormPorts["submit"]>((username) =>
      Promise.resolve({ status: "saved", username }),
    ),
    readCurrentUsername: vi.fn<UsernameFormPorts["readCurrentUsername"]>(() =>
      Promise.resolve({ status: "read", username: null }),
    ),
    ...overrides,
  };
}

const onExit = vi.fn();
const onDone = vi.fn<(username: string) => void>();

function props(overrides: Partial<UsernameScreenProps> = {}): UsernameScreenProps {
  return {
    mode: "first",
    currentUsername: null,
    usernameChangeAvailableAt: null,
    identityScope: "wallet-a#session-1",
    ports: makePorts(),
    onDone,
    onExit,
    ...overrides,
  };
}

async function render(screenProps: UsernameScreenProps) {
  const renderer = createRoot({});
  await act(async () => renderer.render(<UsernameScreen {...screenProps} />));
  return renderer;
}

type Renderer = Awaited<ReturnType<typeof render>>;

const byId = (renderer: Renderer, testID: string): TestInstance | undefined =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const need = (renderer: Renderer, testID: string): TestInstance => {
  const found = byId(renderer, testID);
  if (found === undefined) throw new Error(`missing ${testID}`);
  return found;
};

const typeDraft = async (renderer: Renderer, text: string) => {
  await act(async () => need(renderer, "username-input").props.onChangeText(text));
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const HEADER_BACK = { type: "GO_BACK" };

// 页头返回 = 系统返回键（SIGLA-1696）：走导航栈，脏态被 usePreventRemove 拦下，干净直接出栈。
const pressHeaderBack = async () => {
  if (nav.blocked) await act(async () => nav.prevent?.({ data: { action: HEADER_BACK } }));
  else nav.popped += 1;
};

beforeEach(() => {
  vi.clearAllMocks();
  nav.blocked = false;
  nav.prevent = null;
  nav.popped = 0;
});

describe("UsernameScreen 离开确认（Q14）", () => {
  it("有草稿修改时返回弹确认：继续编辑留在本屏，放弃才退出", async () => {
    const renderer = await render(props());

    await typeDraft(renderer, "Alice");
    await pressHeaderBack();
    expect(byId(renderer, "username-discard-dialog")).toBeDefined();
    expect(onExit).not.toHaveBeenCalled();

    await act(async () => need(renderer, "username-keep-editing").props.onPress());
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();
    expect(need(renderer, "username-input").props.value).toBe("Alice");

    await pressHeaderBack();
    await act(async () => need(renderer, "username-discard-confirm").props.onPress());
    expect(nav.dispatch).toHaveBeenCalledExactlyOnceWith(HEADER_BACK);
    expect(onExit).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("Set up later 也走同一规则（脏态弹确认，干净直接退出）", async () => {
    const renderer = await render(props());

    await act(async () => need(renderer, "username-exit").props.onPress());
    expect(onExit).toHaveBeenCalledTimes(1);

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-exit").props.onPress());
    expect(byId(renderer, "username-discard-dialog")).toBeDefined();
    expect(onExit).toHaveBeenCalledTimes(1);

    act(() => renderer.unmount());
  });

  it("系统返回 / 手势被拦下时弹确认，放弃后 dispatch 原导航动作", async () => {
    const renderer = await render(props());
    await typeDraft(renderer, "Alice");
    expect(nav.blocked).toBe(true);

    const action = { type: "GO_BACK" };
    await act(async () => nav.prevent?.({ data: { action } }));
    expect(byId(renderer, "username-discard-dialog")).toBeDefined();

    await act(async () => need(renderer, "username-discard-confirm").props.onPress());
    expect(nav.dispatch).toHaveBeenCalledExactlyOnceWith(action);
    expect(onExit).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("身份失效后 commit 即强制离开：确认层消失、onExit 在 effect 中执行", async () => {
    const base = props({ identityScope: "wallet-a#session-1" });
    const renderer = await render(base);
    await typeDraft(renderer, "Alice");
    await pressHeaderBack();
    expect(byId(renderer, "username-discard-dialog")).toBeDefined();
    expect(onExit).not.toHaveBeenCalled();

    // 父级切钱包 / 会话失效：identityCurrent=false —— 旧确认层不能拦新身份；
    // 强制离开在身份失效已 commit 后的 effect 里导航，不需要再点返回。
    await act(async () => renderer.render(<UsernameScreen {...base} identityCurrent={false} />));
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();
    expect(onExit).toHaveBeenCalledTimes(1);

    act(() => renderer.unmount());
  });

  it("blocked true→false→true：旧确认层不复活，也不执行旧 onExit", async () => {
    const renderer = await render(props());

    await typeDraft(renderer, "Alice");
    await pressHeaderBack();
    expect(byId(renderer, "username-discard-dialog")).toBeDefined();

    // 清空草稿 = blocked false：待定返回 / 手动退出请求一并作废。
    await act(async () => need(renderer, "username-input").props.onClear());
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();

    // 重新变脏 = blocked true：旧确认层不得自行复活。
    await typeDraft(renderer, "Bob");
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();
    expect(onExit).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("保存成功后（父级 currentUsername 仍未更新）返回不弹未保存确认", async () => {
    const renderer = await render(props());

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");

    await pressHeaderBack();
    expect(nav.popped).toBe(1);
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();

    act(() => renderer.unmount());
  });

  it("确认层用原生 Modal 语义，且打开时底层表单退出 a11y 树", async () => {
    const renderer = await render(props());
    await typeDraft(renderer, "Alice");
    await pressHeaderBack();

    const modal = renderer.container.queryAll((element) => element.type === "Modal")[0];
    expect(modal).toBeDefined();
    expect(modal?.props.onRequestClose).toBeTypeOf("function");

    const dialog = need(renderer, "username-discard-dialog");
    expect(dialog.props.accessibilityViewIsModal).toBe(true);
    expect(dialog.props.onAccessibilityEscape).toBeTypeOf("function");

    const scrim = need(renderer, "username-discard-scrim");
    expect(scrim.props.accessible).toBe(false);
    expect(scrim.props.accessibilityElementsHidden).toBe(true);
    expect(scrim.props.importantForAccessibility).toBe("no");

    const content = need(renderer, "username-content");
    expect(content.props.accessibilityElementsHidden).toBe(true);
    expect(content.props.importantForAccessibility).toBe("no-hide-descendants");

    // Android 返回键 / VoiceOver 擦除 = 继续编辑，不替用户放弃。
    await act(async () => modal?.props.onRequestClose());
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();
    expect(onExit).not.toHaveBeenCalled();
    expect(need(renderer, "username-content").props.accessibilityElementsHidden).toBe(false);

    act(() => renderer.unmount());
  });

  it("同 scope 失效再恢复后，旧 saved 回包不导航、不落新会话", async () => {
    const pending = deferred<UsernameSubmitResult>();
    const base = props({
      ports: makePorts({
        submit: vi.fn<UsernameFormPorts["submit"]>().mockReturnValue(pending.promise),
      }),
    });
    const renderer = await render(base);

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());

    await act(async () => renderer.render(<UsernameScreen {...base} identityCurrent={false} />));
    await act(async () => renderer.render(<UsernameScreen {...base} identityCurrent={true} />));
    await act(async () => {
      pending.resolve({ status: "saved", username: "alice" });
      await pending.promise;
    });

    expect(onDone).not.toHaveBeenCalled();
    expect(byId(renderer, "username-submission")).toBeUndefined();

    act(() => renderer.unmount());
  });

  it("identityScope 变化由组件边界重挂表单：旧草稿 / 旧结果 / 旧确认层不带给新身份", async () => {
    const base = props({
      mode: "rename",
      currentUsername: "alice",
      ports: makePorts({
        submit: vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({ status: "unavailable" }),
      }),
      identityScope: "wallet-a#session-1",
    });
    const renderer = await render(base);

    await typeDraft(renderer, "alice2");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(byId(renderer, "username-submission")).toBeDefined();
    await pressHeaderBack();
    expect(byId(renderer, "username-discard-dialog")).toBeDefined();

    // 新身份（不同 scope + 不同当前名）——无需调用方 remember key，表单自身重挂。
    await act(async () =>
      renderer.render(
        <UsernameScreen {...base} identityScope="wallet-b#session-9" currentUsername="bob" />,
      ),
    );
    expect(need(renderer, "username-input").props.value).toBe("bob");
    expect(byId(renderer, "username-submission")).toBeUndefined();
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();
    expect(need(renderer, "username-current").props.value).toBe("@bob");

    act(() => renderer.unmount());
  });
});
