// 记忆行（SIGLA-2024，稿 `mobile-bot-chat` memory=saved / mixed / edge）：四种标题、撤销与撤销后的结果说明、已被改过 / 写满的去向。
import { act, type ReactNode } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { ProfileMemoryNote } from "@sigla/bot";

import { BotMemoryNotes, type MemoryUndo } from "./BotMemoryNote";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View", Pressable: "Pressable" }));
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
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }),
    // `<Trans>` 的组件占位只验文字：把 `<0>…</0>` 换成里面的字
    Trans: ({ message, id }: { message?: string; id: string }): ReactNode =>
      (message ?? id).replace(/<\/?\d+>/g, ""),
  };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../../../ui", () => ({ Icon: "Icon", Spinner: "Spinner" }));

type WrittenNote = Exclude<ProfileMemoryNote, { kind: "not_remembered" }>;

function note(overrides: Partial<WrittenNote> & { approvalId: string }): WrittenNote {
  return {
    toolCallId: `call-${overrides.approvalId}`,
    tool: "save_profile_entry",
    entryId: "e1",
    kind: "remembered",
    body: "Never above 5× leverage",
    before: null,
    state: "live",
    ...overrides,
  };
}

const noUndo: MemoryUndo = { approvalId: null, onUndo: () => undefined };

async function render(
  notes: readonly ProfileMemoryNote[],
  undo: MemoryUndo = noUndo,
  onOpenProfile = vi.fn(),
): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(<BotMemoryNotes notes={notes} undo={undo} onOpenProfile={onOpenProfile} />),
  );
  return renderer;
}

function flatten(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map((child) => flatten(child)).join("");
}

function rowText(renderer: Root, testID: string): string {
  const row = renderer.container.queryAll((element) => element.props.testID === testID)[0];
  if (row === undefined) throw new Error(`no ${testID}`);
  if (row.type === "Text") return flatten(row);
  return row
    .queryAll((element) => element.type === "Text")
    .filter((element) => element.parent?.type !== "Text")
    .map((element) => flatten(element))
    .join(" | ");
}

function press(renderer: Root, testID: string): void {
  const target = renderer.container.queryAll((element) => element.props.testID === testID)[0];
  if (target === undefined) throw new Error(`no ${testID}`);
  act(() => (target.props.onPress as () => void)());
}

function has(renderer: Root, testID: string): boolean {
  return renderer.container.queryAll((element) => element.props.testID === testID).length > 0;
}

describe("BotMemoryNotes", () => {
  it("新增可撤销：Remembered + 正文 + Undo，点 Undo 按审批 id 撤销", async () => {
    const onUndo = vi.fn();
    const renderer = await render([note({ approvalId: "a1" })], { approvalId: null, onUndo });
    expect(rowText(renderer, "bot-memory-note-a1")).toBe(
      "Remembered | Never above 5× leverage | Undo",
    );
    press(renderer, "bot-memory-note-a1-undo");
    expect(onUndo).toHaveBeenCalledWith("a1");
  });

  it("替换：旧正文划线、新正文在下", async () => {
    const renderer = await render([
      note({
        approvalId: "a2",
        kind: "updated",
        before: "Never above 5× leverage",
        body: "Never above 3× leverage",
      }),
    ]);
    expect(rowText(renderer, "bot-memory-note-a2")).toBe(
      "Updated | Never above 5× leverage | Never above 3× leverage | Undo",
    );
    const struck = renderer.container.queryAll(
      (element) =>
        element.type === "Text" && String(element.props.className).includes("line-through"),
    );
    expect(struck.map((element) => flatten(element))).toEqual(["Never above 5× leverage"]);
  });

  it("撤销后整行换成结果说明（三种写成的各一句）", async () => {
    const renderer = await render([
      note({ approvalId: "u1", state: "undone" }),
      note({ approvalId: "u2", kind: "updated", before: "Old rule", state: "undone" }),
      note({ approvalId: "u3", kind: "no_longer_remembered", state: "undone" }),
    ]);
    expect(rowText(renderer, "bot-memory-note-u1")).toBe("Undone. Removed from your profile.");
    expect(rowText(renderer, "bot-memory-note-u2")).toBe("Undone. Back to “Old rule”.");
    expect(rowText(renderer, "bot-memory-note-u3")).toBe("Undone. Back in your profile.");
    expect(has(renderer, "bot-memory-note-u1-undo")).toBe(false);
  });

  it("不再记住：退掉的那条划线，没有新正文", async () => {
    const renderer = await render([
      note({ approvalId: "r1", kind: "no_longer_remembered", body: "Keep ETH out of trade ideas" }),
    ]);
    expect(rowText(renderer, "bot-memory-note-r1")).toBe(
      "No longer remembered | Keep ETH out of trade ideas | Undo",
    );
  });

  it("画像加载中（pending，SIGLA-2099）：只出标题与正文，不出 Undo 也不出 Changed since", async () => {
    const renderer = await render([note({ approvalId: "p1", state: "pending" })]);
    expect(rowText(renderer, "bot-memory-note-p1")).toBe("Remembered | Never above 5× leverage");
    expect(has(renderer, "bot-memory-note-p1-undo")).toBe(false);
  });

  it("已被改过：不给撤销，Changed since · View in Profile 去画像页", async () => {
    const onOpenProfile = vi.fn();
    const renderer = await render(
      [note({ approvalId: "c1", state: "changed" })],
      noUndo,
      onOpenProfile,
    );
    expect(rowText(renderer, "bot-memory-note-c1")).toBe(
      "Remembered | Never above 5× leverage | Changed since · View in Profile",
    );
    expect(has(renderer, "bot-memory-note-c1-undo")).toBe(false);
    press(renderer, "bot-memory-note-c1-profile");
    expect(onOpenProfile).toHaveBeenCalledOnce();
  });

  it("写满：Couldn’t remember this + 写满说明 + Review 去画像页", async () => {
    const onOpenProfile = vi.fn();
    const renderer = await render(
      [
        {
          approvalId: "f1",
          toolCallId: "call-f1",
          tool: "save_profile_entry",
          kind: "not_remembered",
          body: "Only trades during US hours",
          rejection: "profile_full",
        },
      ],
      noUndo,
      onOpenProfile,
    );
    expect(rowText(renderer, "bot-memory-note-f1")).toBe(
      "Couldn’t remember this | Only trades during US hours | Your profile is full. Remove something to make room. | Review",
    );
    press(renderer, "bot-memory-note-f1-review");
    expect(onOpenProfile).toHaveBeenCalledOnce();
  });

  it("撤销在途：那一行转圈，其余行的 Undo 禁用", async () => {
    const renderer = await render([note({ approvalId: "a1" }), note({ approvalId: "a2" })], {
      approvalId: "a1",
      onUndo: () => undefined,
    });
    expect(has(renderer, "bot-memory-note-a1-undo")).toBe(false);
    const other = renderer.container.queryAll(
      (element) => element.props.testID === "bot-memory-note-a2-undo",
    )[0];
    expect(other?.props.disabled).toBe(true);
  });
});
