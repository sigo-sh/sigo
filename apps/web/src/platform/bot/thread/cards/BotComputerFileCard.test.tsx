// @vitest-environment jsdom
// 云电脑文件卡（SIGLA-2200）：read 一行路径 + 行范围；write / edit 路径 + diff（结构来自读模型，这里只验渲染与展开）。
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotComputerFileCard } from "./BotComputerFileCard";

const PATH = "/workspace/notes/funding.md";

describe("BotComputerFileCard · read_file", () => {
  it("只显示路径与行范围，不显示内容", () => {
    render(
      <BotComputerFileCard
        view={{
          toolCallId: "r1",
          executionTarget: { kind: "computer" },
          tool: "read",
          status: "done",
          path: PATH,
          firstLine: 1,
          lastLine: 40,
        }}
      />,
    );
    const card = screen.getByTestId("bot-computer-file-r1");
    expect(card.getAttribute("data-tool")).toBe("read_file");
    expect(screen.getByTestId("bot-computer-file-path").textContent).toBe(PATH);
    expect(screen.getByTestId("bot-computer-file-range").textContent).toBe("Lines 1–40");
    expect(screen.getByTestId("bot-card-execution-target").textContent).toBe(
      "On the cloud computer",
    );
    expect(screen.queryByTestId("bot-computer-file-diff")).toBeNull();
  });

  it("二进制 / 运行中没有行范围（只留路径）", () => {
    const { rerender } = render(
      <BotComputerFileCard
        view={{
          toolCallId: "r1",
          executionTarget: { kind: "computer" },
          tool: "read",
          status: "done",
          path: "/workspace/plot.png",
          firstLine: null,
          lastLine: null,
        }}
      />,
    );
    expect(screen.queryByTestId("bot-computer-file-range")).toBeNull();
    rerender(
      <BotComputerFileCard
        view={{
          toolCallId: "r1",
          executionTarget: { kind: "computer" },
          tool: "read",
          status: "running",
          path: PATH,
          firstLine: null,
          lastLine: null,
        }}
      />,
    );
    expect(screen.getByTestId("bot-computer-file-path").textContent).toBe(PATH);
  });
});

describe("BotComputerFileCard · write_file / edit_file", () => {
  it("新建：Created + 路径 + 增行数，默认展开显示 + 行与折叠行数，可收起", async () => {
    const user = userEvent.setup();
    render(
      <BotComputerFileCard
        view={{
          toolCallId: "w1",
          executionTarget: { kind: "computer" },
          tool: "write",
          status: "done",
          path: "/workspace/funding.py",
          verb: "created",
          adds: 48,
          dels: 0,
          rows: [
            { sign: "+", text: "import pandas as pd" },
            { sign: "+", text: "" },
          ],
          more: 46,
        }}
      />,
    );
    const card = screen.getByTestId("bot-computer-file-w1");
    expect(card.getAttribute("data-tool")).toBe("write_file");
    expect(card.textContent).toContain("Created");
    expect(screen.getByTestId("bot-computer-file-adds").textContent).toBe("+48");
    expect(screen.queryByTestId("bot-computer-file-dels")).toBeNull();
    const diff = screen.getByTestId("bot-computer-file-diff");
    expect(diff.textContent).toContain("import pandas as pd");
    expect(screen.getByTestId("bot-computer-file-more").textContent).toBe("46 more lines");

    await user.click(screen.getByLabelText("Hide changes"));
    expect(screen.queryByTestId("bot-computer-file-diff")).toBeNull();
  });

  it("覆盖写：动词显示 Updated（不是 Created），增行数照旧", () => {
    render(
      <BotComputerFileCard
        view={{
          toolCallId: "w2",
          executionTarget: { kind: "computer" },
          tool: "write",
          status: "done",
          path: "/workspace/hello.txt",
          verb: "updated",
          adds: 2,
          dels: 0,
          rows: [
            { sign: "+", text: "line one" },
            { sign: "+", text: "line two" },
          ],
          more: 0,
        }}
      />,
    );
    const card = screen.getByTestId("bot-computer-file-w2");
    expect(card.textContent).toContain("Updated");
    expect(card.textContent).not.toContain("Created");
    expect(screen.getByTestId("bot-computer-file-adds").textContent).toBe("+2");
  });

  it("编辑：Edited + 增删行数，diff 显示 − / + / 上下文三种符号", () => {
    render(
      <BotComputerFileCard
        view={{
          toolCallId: "e1",
          executionTarget: { kind: "computer" },
          tool: "edit",
          status: "done",
          path: "/workspace/funding.py",
          verb: "edited",
          adds: 2,
          dels: 1,
          rows: [
            { sign: " ", text: "p = argparse.ArgumentParser()" },
            { sign: "-", text: 'p.add_argument("--coins", default="BTC,ETH")' },
            { sign: "+", text: 'p.add_argument("--coins", default="BTC,ETH,HYPE")' },
            { sign: "+", text: 'p.add_argument("--chart")' },
            { sign: " ", text: 'p.add_argument("--days", type=int)' },
          ],
          more: 0,
        }}
      />,
    );
    expect(screen.getByTestId("bot-computer-file-e1").textContent).toContain("Edited");
    expect(screen.getByTestId("bot-computer-file-adds").textContent).toBe("+2");
    expect(screen.getByTestId("bot-computer-file-dels").textContent).toBe("−1");
    const diff = screen.getByTestId("bot-computer-file-diff");
    expect(diff.textContent).toContain("BTC,ETH,HYPE");
    expect(diff.textContent).toContain('"BTC,ETH")');
    expect(screen.queryByTestId("bot-computer-file-more")).toBeNull();
  });

  it("运行中也能按入参画 diff（没有结果时也会出现卡）", () => {
    render(
      <BotComputerFileCard
        view={{
          toolCallId: "w1",
          executionTarget: { kind: "computer" },
          tool: "write",
          status: "running",
          path: "/workspace/a.py",
          verb: "created",
          adds: 1,
          dels: 0,
          rows: [{ sign: "+", text: "print(1)" }],
          more: 0,
        }}
      />,
    );
    expect(screen.getByTestId("bot-computer-file-w1").textContent).toContain("Created");
    expect(screen.getByTestId("bot-computer-file-diff").textContent).toContain("print(1)");
  });
});
