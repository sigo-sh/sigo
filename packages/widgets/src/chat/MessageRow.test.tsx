// 统一消息行（ADR-0365 §4，SIG-243）：只按 `ChatMessageView` + 来源算好的 `actions` 渲染——
// 内容块顺序、entity 点开、墓碑、审核占位、失败重试、未送达、菜单入口随 actions 出没、卡片走 `CardSlot` 注册表。
import type { ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { richTextFromPlain, type ChatMessageView } from "@sigla/chat-kernel";

import { ChatCardRegistryProvider } from "./CardSlot";
import { MessageRow, type MessageRowProps } from "./MessageRow";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function message(overrides: Partial<ChatMessageView> = {}): ChatMessageView {
  return {
    id: "m1",
    seq: 1,
    author: { kind: "human", id: "u1" },
    content: [{ type: "text", text: richTextFromPlain("gm") }],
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

function view(
  props: Partial<MessageRowProps> & { message: ChatMessageView },
  wrap?: (node: ReactNode) => ReactNode,
) {
  const row = (
    <MessageRow
      mine
      actions={[]}
      quickReactions={["👍"]}
      onAction={vi.fn()}
      onReact={vi.fn()}
      {...props}
    />
  );
  return render(<I18nProvider i18n={i18n}>{wrap === undefined ? row : wrap(row)}</I18nProvider>);
}

describe("MessageRow", () => {
  it("链接 entity 是按钮，点开交给壳；没有 onOpenEntity 时只读", () => {
    const text = "see https://x.io";
    const linked = message({
      content: [
        {
          type: "text",
          text: richTextFromPlain(text, [
            { kind: "link", start: 4, end: 16, href: "https://x.io" },
          ]),
        },
      ],
    });
    const onOpenEntity = vi.fn();
    const { unmount } = view({ message: linked, onOpenEntity });
    fireEvent.click(screen.getByTestId("chat-entity-link"));
    expect(onOpenEntity).toHaveBeenCalledWith({
      kind: "link",
      start: 4,
      end: 16,
      href: "https://x.io",
    });
    expect(document.querySelector("a")).toBeNull();
    unmount();
    view({ message: linked });
    expect(screen.queryByTestId("chat-entity-link")).toBeNull();
    expect(screen.getByTestId("chat-bubble").textContent).toBe(text);
  });

  it("币种标签：市场清单解析不到时是普通文字，不是按钮（SIG-251）", () => {
    const text = "watch $FAKE";
    const cashtagged = message({
      content: [
        {
          type: "text",
          text: richTextFromPlain(text, [{ kind: "cashtag", start: 6, end: 11, symbol: "FAKE" }]),
        },
      ],
    });
    const onOpenEntity = vi.fn();
    view({
      message: cashtagged,
      onOpenEntity,
      isEntityOpenable: (entity) => entity.kind !== "cashtag",
    });
    expect(screen.queryByTestId("chat-entity-cashtag")).toBeNull();
    expect(screen.getByTestId("chat-bubble").textContent).toBe(text);
  });

  it("撤回：只画墓碑（壳可换文案），不画正文与菜单", () => {
    view({
      message: message({ removed: "moderator" }),
      actions: ["report"],
      labels: { removed: "Removed by a moderator" },
    });
    expect(screen.getByTestId("chat-message-removed").textContent).toBe("Removed by a moderator");
    expect(screen.queryByTestId("chat-bubble")).toBeNull();
    expect(screen.queryByTestId("chat-message-actions")).toBeNull();
  });

  it("别人的待审消息：气泡画占位，不画正文", () => {
    view({ message: message({ underReview: "hidden", content: [] }), mine: false });
    expect(screen.getByTestId("chat-bubble").textContent).toBe("This message is under review.");
  });

  it("菜单入口随 actions 出没；retry 不进菜单而是状态行按钮", () => {
    const onAction = vi.fn();
    const { unmount } = view({
      message: message({ status: "failed" }),
      actions: ["retry"],
      onAction,
    });
    expect(screen.queryByTestId("chat-message-actions")).toBeNull();
    fireEvent.click(screen.getByTestId("chat-message-retry"));
    expect(onAction).toHaveBeenCalledWith("retry");
    unmount();
    view({ message: message(), actions: ["reply"] });
    expect(screen.getByTestId("chat-message-actions")).toBeTruthy();
  });

  it("未送达：显示壳给的原因；已编辑显示 Edited；meta 追加在状态行", () => {
    view({
      message: message({ status: "rejected", statusReason: "peer-unreachable", edited: true }),
      labels: { rejected: "Not delivered. This person can’t receive your messages." },
      meta: <span data-testid="meta">Seen</span>,
    });
    expect(screen.getByTestId("chat-message-rejected").textContent).toContain("can’t receive");
    expect(screen.getByTestId("chat-message-edited")).toBeTruthy();
    expect(screen.getByTestId("meta")).toBeTruthy();
  });

  it("表情条：可回应时点击回调；不可回应（actions 无 react）时禁用", () => {
    const onReact = vi.fn();
    const reacted = message({ reactions: [{ emoji: "🔥", count: 2, mine: true }] });
    const { unmount } = view({ message: reacted, actions: ["react"], onReact });
    fireEvent.click(screen.getByTestId("chat-reaction-🔥"));
    expect(onReact).toHaveBeenCalledWith("🔥");
    unmount();
    view({ message: reacted, actions: [] });
    expect((screen.getByTestId("chat-reaction-🔥") as HTMLButtonElement).disabled).toBe(true);
  });

  it("内容块按顺序：卡片走注册表（未注册画兜底）、附件走壳注入、文字最后；引用摘录在最上", () => {
    view(
      {
        message: message({
          replyTo: { id: "m0", authorId: "u2", excerpt: "long?", removed: false },
          content: [
            { type: "card", kind: "social/position", payload: { coin: "BTC" } },
            { type: "card", kind: "social/unknown", payload: null },
            { type: "attachments", items: [] },
            { type: "text", text: richTextFromPlain("yes") },
          ],
        }),
        renderAttachments: () => <div data-testid="attachments" />,
      },
      (node) => (
        <ChatCardRegistryProvider
          registry={{
            renderers: {
              "social/position": (payload) => (
                <div data-testid="card">{JSON.stringify(payload)}</div>
              ),
            },
            fallback: (kind) => <div data-testid="card-fallback">{kind}</div>,
          }}
        >
          {node}
        </ChatCardRegistryProvider>
      ),
    );
    const order = ["chat-reply-quote", "card", "card-fallback", "attachments", "chat-bubble"].map(
      (id) => screen.getByTestId(id),
    );
    for (let index = 1; index < order.length; index += 1)
      expect(
        order[index - 1]!.compareDocumentPosition(order[index]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    expect(screen.getByTestId("card").textContent).toBe('{"coin":"BTC"}');
    expect(screen.getByTestId("card-fallback").textContent).toBe("social/unknown");
  });
});
