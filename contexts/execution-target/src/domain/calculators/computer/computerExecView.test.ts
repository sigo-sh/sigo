import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { computerExecsOf } from "./computerExecView";

const WRAP = (text: string) =>
  `<<<untrusted_content id="n1">>>\n${text}\n<<<end_untrusted_content id="n1">>>`;

function message(parts: readonly Record<string, unknown>[]): UIMessage {
  return { id: "m1", role: "assistant", parts } as unknown as UIMessage;
}

function exec(state: string, extra: Record<string, unknown> = {}) {
  return {
    type: "tool-computer__exec",
    toolCallId: "c1",
    state,
    input: { command: "python3 funding.py" },
    ...extra,
  };
}

describe("computerExecsOf", () => {
  it("exit 0：成功、默认折叠；空输出没有行", () => {
    const [view] = computerExecsOf(
      message([
        exec("output-available", {
          output: { exitCode: 0, output: WRAP(""), durationMs: 5, cards: [] },
        }),
      ]),
    );
    expect(view).toMatchObject({ status: "exited", failed: false, defaultOpen: false, lines: [] });
  });

  it("connectorCalls（ADR-0300 §2）→ 汇总行：按 (connector, 连接) 合并、坏项丢弃", () => {
    const [view] = computerExecsOf(
      message([
        exec("output-available", {
          output: {
            exitCode: 0,
            output: WRAP("ok"),
            durationMs: 5,
            cards: [],
            connectorCalls: [
              {
                tool: "notion__search_pages",
                title: "Notion",
                connection: "work",
                count: 3,
                errors: 0,
              },
              {
                tool: "notion__fetch_page",
                title: "Notion",
                connection: "work",
                count: 9,
                errors: 1,
              },
              { tool: "notion__fetch_page", connection: 7, count: 1, errors: 0 },
            ],
          },
        }),
      ]),
    );
    expect(view?.connectorReads).toEqual([
      { connector: "notion", title: "Notion", connection: "work", count: 12, errors: 1 },
    ]);
  });

  it("入参到了、结果没到 → running", () => {
    expect(computerExecsOf(message([exec("input-available")]))).toEqual([
      {
        toolCallId: "c1",
        command: "python3 funding.py",
        status: "running",
        environmentRebuilt: null,
        connectorReads: [],
        executionTarget: { kind: "computer" },
      },
    ]);
  });

  it("正常退出：退出码 / 耗时 / 去掉包装的输出 / 截断信息", () => {
    const [view] = computerExecsOf(
      message([
        exec("output-available", {
          output: {
            asOf: "2026-11-09T00:00:00.000Z",
            exitCode: 1,
            output: WRAP("Traceback\nNameError"),
            durationMs: 2300,
            truncated: {
              shownChars: 16000,
              totalChars: 84000,
              logPath: "/workspace/.sigla/logs/c1.log",
              shownLines: 40,
              totalLines: 1284,
            },
            cards: [],
          },
        }),
      ]),
    );
    expect(view).toEqual({
      toolCallId: "c1",
      command: "python3 funding.py",
      status: "exited",
      exitCode: 1,
      failed: true,
      durationMs: 2300,
      lines: [
        { text: "Traceback", error: true },
        { text: "NameError", error: true },
      ],
      truncated: { shownChars: 16000, totalChars: 84000, shownLines: 40, totalLines: 1284 },
      defaultOpen: true,
      environmentRebuilt: null,
      connectorReads: [],
      executionTarget: { kind: "computer" },
    });
  });

  it("command_timeout：超时秒数取入参（缺省 120），带已产生的输出", () => {
    const [view] = computerExecsOf(
      message([
        exec("output-available", {
          output: {
            error: "command_timeout",
            message: "…",
            output: WRAP("step 1"),
            durationMs: 120000,
          },
        }),
      ]),
    );
    expect(view).toMatchObject({
      status: "timeout",
      timeoutSec: 120,
      lines: [{ text: "step 1", error: false }],
      truncated: null,
      defaultOpen: true,
    });
  });

  it("旧结果没有行数字段 → 截断信息按 null 退回字符口径", () => {
    const [view] = computerExecsOf(
      message([
        exec("output-available", {
          output: {
            exitCode: 0,
            output: WRAP("done"),
            durationMs: 1,
            truncated: { shownChars: 16_000, totalChars: 20_000, logPath: "/tmp/a.log" },
            cards: [],
          },
        }),
      ]),
    );
    expect(view).toMatchObject({
      truncated: { shownChars: 16_000, totalChars: 20_000, shownLines: null, totalLines: null },
    });
  });

  it("computer_unavailable / computer_busy → unavailable（busy 标记）", () => {
    const views = computerExecsOf(
      message([
        exec("output-available", { output: { error: "computer_unavailable", message: "…" } }),
        {
          ...exec("output-available", { output: { error: "computer_busy", message: "…" } }),
          toolCallId: "c2",
        },
      ]),
    );
    expect(views.map((view) => view.status === "unavailable" && view.busy)).toEqual([false, true]);
  });

  it("其它错误 / tool part 出错 → failed；别的 tool 不出终端卡", () => {
    const views = computerExecsOf(
      message([
        exec("output-available", { output: { error: "invalid_input", message: "…" } }),
        { ...exec("output-error", { errorText: "not_allowed" }), toolCallId: "c2" },
        { type: "tool-web_search", toolCallId: "c3", state: "output-available", output: {} },
      ]),
    );
    expect(views.map((view) => view.status)).toEqual(["failed", "failed"]);
  });

  it("结果带 environment.rebuilt → environmentRebuilt 带原因（成功与失败都认）", () => {
    const environment = { rebuilt: true, reason: "snapshot_expired" };
    const reset = { rebuilt: true, reason: "reset" };
    const views = computerExecsOf(
      message([
        exec("output-available", {
          output: { exitCode: 0, output: WRAP("ok"), durationMs: 5, cards: [], environment },
        }),
        {
          ...exec("output-available", { output: { error: "internal", message: "…", environment } }),
          toolCallId: "c2",
        },
        {
          ...exec("output-available", {
            output: {
              exitCode: 0,
              output: WRAP("ok"),
              durationMs: 5,
              cards: [],
              environment: reset,
            },
          }),
          toolCallId: "c3",
        },
        { ...exec("output-available", { output: { exitCode: 0, cards: [] } }), toolCallId: "c4" },
      ]),
    );
    expect(views.map((view) => view.environmentRebuilt)).toEqual([
      "snapshot_expired",
      "snapshot_expired",
      "reset",
      null,
    ]);
  });

  it("旧数据只有 rebuilt: true 没带 reason → 按 snapshot_expired 读（保守说「文件仍在」）", () => {
    const [view] = computerExecsOf(
      message([
        exec("output-available", {
          output: { exitCode: 0, cards: [], environment: { rebuilt: true } },
        }),
      ]),
    );
    expect(view).toMatchObject({ environmentRebuilt: "snapshot_expired" });
  });

  it("computer_interrupted → interrupted（意外停机说明）", () => {
    const [view] = computerExecsOf(
      message([
        exec("output-available", { output: { error: "computer_interrupted", message: "…" } }),
      ]),
    );
    expect(view).toMatchObject({ status: "interrupted" });
  });
});
