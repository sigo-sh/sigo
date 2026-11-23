import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import {
  COMPUTER_EDIT_DIFF_MAX_LINES,
  COMPUTER_WRITE_DIFF_PREVIEW_LINES,
  computerCardsOf,
  computerFilesOf,
  editDiffRows,
  splitFileLines,
  threadUsesComputer,
} from "./computerFileView";

const WRAP = (text: string) =>
  `<<<untrusted_content id="n1">>>\n${text}\n<<<end_untrusted_content id="n1">>>`;

function message(parts: readonly Record<string, unknown>[]): UIMessage {
  return { id: "m1", role: "assistant", parts } as unknown as UIMessage;
}

function read(
  state: string,
  extra: {
    readonly input?: Record<string, unknown>;
    readonly output?: Record<string, unknown>;
  } = {},
) {
  return {
    type: "tool-computer__read_file",
    toolCallId: "r1",
    state,
    input: { path: "notes/funding.md", ...extra.input },
    ...(extra.output === undefined ? {} : { output: extra.output }),
  };
}

function write(state: string, content: string, toolCallId = "w1", overwritten = false) {
  return {
    type: "tool-computer__write_file",
    toolCallId,
    state,
    input: { path: "funding.py", content },
    ...(state === "output-available"
      ? {
          output: {
            path: WRAP("/workspace/bot-1/funding.py"),
            sizeBytes: 10,
            ...(overwritten ? { overwritten: true } : {}),
            cards: [],
          },
        }
      : {}),
  };
}

function edit(
  state: string,
  oldText: string,
  newText: string,
  extra: Record<string, unknown> = {},
) {
  return {
    type: "tool-computer__edit_file",
    toolCallId: "e1",
    state,
    input: { path: "funding.py", oldText, newText },
    ...(state === "output-available"
      ? {
          output: {
            path: WRAP("/workspace/bot-1/funding.py"),
            sizeBytes: 10,
            replacements: 1,
            cards: [],
            ...extra,
          },
        }
      : {}),
  };
}

describe("computerFilesOf · read_file", () => {
  it("完成：路径去掉 nonce 包装，行范围按 offset / totalLines 算", () => {
    const [view] = computerFilesOf(
      message([
        read("output-available", {
          output: { offset: 1, totalLines: 40, content: WRAP("     1\tx"), cards: [] },
        }),
      ]),
    );
    expect(view).toEqual({
      toolCallId: "r1",
      tool: "read",
      status: "done",
      path: "notes/funding.md",
      firstLine: 1,
      lastLine: 40,
      executionTarget: { kind: "computer" },
    });
  });

  it("分页截断：范围到 nextOffset 前一行；二进制没有行范围", () => {
    const [truncated] = computerFilesOf(
      message([
        read("output-available", {
          output: {
            offset: 41,
            totalLines: 400,
            nextOffset: 61,
            truncated: { shownChars: 10, totalChars: 99, shownLines: 20, totalLines: 400 },
            cards: [],
          },
        }),
      ]),
    );
    expect(truncated).toMatchObject({ firstLine: 41, lastLine: 60 });
    const [binary] = computerFilesOf(
      message([
        read("output-available", {
          output: {
            path: WRAP("/workspace/bot-1/plot.png"),
            binary: true,
            sizeBytes: 9,
            mime: "image/png",
            cards: [],
          },
        }),
      ]),
    );
    expect(binary).toMatchObject({
      path: "/workspace/bot-1/plot.png",
      firstLine: null,
      lastLine: null,
    });
  });

  it("运行中：入参一到就出卡（路径来自入参），没有行范围", () => {
    expect(computerFilesOf(message([read("input-available")]))).toEqual([
      {
        toolCallId: "r1",
        tool: "read",
        status: "running",
        path: "notes/funding.md",
        firstLine: null,
        lastLine: null,
        executionTarget: { kind: "computer" },
      },
    ]);
  });

  it("失败（path_not_found / 被拒）不出卡", () => {
    expect(
      computerFilesOf(
        message([read("output-available", { output: { error: "path_not_found", message: "…" } })]),
      ),
    ).toEqual([]);
    expect(computerFilesOf(message([read("output-error", {})]))).toEqual([]);
  });
});

describe("computerFilesOf · write_file / edit_file", () => {
  it("新建文件：前 8 行都是 +，余下折叠成行数", () => {
    const content = Array.from({ length: 10 }, (_, index) => `line ${String(index + 1)}`).join(
      "\n",
    );
    const [view] = computerFilesOf(message([write("output-available", content)]));
    expect(view).toMatchObject({
      tool: "write",
      status: "done",
      verb: "created",
      path: "/workspace/bot-1/funding.py",
      adds: 10,
      dels: 0,
      more: 10 - COMPUTER_WRITE_DIFF_PREVIEW_LINES,
    });
    if (view?.tool !== "write") throw new Error("expected write view");
    expect(view.rows).toHaveLength(COMPUTER_WRITE_DIFF_PREVIEW_LINES);
    expect(view.rows.every((row) => row.sign === "+")).toBe(true);
  });

  it("覆盖写已有文件：回执带 overwritten → 动词 updated；新建是 created", () => {
    const [overwritten] = computerFilesOf(message([write("output-available", "a\nb", "w2", true)]));
    expect(overwritten).toMatchObject({ tool: "write", verb: "updated", status: "done" });
    const [created] = computerFilesOf(message([write("output-available", "a\nb")]));
    expect(created).toMatchObject({ verb: "created" });
  });

  it("整文件写：运行中就能按入参画 diff（不必等回执）", () => {
    const [view] = computerFilesOf(message([write("input-available", "a\nb")]));
    expect(view).toMatchObject({ status: "running", adds: 2, more: 0 });
  });

  it("编辑：共同头尾作上下文，中间旧行 −、新行 +，增删数对得上", () => {
    const oldText = [
      "p = argparse.ArgumentParser()",
      'p.add_argument("--coins", default="BTC,ETH")',
      'p.add_argument("--days", type=int)',
    ].join("\n");
    const newText = [
      "p = argparse.ArgumentParser()",
      'p.add_argument("--coins", default="BTC,ETH,HYPE")',
      'p.add_argument("--chart")',
      'p.add_argument("--days", type=int)',
    ].join("\n");
    const [view] = computerFilesOf(message([edit("output-available", oldText, newText)]));
    expect(view).toMatchObject({ tool: "edit", verb: "edited", adds: 2, dels: 1 });
    if (view?.tool !== "edit") throw new Error("expected edit view");
    expect(view.rows.map((row) => row.sign)).toEqual([" ", "-", "+", "+", " "]);
  });

  it("超大替换：diff 行有上限，余下折叠", () => {
    const oldText = Array.from({ length: 300 }, (_, index) => `old ${String(index)}`).join("\n");
    const newText = Array.from({ length: 300 }, (_, index) => `new ${String(index)}`).join("\n");
    const [view] = computerFilesOf(message([edit("output-available", oldText, newText)]));
    if (view?.tool !== "edit") throw new Error("expected edit view");
    expect(view.rows).toHaveLength(COMPUTER_EDIT_DIFF_MAX_LINES);
    expect(view.more).toBe(600 - COMPUTER_EDIT_DIFF_MAX_LINES);
    expect(view.adds).toBe(300);
    expect(view.dels).toBe(300);
  });

  it("失败（edit_conflict）不出卡", () => {
    expect(
      computerFilesOf(
        message([
          {
            type: "tool-computer__edit_file",
            toolCallId: "e1",
            state: "output-available",
            input: { path: "a.py", oldText: "x", newText: "y" },
            output: { error: "edit_conflict", message: "…" },
          },
        ]),
      ),
    ).toEqual([]);
  });
});

describe("editDiffRows / splitFileLines", () => {
  it("相同文本没有增删；只换一行时上下都是上下文", () => {
    expect(editDiffRows("a\nb\n", "a\nb\n")).toEqual([
      { sign: " ", text: "a" },
      { sign: " ", text: "b" },
    ]);
    expect(editDiffRows("a\nb\nc", "a\nB\nc")).toEqual([
      { sign: " ", text: "a" },
      { sign: "-", text: "b" },
      { sign: "+", text: "B" },
      { sign: " ", text: "c" },
    ]);
  });

  it("splitFileLines：末行无换行也算一行，空串 0 行", () => {
    expect(splitFileLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitFileLines("a\nb")).toEqual(["a", "b"]);
    expect(splitFileLines("")).toEqual([]);
  });
});

describe("computerCardsOf / threadUsesComputer", () => {
  it("终端卡与文件卡按 tool part 顺序混排", () => {
    const cards = computerCardsOf(
      message([
        { type: "text", text: "先看看" },
        {
          type: "tool-computer__exec",
          toolCallId: "c1",
          state: "input-available",
          input: { command: "ls" },
        },
        read("input-available"),
        write("input-available", "a"),
      ]),
    );
    expect(
      cards.map((card) => (card.kind === "exec" ? card.view.toolCallId : card.view.toolCallId)),
    ).toEqual(["c1", "r1", "w1"]);
    expect(cards.map((card) => card.kind)).toEqual(["exec", "file", "file"]);
  });

  it("任一 computer__* 调用都算用过云电脑（文件工具也会唤醒机器）", () => {
    expect(threadUsesComputer([message([read("input-available")])])).toBe(true);
    expect(threadUsesComputer([message([write("input-available", "a")])])).toBe(true);
    expect(threadUsesComputer([message([{ type: "text", text: "hi" }]), message([])])).toBe(false);
  });
});
