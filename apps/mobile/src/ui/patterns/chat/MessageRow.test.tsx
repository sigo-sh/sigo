// 统一聊天界面一条消息（ADR-0365 §4）：墓碑 / 待审占位 / 状态行 / 表情条 / 长按菜单入口只按 `ChatMessageView`
// 与来源算好的 actions 渲染，界面不判权限。承原 `DmBubble.test` 的消息层覆盖。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { ChatAction, ChatMessageView } from "./chatTypes";
import { MessageRow } from "./MessageRow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/core", () => ({ msg: (descriptor: unknown) => descriptor }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id?: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? "");
  return { useLingui: () => ({ _: translate, t: translate, i18n: { _: translate } }) };
});
vi.mock("../../infra/swipe-actions/SwipeActions", () => ({
  SwipeActions: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../primitives/button/Button", () => ({
  Button: ({ children, ...props }: { children: ReactNode }) =>
    createElement("Button", props, createElement("Text", null, children)),
}));

function message(overrides: Partial<ChatMessageView> = {}): ChatMessageView {
  return {
    id: "m1",
    seq: 1,
    author: { kind: "human", id: "u2" },
    content: [
      {
        type: "text",
        text: [{ kind: "paragraph", inlines: [{ kind: "text", text: "hi" }] }],
      },
    ],
    replyTo: null,
    reactions: [],
    status: "sent",
    statusReason: null,
    edited: false,
    removed: null,
    underReview: null,
    createdAt: "2026-11-08T00:00:00.000Z",
    ...overrides,
  };
}

function render(
  input: ChatMessageView,
  actions: readonly ChatAction[] = [],
  handlers: {
    onAction?: (action: ChatAction) => void;
    onReact?: (emoji: string) => void;
    onOpenEntity?: (entity: import("./chatTypes").Entity) => void;
    isEntityOpenable?: (entity: import("./chatTypes").Entity) => boolean;
  } = {},
) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const onAction = vi.fn(handlers.onAction);
  const onReact = vi.fn(handlers.onReact);
  act(() =>
    renderer.render(
      <MessageRow
        message={input}
        mine={input.author.id === "u1"}
        actions={actions}
        onAction={onAction}
        onReact={onReact}
        onOpenActions={actions.length === 0 ? undefined : vi.fn()}
        {...(handlers.onOpenEntity === undefined ? {} : { onOpenEntity: handlers.onOpenEntity })}
        {...(handlers.isEntityOpenable === undefined
          ? {}
          : { isEntityOpenable: handlers.isEntityOpenable })}
      />,
    ),
  );
  return { renderer, onAction, onReact };
}

const byTestID = (renderer: ReturnType<typeof createRoot>, testID: string): TestInstance[] =>
  renderer.container.queryAll((element) => element.props?.["testID"] === testID);

describe("MessageRow", () => {
  it("正文画进气泡；自己的靠右", () => {
    const { renderer } = render(message({ author: { kind: "human", id: "u1" } }));
    expect(byTestID(renderer, "chat-bubble")).toHaveLength(1);
    expect(byTestID(renderer, "chat-rich-text")).toHaveLength(1);
    expect(byTestID(renderer, "chat-message-m1")[0]!.props["className"]).toContain("items-end");
  });

  it("币种标签：市场清单解析不到时是普通文字，不是按钮（SIG-251）", () => {
    const text = "watch $FAKE";
    const body = message({
      content: [
        {
          type: "text",
          text: [
            {
              kind: "paragraph",
              inlines: [
                { kind: "text", text: "watch " },
                {
                  kind: "entity",
                  text: "$FAKE",
                  entity: { kind: "cashtag", start: 6, end: 11, symbol: "FAKE" },
                },
              ],
            },
          ],
        },
      ],
    });
    const onOpenEntity = vi.fn();
    const { renderer } = render(body, [], {
      onOpenEntity,
      isEntityOpenable: (entity) => entity.kind !== "cashtag",
    });
    expect(
      byTestID(renderer, "chat-entity-cashtag")[0]!.props["accessibilityRole"],
    ).toBeUndefined();
    expect(byTestID(renderer, "chat-entity-cashtag")[0]!.props["onPress"]).toBeUndefined();
    expect(onOpenEntity).not.toHaveBeenCalled();
  });

  it("墓碑：撤回 / 处置只画墓碑文案，不画正文与表情", () => {
    const { renderer } = render(message({ removed: "author", content: [], reactions: [] }));
    expect(byTestID(renderer, "chat-message-removed")).toHaveLength(1);
    expect(byTestID(renderer, "chat-bubble")).toHaveLength(0);
  });

  it("别人待审：画占位文案，不画原文", () => {
    const { renderer } = render(message({ underReview: "hidden", content: [] }));
    expect(byTestID(renderer, "chat-rich-text")).toHaveLength(0);
    expect(
      renderer.container.queryAll((element) =>
        String(element.props?.["children"] ?? "").includes("under review"),
      ),
    ).not.toHaveLength(0);
  });

  it("发送失败：状态行给重试，点了走 retry 动作", () => {
    const { renderer, onAction } = render(message({ status: "failed" }), ["retry"]);
    const retry = byTestID(renderer, "chat-message-retry")[0]!;
    act(() => (retry.props["onPress"] as () => void)());
    expect(onAction).toHaveBeenCalledWith("retry");
  });

  it("未送达（拒绝态）：按来源文案画 Not delivered，不画重试", () => {
    const { renderer } = render(message({ status: "rejected" }), []);
    expect(byTestID(renderer, "chat-message-rejected")).toHaveLength(1);
    expect(byTestID(renderer, "chat-message-retry")).toHaveLength(0);
  });

  it("表情条：点一个交回 onReact；不能回应时只展示", () => {
    const reactions = [{ emoji: "👍", count: 2, mine: false }];
    const { renderer, onReact } = render(message({ reactions }), ["react"]);
    act(() => (byTestID(renderer, "chat-reaction-👍")[0]!.props["onPress"] as () => void)());
    expect(onReact).toHaveBeenCalledWith("👍");

    const readOnly = render(message({ reactions }), []).renderer;
    expect(byTestID(readOnly, "chat-reaction-👍")[0]!.props["disabled"]).toBe(true);
  });

  it("长按：只按 actions 决定有没有菜单入口", () => {
    const menu = render(message(), ["reply"]).renderer;
    const pressable = menu.container.queryAll(
      (element) => element.props?.["accessibilityLabel"] === "Message actions",
    );
    expect(pressable).toHaveLength(1);

    const none = render(message(), []).renderer;
    expect(
      none.container.queryAll(
        (element) => element.props?.["accessibilityLabel"] === "Message actions",
      ),
    ).toHaveLength(0);
  });
});
