// 设名 / 改名屏（SIGLA-1632）：两种模式的文案与信息、输入与提交接线、服务端时间展示、
// 失败 / 未确认 / 会话失效提示、离开确认（Q14）与身份切换重挂。
// 异步竞态细节由 `useUsernameForm.test.tsx` 覆盖，这里守屏幕层的接线与文案。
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

const NEXT_CHANGE = "2026-11-05T08:00:00.000Z";
const NEXT_CHANGE_TIME = "2026-11-05 08:00";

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

/** 递归拼接任意节点的字符串子节点（ui 原语在测试里是字符串宿主，文案直接落在 children）。 */
function flatten(node: unknown): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (node === null || node === undefined) return "";
  if (Array.isArray(node)) return node.map(flatten).join("");
  return flatten((node as { children?: unknown }).children);
}

const textOf = (node: TestInstance): string => flatten(node.children);
const screenText = (renderer: Renderer): string => flatten(renderer.container.children);

/** 在（未渲染进树的）React 元素子树里按 testID 找元素（Callout 的 footer 槽）。 */
function elementByTestID(
  node: unknown,
  testID: string,
): { props: Record<string, unknown> } | undefined {
  if (node === null || node === undefined || typeof node !== "object") return undefined;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = elementByTestID(child, testID);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  const element = node as { props?: Record<string, unknown> };
  if (element.props?.testID === testID) return element as { props: Record<string, unknown> };
  return elementByTestID(element.props?.children, testID);
}

const pressElement = (element: { props: Record<string, unknown> }) => {
  const onPress = element.props.onPress;
  if (typeof onPress !== "function") throw new Error("element is not pressable");
  (onPress as () => void)();
};

/** 必得某个 footer 里的元素（缺失即测试失败，不用非空断言）。 */
function needElement(node: unknown, testID: string): { props: Record<string, unknown> } {
  const found = elementByTestID(node, testID);
  if (found === undefined) throw new Error(`missing element ${testID}`);
  return found;
}

const typeDraft = async (renderer: Renderer, text: string) => {
  await act(async () => need(renderer, "username-input").props.onChangeText(text));
};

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

describe("UsernameScreen 首次设名", () => {
  it("空输入不可提交；填合法名字后可提交，并明确小写归一", async () => {
    const renderer = await render(props());

    expect(need(renderer, "username-submit").props.disabled).toBe(true);
    await typeDraft(renderer, "Alice");
    expect(need(renderer, "username-input").props.value).toBe("Alice");
    expect(need(renderer, "username-submit").props.disabled).toBe(false);
    expect(textOf(need(renderer, "username-normalized"))).toContain("@alice");

    act(() => renderer.unmount());
  });

  it("格式不合规给出 3–20 字母数字提示并禁用提交", async () => {
    const renderer = await render(props());

    await typeDraft(renderer, "ab");
    expect(textOf(need(renderer, "username-validation"))).toContain("3");
    expect(textOf(need(renderer, "username-validation"))).toContain("20");
    expect(need(renderer, "username-submit").props.disabled).toBe(true);

    act(() => renderer.unmount());
  });

  it("失焦查占用；不可用（含保留名）只提示并禁用提交，不说被别人抢走", async () => {
    const ports = makePorts({
      checkAvailability: vi
        .fn<UsernameFormPorts["checkAvailability"]>()
        .mockResolvedValue({ status: "answered", available: false }),
    });
    const renderer = await render(props({ ports }));

    await typeDraft(renderer, "alice");
    await act(async () => need(renderer, "username-input").props.onBlur());
    expect(ports.checkAvailability).toHaveBeenCalledExactlyOnceWith("alice");
    expect(textOf(need(renderer, "username-availability"))).toContain("unavailable");
    expect(textOf(need(renderer, "username-availability"))).not.toContain("taken");
    expect(need(renderer, "username-submit").props.disabled).toBe(true);
    expect(screenText(renderer)).toContain("doesn’t reserve the name");
    // 异步查询结果对读屏播报（iOS VoiceOver 走 announceForAccessibility）。
    expect(announce).toHaveBeenCalledWith(expect.stringContaining("unavailable"));

    act(() => renderer.unmount());
  });

  it("提交成功把服务端归一的用户名交给 onDone；在途时按钮 loading", async () => {
    let resolveSubmit: (result: UsernameSubmitResult) => void = () => undefined;
    const submit = vi.fn<UsernameFormPorts["submit"]>(
      () =>
        new Promise<UsernameSubmitResult>((resolve) => {
          resolveSubmit = resolve;
        }),
    );
    const renderer = await render(props({ ports: makePorts({ submit }) }));

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(submit).toHaveBeenCalledExactlyOnceWith("alice");
    expect(need(renderer, "username-submit").props.loading).toBe(true);

    await act(async () => resolveSubmit({ status: "saved", username: "alice" }));
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");

    act(() => renderer.unmount());
  });

  it("干净退出（返回或 Set up later）不弹确认、不创建写请求", async () => {
    const ports = makePorts();
    const renderer = await render(props({ ports }));

    await pressHeaderBack();
    expect(nav.popped).toBe(1);
    await act(async () => need(renderer, "username-exit").props.onPress());
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();
    expect(ports.submit).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("提交不可用：错误只说不不可用，先前的 Available 提示被清掉，草稿不丢", async () => {
    const ports = makePorts({
      checkAvailability: vi
        .fn<UsernameFormPorts["checkAvailability"]>()
        .mockResolvedValue({ status: "answered", available: true }),
      submit: vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({ status: "unavailable" }),
    });
    const renderer = await render(props({ ports }));

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-input").props.onBlur());
    expect(textOf(need(renderer, "username-availability"))).toContain("Available right now");

    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(textOf(need(renderer, "username-submission"))).toContain("unavailable");
    expect(textOf(need(renderer, "username-submission"))).not.toContain("just taken");
    expect(screenText(renderer)).not.toContain("Available right now");
    expect(need(renderer, "username-input").props.value).toBe("Alice");

    act(() => renderer.unmount());
  });

  it("设名步骤：公开开关默认开，提交不带选项；关掉后提交带 showTradingStats:false", async () => {
    const ports = makePorts();
    const renderer = await render(props({ ports }));
    expect(need(renderer, "username-show-stats-toggle").props.on).toBe(true);

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(ports.submit).toHaveBeenCalledExactlyOnceWith("alice");
    act(() => renderer.unmount());

    const offPorts = makePorts();
    const off = await render(props({ ports: offPorts }));
    await act(async () => need(off, "username-show-stats-toggle").props.onChange(false));
    await typeDraft(off, "Alice");
    await act(async () => need(off, "username-submit").props.onPress());
    expect(offPorts.submit).toHaveBeenCalledExactlyOnceWith("alice", { showTradingStats: false });
    act(() => off.unmount());
  });

  it("响应丢失：核对读失败停在未确认态，Check again 回读资料后才确认成功", async () => {
    const ports = makePorts({
      submit: vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({ status: "unconfirmed" }),
      readCurrentUsername: vi
        .fn<UsernameFormPorts["readCurrentUsername"]>()
        .mockResolvedValueOnce({ status: "failed" })
        .mockResolvedValue({ status: "read", username: "alice" }),
    });
    const renderer = await render(props({ ports }));

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    const notice = need(renderer, "username-submission");
    expect(textOf(notice)).toContain("@alice");
    expect(textOf(notice)).toContain("may still have been saved");
    expect(textOf(notice)).not.toContain("wasn’t saved");
    expect(onDone).not.toHaveBeenCalled();
    // 未确认结果同样播报给读屏。
    expect(announce).toHaveBeenCalledWith(expect.stringContaining("couldn’t confirm"));

    await act(async () => pressElement(needElement(notice.props.footer, "username-check-status")));
    expect(ports.readCurrentUsername).toHaveBeenCalledTimes(2);
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");

    act(() => renderer.unmount());
  });

  it("未确认时编辑草稿不清告警；同名重试只发原候选", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValueOnce({ status: "unconfirmed" })
      .mockReturnValue(new Promise<UsernameSubmitResult>(() => undefined));
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockResolvedValue({ status: "read", username: null });
    const ports = makePorts({ submit, readCurrentUsername });
    const renderer = await render(props({ ports }));

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    const notice = need(renderer, "username-submission");
    expect(textOf(notice)).toContain("@alice");

    await typeDraft(renderer, "bob");
    expect(byId(renderer, "username-submission")).toBeDefined();
    expect(textOf(need(renderer, "username-submission"))).toContain("@alice");
    expect(need(renderer, "username-submit").props.disabled).toBe(true);

    await act(async () =>
      pressElement(
        needElement(need(renderer, "username-submission").props.footer, "username-retry-same"),
      ),
    );
    expect(submit).toHaveBeenLastCalledWith("alice");

    act(() => renderer.unmount());
  });

  it("核对 401 给重新登录提示，不再提供 Check again", async () => {
    const ports = makePorts({
      submit: vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({ status: "unconfirmed" }),
      readCurrentUsername: vi
        .fn<UsernameFormPorts["readCurrentUsername"]>()
        .mockResolvedValue({ status: "sessionExpired" }),
    });
    const renderer = await render(props({ ports }));

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(textOf(need(renderer, "username-submission"))).toContain("Settings");
    expect(
      elementByTestID(need(renderer, "username-submission").props.footer, "username-check-status"),
    ).toBeUndefined();

    act(() => renderer.unmount());
  });

  it("提交 401 按 1631 的边界提示重新登录", async () => {
    const ports = makePorts({
      submit: vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({ status: "sessionExpired" }),
    });
    const renderer = await render(props({ ports }));

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(textOf(need(renderer, "username-submission"))).toContain("Settings");

    act(() => renderer.unmount());
  });

  it("429 用 Plural：1 second / 45 seconds；缺值说稍后重试、不猜配额", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValueOnce({ status: "rateLimited", retryAfterSeconds: 1 })
      .mockResolvedValueOnce({ status: "rateLimited", retryAfterSeconds: 45 })
      .mockResolvedValueOnce({ status: "rateLimited" });
    const renderer = await render(props({ ports: makePorts({ submit }) }));

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(textOf(need(renderer, "username-submission"))).toContain("1 second");
    expect(textOf(need(renderer, "username-submission"))).not.toContain("1 seconds");

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(textOf(need(renderer, "username-submission"))).toContain("45 seconds");

    await typeDraft(renderer, "Alice");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(textOf(need(renderer, "username-submission"))).toContain("later");
    expect(textOf(need(renderer, "username-submission"))).not.toContain("minute");

    act(() => renderer.unmount());
  });

  it("A 不可用后再查 B 也不可用：读屏播报第二次（去重 key 带候选）", async () => {
    const ports = makePorts({
      checkAvailability: vi
        .fn<UsernameFormPorts["checkAvailability"]>()
        .mockResolvedValue({ status: "answered", available: false }),
    });
    const renderer = await render(props({ ports }));

    await typeDraft(renderer, "alice");
    await act(async () => need(renderer, "username-input").props.onBlur());
    await typeDraft(renderer, "bob");
    await act(async () => need(renderer, "username-input").props.onBlur());

    const unavailableAnnouncements = announce.mock.calls.filter((call) =>
      String(call[0]).includes("unavailable"),
    );
    expect(unavailableAnnouncements).toHaveLength(2);

    act(() => renderer.unmount());
  });
});

describe("UsernameScreen 独立改名", () => {
  it("展示当前用户名、完整服务端时间、14 天冷却与旧名 30 天保留", async () => {
    const renderer = await render(
      props({ mode: "rename", currentUsername: "alice", usernameChangeAvailableAt: NEXT_CHANGE }),
    );

    expect(need(renderer, "username-current").props.value).toBe("@alice");
    // 初值就是当前名：未改动 → 提交禁用、有「已是当前名」说明。
    expect(need(renderer, "username-input").props.value).toBe("alice");
    expect(need(renderer, "username-submit").props.disabled).toBe(true);
    expect(textOf(need(renderer, "username-unchanged"))).toContain("already your username");
    // 服务端时间用完整日期 + 时间，且用中性表述（不按本机时钟推断资格）。
    expect(textOf(need(renderer, "username-cooldown"))).toContain(NEXT_CHANGE_TIME);
    expect(textOf(need(renderer, "username-cooldown"))).toContain("Server-recorded");
    expect(screenText(renderer)).toContain("14 days");
    expect(screenText(renderer)).toContain("30 days");
    expect(screenText(renderer)).not.toContain("Set up later");

    // 改名挂载时草稿 = 当前名：无改动直接返回，不弹放弃确认。
    await pressHeaderBack();
    expect(nav.popped).toBe(1);
    expect(byId(renderer, "username-discard-dialog")).toBeUndefined();

    act(() => renderer.unmount());
  });

  it("不按本机时钟预判资格：服务端时间在未来也允许尝试提交", async () => {
    const renderer = await render(
      props({ mode: "rename", currentUsername: "alice", usernameChangeAvailableAt: NEXT_CHANGE }),
    );

    await typeDraft(renderer, "alice2");
    expect(need(renderer, "username-submit").props.disabled).toBe(false);

    act(() => renderer.unmount());
  });

  it("冷却错误展示服务端 retryAt，不改草稿、不新增首改宽限", async () => {
    const ports = makePorts({
      submit: vi
        .fn<UsernameFormPorts["submit"]>()
        .mockResolvedValue({ status: "cooldown", retryAt: NEXT_CHANGE }),
    });
    const renderer = await render(props({ mode: "rename", currentUsername: "alice", ports }));

    await typeDraft(renderer, "alice2");
    await act(async () => need(renderer, "username-submit").props.onPress());
    expect(textOf(need(renderer, "username-submission"))).toContain(NEXT_CHANGE_TIME);
    expect(textOf(need(renderer, "username-submission"))).toContain("Server-recorded");
    expect(need(renderer, "username-input").props.value).toBe("alice2");

    act(() => renderer.unmount());
  });

  it("同名（含大小写）不查占用、不可提交，也不发写请求", async () => {
    const ports = makePorts();
    const renderer = await render(props({ mode: "rename", currentUsername: "alice", ports }));

    await typeDraft(renderer, "ALICE");
    await act(async () => need(renderer, "username-input").props.onBlur());
    expect(ports.checkAvailability).not.toHaveBeenCalled();
    expect(byId(renderer, "username-availability")).toBeUndefined();
    expect(textOf(need(renderer, "username-unchanged"))).toContain("already your username");
    expect(need(renderer, "username-submit").props.disabled).toBe(true);

    act(() => renderer.unmount());
    expect(ports.submit).not.toHaveBeenCalled();
  });
});
