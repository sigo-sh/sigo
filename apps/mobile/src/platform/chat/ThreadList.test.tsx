// 线程列表的挂载时机与落点（SIGLA-1899）：同步中没内容是骨架；副本一到按阅读锚点挂上；推送目标经 initialScrollIndex
// 落位，不在副本里时同步前不挂（不先落副本再跳），同步后找不到就往前翻；未读分界只认同步回来的。
// FlashList 是假件：只断言挂了没、带了哪些初始滚动参数（真实滚动归 verify-mobile）。
import { act, createElement, type ReactNode, type Ref } from "react";
import type { UIMessage } from "ai";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  useMessageFocus,
  type BotChat,
  type BotMessageFocus,
  type BotVisibility,
} from "@sigla/bot";
import {
  botUnreadRule,
  messageCreatedAtOf,
  requestMessageFocus,
  settleMessageFocus,
} from "@sigla/bot/shell";

import type { ThreadScrollRequest } from "./thread/threadScroll";
import { ThreadList } from "./ThreadList";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ scrollToIndex: vi.fn() }));

vi.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id?: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? "");
  return {
    Trans: ({ message }: { message?: string }) => message ?? null,
    useLingui: () => ({ _: translate, t: translate, i18n: { _: translate, locale: "en-US" } }),
  };
});
vi.mock("../../ui", () => ({
  Button: "Button",
  Spinner: "Spinner",
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children?: ReactNode }) =>
    createElement("SkeletonBlocks", null, children),
  FlashList: function FlashList(props: {
    data: readonly UIMessage[];
    renderItem: (info: { item: UIMessage }) => ReactNode;
    onLoad?: () => void;
    ref?: Ref<unknown>;
  }) {
    const { ref } = props;
    const scrollToEnd = vi.fn();
    // 列表句柄：每条 100 高，首条前 94（栏 90 + 4）；scrollToEnd 给贴底揭开断言（SIGLA-1675）
    const handle = {
      getFirstVisibleIndex: () => 0,
      getLayout: (index: number) => ({ y: index * 100, height: 100 }),
      getFirstItemOffset: () => 94,
      scrollToEnd,
      scrollToIndex: mocks.scrollToIndex,
    };
    if (ref !== undefined && ref !== null && typeof ref !== "function") ref.current = handle;
    return createElement(
      "FlashList",
      { ...props, ref: undefined, renderItem: undefined, scrollToEnd },
      props.data.map((item) => createElement("Item", { key: item.id }, props.renderItem({ item }))),
    );
  },
}));

const msg = (id: string, role: UIMessage["role"] = "assistant", createdAt?: string): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text: id }],
  ...(createdAt === undefined ? {} : { metadata: { createdAt } }),
});

function chatOf(overrides: Partial<BotChat> = {}): BotChat {
  return {
    syncState: "synced",
    messages: [],
    isEmpty: false,
    hasOlder: false,
    loadingOlder: false,
    loadOlder: vi.fn(),
    readBoundary: null,
    readingAnchor: null,
    saveReadingAnchor: vi.fn(),
    ready: true,
    send: vi.fn(),
    react: vi.fn(async () => null),
    edit: vi.fn(async () => null),
    remove: vi.fn(async () => null),
    stop: vi.fn(),
    busy: false,
    rejectReason: null,
    failed: false,
    disconnected: false,
    reconnect: vi.fn(),
    thread: {},
    ...overrides,
  };
}

const screenListeners = new Set<(visible: boolean) => void>();
const screen: BotVisibility = {
  isVisible: () => true,
  subscribe: (listener) => {
    screenListeners.add(listener);
    return () => screenListeners.delete(listener);
  },
};

function render(
  chat: BotChat,
  focus: BotMessageFocus | null = null,
  scrollTo: ThreadScrollRequest | null = null,
) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const draw = (
    next: BotChat,
    nextFocus: BotMessageFocus | null,
    nextScrollTo: ThreadScrollRequest | null = scrollTo,
  ) =>
    act(() =>
      renderer.render(
        <ThreadList
          thread={next}
          focus={nextFocus}
          unreadRule={botUnreadRule}
          screen={screen}
          insetTop={90}
          insetBottom={100}
          scrollTo={nextScrollTo}
          renderMessage={(message) => createElement("Message", { id: message.id })}
          createdAtOf={(message) => messageCreatedAtOf(message.metadata)}
          itemTypeOf={(message) => (message.role === "user" ? "user" : "assistant")}
          tail={null}
        />,
      ),
    );
  draw(chat, focus);
  return { container: renderer.container, rerender: draw };
}

const list = (container: TestInstance) =>
  container.queryAll((node) => node.type === "FlashList")[0];
const skeleton = (container: TestInstance) =>
  container.queryAll((node) => node.props["testID"] === "bot-thread-skeleton");

beforeEach(() => vi.clearAllMocks());

describe("ThreadList · 挂载时机", () => {
  it("同步中还没有内容 → 骨架，不挂列表", () => {
    const { container } = render(chatOf({ syncState: "syncing" }));
    expect(skeleton(container)).toHaveLength(1);
    expect(list(container)).toBeUndefined();
  });

  it("副本一到就挂上：按阅读锚点给初始下标与 viewOffset（栏高 + 锚点偏移，取负）", () => {
    const { container } = render(
      chatOf({
        syncState: "syncing",
        messages: [msg("a"), msg("b"), msg("c")],
        readingAnchor: { messageId: "b", offset: 20 },
      }),
    );
    const props = list(container)!.props;
    expect(props["initialScrollIndex"]).toBe(1);
    expect(props["initialScrollIndexParams"]).toEqual({ viewOffset: -110 });
    // 揭开前骨架顶着（列表透明在测量）
    expect(skeleton(container)).toHaveLength(1);
  });

  it("贴底不给初始下标，交给 startRenderingFromBottom；异质行分回收池", () => {
    const { container } = render(chatOf({ messages: [msg("a"), msg("b")] }));
    const props = list(container)!.props;
    expect(props["initialScrollIndex"]).toBeUndefined();
    expect(props["maintainVisibleContentPosition"]).toMatchObject({
      startRenderingFromBottom: true,
    });
    expect(props["getItemType"]?.(msg("a", "user"))).toBe("user");
    expect(props["getItemType"]?.(msg("b"))).toBe("assistant");
  });

  it("贴底：挂 onContentSizeChange，量高稳定后揭开（末条停在 composer 上方）", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout", "Date"] });
    try {
      const { container } = render(chatOf({ messages: [msg("a"), msg("b")] }));
      const props = list(container)!.props;
      expect(typeof props["onContentSizeChange"]).toBe("function");
      act(() => {
        (props["onContentSizeChange"] as (w: number, h: number) => void)(390, 800);
        (props["onLoad"] as () => void)();
      });
      act(() => {
        vi.advanceTimersToNextFrame();
        vi.advanceTimersToNextFrame();
        vi.advanceTimersToNextFrame();
        vi.advanceTimersToNextFrame();
        vi.advanceTimersToNextFrame();
      });
      expect(skeleton(container)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("挂上之后初始下标冻结：后来的消息 / 锚点变化不改它", () => {
    const first = chatOf({
      messages: [msg("a"), msg("b")],
      readingAnchor: { messageId: "a", offset: 0 },
    });
    const { container, rerender } = render(first);
    rerender({ ...first, messages: [msg("z"), msg("a"), msg("b")], readingAnchor: null }, null);
    expect(list(container)!.props["initialScrollIndex"]).toBe(0);
  });
});

/** 真定位 store 里本 bot 还挂着的定位（经 `useMessageFocus` 读，与线程屏同一读口）。 */
function pendingFocus(botId: string): BotMessageFocus | null {
  let pending: BotMessageFocus | null = null;
  function Probe() {
    pending = useMessageFocus(botId);
    return null;
  }
  const root = createRoot();
  act(() => root.render(createElement(Probe)));
  act(() => root.unmount());
  return pending;
}

describe("ThreadList · 推送定位（SIGLA-1663）", () => {
  const focus: BotMessageFocus = { botId: "bot", messageId: "c" };
  // 推送点开 = 真 store 里挂一次定位；列表处理完应把这一次清掉。
  beforeEach(() => requestMessageFocus(focus));
  afterEach(() => settleMessageFocus(focus));

  it("目标在已载入的消息里 → 优先于阅读锚点落到它，栏下沿对齐；处理完清掉定位", () => {
    const { container } = render(
      chatOf({
        messages: [msg("a"), msg("b"), msg("c")],
        readingAnchor: { messageId: "a", offset: 0 },
      }),
      focus,
    );
    const props = list(container)!.props;
    expect(props["initialScrollIndex"]).toBe(2);
    expect(props["initialScrollIndexParams"]).toEqual({ viewOffset: -90 });
    expect(pendingFocus("bot")).toBeNull();
  });

  it("副本里没有目标 → 同步前不挂列表（不先落副本再跳），同步后到了就落", () => {
    const syncing = chatOf({ syncState: "syncing", messages: [msg("a")] });
    const { container, rerender } = render(syncing, focus);
    expect(list(container)).toBeUndefined();
    expect(skeleton(container)).toHaveLength(1);
    rerender(chatOf({ messages: [msg("a"), msg("b"), msg("c")] }), focus);
    expect(list(container)!.props["initialScrollIndex"]).toBe(2);
  });

  it("同步后仍找不到、还有更早的 → 往前翻，骨架顶着", () => {
    const chat = chatOf({ messages: [msg("a")], hasOlder: true });
    const { container } = render(chat, focus);
    expect(chat.loadOlder).toHaveBeenCalled();
    expect(list(container)).toBeUndefined();
    expect(pendingFocus("bot")).toBe(focus);
  });

  it("翻完也没有 → 降级贴底并清掉定位", () => {
    const { container } = render(chatOf({ messages: [msg("a")] }), focus);
    expect(list(container)!.props["initialScrollIndex"]).toBeUndefined();
    expect(pendingFocus("bot")).toBeNull();
  });
});

/** 走完贴底揭开（onContentSizeChange + onLoad + 几帧）：跳转请求只在揭开后消费。 */
function settle(container: ReturnType<typeof render>["container"]) {
  const props = list(container)!.props;
  act(() => {
    (props["onContentSizeChange"] as (w: number, h: number) => void)(390, 800);
    (props["onLoad"] as () => void)();
  });
  act(() => {
    for (let frame = 0; frame < 5; frame += 1) vi.advanceTimersToNextFrame();
  });
}

describe("ThreadList · 置顶跳转（SIGLA-2292）", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout", "Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("揭开前的跳转请求先挂着，揭开后才滚（推送深链不被贴底盖掉，SIGLA-2293）", () => {
    const chat = chatOf({ messages: [msg("a"), msg("b"), msg("c")] });
    const { container } = render(chat, null, { id: "b", nonce: 1 });
    expect(mocks.scrollToIndex).not.toHaveBeenCalled();
    settle(container);
    expect(mocks.scrollToIndex).toHaveBeenCalledTimes(1);
  });

  it("滚走后再点同一条（同 id、nonce 递增）仍滚过去", () => {
    const chat = chatOf({ messages: [msg("a"), msg("b"), msg("c")] });
    const { container, rerender } = render(chat, null, { id: "b", nonce: 1 });
    settle(container);
    expect(mocks.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(mocks.scrollToIndex).toHaveBeenLastCalledWith({
      index: 1,
      animated: true,
      viewOffset: -90,
    });
    // 用户手动滚走，再点同一个置顶：id 相同、nonce 变了 ⇒ 必须再滚一次。
    rerender(chat, null, { id: "b", nonce: 2 });
    expect(mocks.scrollToIndex).toHaveBeenCalledTimes(2);
    expect(mocks.scrollToIndex).toHaveBeenLastCalledWith({
      index: 1,
      animated: true,
      viewOffset: -90,
    });
  });
});

describe("ThreadList · 未读分界", () => {
  const messages = [
    msg("u1", "user", "2026-11-01T00:00:00Z"),
    msg("a1", "assistant", "2026-11-01T00:00:01Z"),
    msg("a2", "assistant", "2026-11-01T00:10:00Z"),
  ];

  it("已同步：分界线画在分界时刻之后的第一条 bot 产出前", () => {
    const { container } = render(chatOf({ messages, readBoundary: "2026-11-01T00:05:00Z" }));
    const items = container.queryAll((node) => node.type === "Item");
    const withDivider = items.filter(
      (item) => item.queryAll((node) => node.props["testID"] === "bot-unread-divider").length > 0,
    );
    expect(withDivider).toHaveLength(1);
    expect(withDivider[0]!.queryAll((node) => node.type === "Message")[0]!.props["id"]).toBe("a2");
  });

  it("同步前（只有副本）不画分界：副本从不判未读", () => {
    const { container } = render(
      chatOf({ syncState: "syncing", messages, readBoundary: "2026-11-01T00:05:00Z" }),
    );
    expect(
      container.queryAll((node) => node.props["testID"] === "bot-unread-divider"),
    ).toHaveLength(0);
  });
});

describe("ThreadList · 时间分隔", () => {
  it("换日标 Today + 时刻，同一天隔开一小时只留时刻，没时间的不标", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 12, 0));
    try {
      const { container } = render(
        chatOf({
          messages: [
            msg("a", "assistant", new Date(2026, 10, 5, 8, 0).toISOString()),
            msg("b", "user", new Date(2026, 10, 5, 8, 5).toISOString()),
            msg("c", "user", new Date(2026, 10, 5, 10, 12).toISOString()),
            msg("old", "user"),
          ],
        }),
      );
      const marks = container.queryAll((node) => node.props["testID"] === "bot-time-mark");
      expect(marks.map((node) => node.props["children"])).toEqual(["Today 08:00", "10:12"]);
      const items = container.queryAll((node) => node.type === "Item");
      expect(items[1]!.queryAll((node) => node.props["testID"] === "bot-time-mark")).toHaveLength(
        0,
      );
      expect(items[3]!.queryAll((node) => node.props["testID"] === "bot-time-mark")).toHaveLength(
        0,
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ThreadList · 阅读锚点", () => {
  const scrollTo = (container: TestInstance, scrollY: number) =>
    act(() =>
      (list(container)!.props["onScroll"] as (event: unknown) => void)({
        nativeEvent: {
          contentOffset: { y: scrollY },
          layoutMeasurement: { height: 300 },
          contentSize: { height: 94 + 400 + 120 },
        },
      }),
    );
  const blur = () => act(() => screenListeners.forEach((listener) => listener(false)));

  it("揭开后滚到中间、离屏 → 存栏下沿第一条与偏移；揭开前的滚动不算", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout", "Date"] });
    try {
      const chat = chatOf({ messages: [msg("a"), msg("b"), msg("c"), msg("d")] });
      const { container } = render(chat);
      scrollTo(container, 110);
      blur();
      expect(chat.saveReadingAnchor).not.toHaveBeenCalled();
      // 揭开（兜底计时 + reveal 后再等两帧 setSettled）
      act(() => {
        vi.advanceTimersByTime(1_000);
        vi.advanceTimersToNextFrame();
        vi.advanceTimersToNextFrame();
      });
      scrollTo(container, 110);
      blur();
      expect(chat.saveReadingAnchor).toHaveBeenLastCalledWith({ messageId: "b", offset: -6 });
      // 滚回底部 → 存 null（下次贴底）
      scrollTo(container, 314);
      blur();
      expect(chat.saveReadingAnchor).toHaveBeenLastCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });
});
