// @vitest-environment jsdom
// 自写 skill 回执行（SIGLA-2489，ADR-0307 §8）：Saved / Updated skill · name vN — changeNote、字段 diff 摘要、Undo · View；已被改过换
// 「Changed since · View history」；撤销后换成结果说明。
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { SkillWriteNote } from "@sigla/skills";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotSkillNotes } from "./BotSkillNote";

// 详情页链接（Link）：路由上下文换成最小替身，只验去向
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    to,
    params,
    search,
    children,
    ...rest
  }: {
    to: string;
    params: { locale: string; skillId: string };
    search?: { tab?: string };
    children: ReactNode;
  }) => (
    <a
      href={`${to.replace("$locale", params.locale).replace("$skillId", params.skillId)}${
        search?.tab === undefined ? "" : `?tab=${search.tab}`
      }`}
      {...rest}
    >
      {children}
    </a>
  ),
}));

const noUndo = { approvalId: null, onUndo: () => undefined };

function note(overrides: Partial<SkillWriteNote> = {}): SkillWriteNote {
  return {
    approvalId: "a1",
    toolCallId: "call-1",
    state: "live",
    change: {
      kind: "created",
      skillId: "s1",
      name: "funding-review",
      title: null,
      version: 1,
      parentVersion: null,
      changeNote: "Saved the funding steps.",
      fields: [],
    },
    ...overrides,
  };
}

const updated = note({
  change: {
    kind: "updated",
    skillId: "s1",
    name: "funding-review",
    title: null,
    version: 3,
    parentVersion: 2,
    changeNote: "Clarified step one.",
    fields: [
      { field: "body", path: null, added: 2, removed: 1 },
      { field: "name", path: null, added: 0, removed: 0 },
    ],
  },
});

describe("BotSkillNotes", () => {
  it("新建可撤销：Saved skill · name v1 — changeNote + Undo + View；点 Undo 按审批 id 撤销", () => {
    const onUndo = vi.fn();
    render(<BotSkillNotes notes={[note()]} undo={{ approvalId: null, onUndo }} />);
    const row = screen.getByTestId("bot-skill-note-a1");
    expect(row.textContent).toContain("Saved skill · funding-review v1");
    expect(row.textContent).toContain("— Saved the funding steps.");
    expect(screen.getByTestId("bot-skill-note-view").getAttribute("href")).toBe(
      "/en-US/bot/skills/s1",
    );
    fireEvent.click(screen.getByTestId("bot-skill-note-undo"));
    expect(onUndo).toHaveBeenCalledWith("a1");
  });

  it("修改：Updated skill + 字段摘要（正文带增删行数）；撤销后换成「回到 vN」", () => {
    const { rerender } = render(<BotSkillNotes notes={[updated]} undo={noUndo} />);
    const row = screen.getByTestId("bot-skill-note-a1");
    expect(row.textContent).toContain("Updated skill · funding-review v3");
    expect(row.textContent).toContain("Instructions +2 −1 · Name");
    rerender(<BotSkillNotes notes={[{ ...updated, state: "undone" }]} undo={noUndo} />);
    expect(screen.getByTestId("bot-skill-note-a1").textContent).toBe(
      "Undone. “funding-review” is back to v2.",
    );
    expect(screen.queryByTestId("bot-skill-note-undo")).toBeNull();
  });

  it("已被改过：不给撤销，Changed since + View history 带 ?tab=history", () => {
    render(<BotSkillNotes notes={[note({ state: "changed" })]} undo={noUndo} />);
    expect(screen.queryByTestId("bot-skill-note-undo")).toBeNull();
    expect(screen.getByTestId("bot-skill-note-a1").textContent).toContain("Changed since");
    expect(screen.getByTestId("bot-skill-note-history").getAttribute("href")).toBe(
      "/en-US/bot/skills/s1?tab=history",
    );
  });

  it("新建撤销后：Skill deleted；撤销在途时 Undo 禁用", () => {
    const { rerender } = render(
      <BotSkillNotes notes={[note()]} undo={{ approvalId: "a1", onUndo: () => undefined }} />,
    );
    expect((screen.getByTestId("bot-skill-note-undo") as HTMLButtonElement).disabled).toBe(true);
    rerender(<BotSkillNotes notes={[note({ state: "undone" })]} undo={noUndo} />);
    expect(screen.getByTestId("bot-skill-note-a1").textContent).toBe(
      "Undone. Skill “funding-review” deleted.",
    );
  });
});
