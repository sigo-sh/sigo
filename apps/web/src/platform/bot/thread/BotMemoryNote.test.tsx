// @vitest-environment jsdom
// 记忆行（SIGLA-2023，稿 `web-bot-chat` memory=saved / edge）：四种标题、撤销与撤销后的结果说明、已被改过 / 写满的去向。
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ProfileMemoryNote } from "@sigla/bot";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotMemoryNotes } from "./BotMemoryNote";

// 画像页链接（Link）：路由上下文换成最小替身，只验去向
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    to,
    params,
    hash,
    children,
    ...rest
  }: {
    to: string;
    params: { locale: string };
    hash?: string;
    children: ReactNode;
  }) => (
    <a
      href={`${to.replace("$locale", params.locale)}${hash === undefined ? "" : `#${hash}`}`}
      {...rest}
    >
      {children}
    </a>
  ),
}));

const base = { toolCallId: "call-1", tool: "save_profile_entry", entryId: "e1" } as const;
const noUndo = { approvalId: null, onUndo: () => undefined };

type WrittenNote = Exclude<ProfileMemoryNote, { kind: "not_remembered" }>;

function note(overrides: Partial<WrittenNote> & { approvalId: string }): WrittenNote {
  return {
    ...base,
    kind: "remembered",
    body: "Never above 5× leverage",
    before: null,
    state: "live",
    ...overrides,
  };
}

describe("BotMemoryNotes", () => {
  it("新增可撤销：Remembered + 正文 + Undo，点 Undo 按审批 id 撤销", () => {
    const onUndo = vi.fn();
    render(
      <BotMemoryNotes notes={[note({ approvalId: "a1" })]} undo={{ approvalId: null, onUndo }} />,
    );
    const row = screen.getByTestId("bot-memory-note-a1");
    expect(row.textContent).toContain("Remembered");
    expect(row.textContent).toContain("Never above 5× leverage");
    fireEvent.click(screen.getByTestId("bot-memory-undo"));
    expect(onUndo).toHaveBeenCalledWith("a1");
  });

  it("替换：旧正文划线 → 新正文；撤销后换成「Undone. Back to …」", () => {
    const updated = note({
      approvalId: "a2",
      kind: "updated",
      before: "Never above 5× leverage",
      body: "Never above 3× leverage",
    });
    const { rerender } = render(<BotMemoryNotes notes={[updated]} undo={noUndo} />);
    expect(screen.getByText("Never above 5× leverage").className).toContain("line-through");
    expect(screen.getByText("Never above 3× leverage")).toBeTruthy();
    rerender(<BotMemoryNotes notes={[{ ...updated, state: "undone" }]} undo={noUndo} />);
    expect(screen.getByTestId("bot-memory-note-a2").textContent).toBe(
      "Undone. Back to “Never above 5× leverage”.",
    );
    expect(screen.queryByTestId("bot-memory-undo")).toBeNull();
  });

  it("新增 / 退役撤销后的结果说明", () => {
    render(
      <BotMemoryNotes
        notes={[
          note({ approvalId: "a3", state: "undone" }),
          note({
            approvalId: "a4",
            toolCallId: "call-4",
            kind: "no_longer_remembered",
            state: "undone",
          }),
        ]}
        undo={noUndo}
      />,
    );
    expect(screen.getByTestId("bot-memory-note-a3").textContent).toBe(
      "Undone. Removed from your profile.",
    );
    expect(screen.getByTestId("bot-memory-note-a4").textContent).toBe(
      "Undone. Back in your profile.",
    );
  });

  it("画像加载中（pending，SIGLA-2099）：只出标题与正文，不出 Undo 也不出 Changed since", () => {
    render(<BotMemoryNotes notes={[note({ approvalId: "a6", state: "pending" })]} undo={noUndo} />);
    expect(screen.getByTestId("bot-memory-note-a6").textContent).toContain("Remembered");
    expect(screen.queryByTestId("bot-memory-undo")).toBeNull();
    expect(screen.queryByText("Changed since")).toBeNull();
  });

  it("已被改过：不给撤销，Changed since · View in Profile 指向画像区", () => {
    render(<BotMemoryNotes notes={[note({ approvalId: "a5", state: "changed" })]} undo={noUndo} />);
    expect(screen.queryByTestId("bot-memory-undo")).toBeNull();
    expect(screen.getByText("Changed since")).toBeTruthy();
    expect(screen.getByText("View in Profile").getAttribute("href")).toBe(
      "/en-US/bot/settings#profile",
    );
  });

  it("写满没记住：Couldn’t remember this + Your profile is full. + Review", () => {
    const full: ProfileMemoryNote = {
      approvalId: "a6",
      toolCallId: "call-6",
      tool: "save_profile_entry",
      kind: "not_remembered",
      body: "Only trades during US hours",
      rejection: "profile_full",
    };
    render(<BotMemoryNotes notes={[full]} undo={noUndo} />);
    const row = screen.getByTestId("bot-memory-note-a6");
    expect(row.textContent).toContain("Couldn’t remember this");
    expect(row.textContent).toContain("Only trades during US hours");
    expect(row.textContent).toContain("Your profile is full.");
    expect(screen.getByText("Review").getAttribute("href")).toBe("/en-US/bot/settings#profile");
    expect(screen.queryByTestId("bot-memory-undo")).toBeNull();
  });

  it("撤销在途：那一行的 Undo 转圈，其余行禁用", () => {
    render(
      <BotMemoryNotes
        notes={[note({ approvalId: "a7" }), note({ approvalId: "a8", toolCallId: "call-8" })]}
        undo={{ approvalId: "a7", onUndo: () => undefined }}
      />,
    );
    for (const button of screen.getAllByTestId("bot-memory-undo"))
      expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});
