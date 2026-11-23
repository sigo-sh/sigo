import { describe, expect, it } from "vitest";

import {
  decodeDesktopCommandResult,
  decodeDesktopRunParams,
  DESKTOP_COMMAND_OUTPUT_HEAD_CHARS,
  DESKTOP_COMMAND_OUTPUT_TAIL_CHARS,
  DESKTOP_RUN_TOOL,
  desktopCommandText,
  desktopRunOutput,
  desktopRunStoppedOutput,
  desktopRunTimeoutOutput,
  runAction,
} from "./desktopCommands";

const node = { nodeId: "n1", name: "MacBook Pro" };

describe("desktop__run 契约（SIGLA-2255，规格 §3.1 / §5.4）", () => {
  it("工具名与结构化参数：缺省写 null；与执行器复验严格互逆", () => {
    expect(DESKTOP_RUN_TOOL).toBe("desktop__run");
    const action = runAction({
      command: "git status",
      cwd: "~/code",
      timeoutSec: 30,
      nodeId: "n1",
      toolCallId: "tc-1",
    });
    expect(action).toEqual({
      category: "run",
      params: { command: "git status", cwd: "~/code", timeoutSec: "30" },
      nodeId: "n1",
      toolCallId: "tc-1",
    });
    expect(decodeDesktopRunParams("run", action.params)).toEqual({
      category: "run",
      command: "git status",
      cwd: "~/code",
      timeoutSec: 30,
      background: false,
    });

    const defaults = runAction({ command: "pwd", nodeId: "n1", toolCallId: "tc-2" });
    expect(defaults.params).toEqual({ command: "pwd", cwd: null, timeoutSec: null });
    expect(decodeDesktopRunParams("run", defaults.params)).toEqual({
      category: "run",
      command: "pwd",
      cwd: null,
      timeoutSec: null,
      background: false,
    });
  });

  it("结构化参数形状不对：多余 / 缺字段、超长、坏 cwd、坏 timeout 都拒", () => {
    const base = { command: "pwd", cwd: null, timeoutSec: null };
    expect(decodeDesktopRunParams("run", { ...base, extra: "x" })).toBeNull();
    expect(decodeDesktopRunParams("run", { command: "pwd", cwd: null })).toBeNull();
    expect(decodeDesktopRunParams("run", { ...base, command: "" })).toBeNull();
    expect(decodeDesktopRunParams("run", { ...base, cwd: "relative" })).toBeNull();
    expect(decodeDesktopRunParams("run", { ...base, timeoutSec: "0" })).toBeNull();
    expect(decodeDesktopRunParams("run", { ...base, timeoutSec: "601" })).toBeNull();
    expect(decodeDesktopRunParams("run", { ...base, timeoutSec: "1.5" })).toBeNull();
    expect(decodeDesktopRunParams("write_file", base)).toBeNull();
  });

  it("节点结果解码：exitCode / output / durationMs 必需；截断与残留缺省按 false / 0", () => {
    expect(decodeDesktopCommandResult({ exitCode: 0, output: "ok", durationMs: 12 })).toEqual({
      exitCode: 0,
      output: "ok",
      durationMs: 12,
      truncated: false,
      leftoverProcesses: 0,
    });
    expect(
      decodeDesktopCommandResult({
        exitCode: 2,
        output: "bad",
        durationMs: 3,
        truncated: true,
        leftoverProcesses: 1,
      }),
    ).toMatchObject({ exitCode: 2, truncated: true, leftoverProcesses: 1 });
    expect(decodeDesktopCommandResult({ exitCode: -1, output: "", durationMs: 0 })).toBeNull();
    expect(decodeDesktopCommandResult({ exitCode: 0, output: 1, durationMs: 0 })).toBeNull();
    expect(decodeDesktopCommandResult(null)).toBeNull();
  });
});

describe("命令输出保头尾截断（规格 §5.4：头 4,000 + 尾 12,000 字符）", () => {
  const head = (count: number) => "H".repeat(count);
  const tail = (count: number) => "T".repeat(count);

  it("刚好等于上限：原样返回，不标截断", () => {
    const text = `${head(DESKTOP_COMMAND_OUTPUT_HEAD_CHARS)}${tail(DESKTOP_COMMAND_OUTPUT_TAIL_CHARS)}`;
    expect(desktopCommandText(text)).toEqual({ text, truncated: null });
  });

  it("多一个字符：保头 4,000 + 尾 12,000，中间标注被省掉的字符数", () => {
    const text = `${head(DESKTOP_COMMAND_OUTPUT_HEAD_CHARS)}X${tail(DESKTOP_COMMAND_OUTPUT_TAIL_CHARS)}`;
    const result = desktopCommandText(text);
    expect(result.truncated).toEqual({
      shownChars: DESKTOP_COMMAND_OUTPUT_HEAD_CHARS + DESKTOP_COMMAND_OUTPUT_TAIL_CHARS,
      totalChars: text.length,
    });
    expect(result.text.startsWith(head(DESKTOP_COMMAND_OUTPUT_HEAD_CHARS))).toBe(true);
    expect(result.text.endsWith(tail(DESKTOP_COMMAND_OUTPUT_TAIL_CHARS))).toBe(true);
    // 只省掉中间那一个字符
    expect(result.text).toBe(
      `${head(DESKTOP_COMMAND_OUTPUT_HEAD_CHARS)}\n…[1 characters omitted]…\n${tail(DESKTOP_COMMAND_OUTPUT_TAIL_CHARS)}`,
    );
  });

  it("大输出：头尾各取上限，总字符数如实报告", () => {
    const text = `${head(10_000)}${tail(30_000)}`;
    const result = desktopCommandText(text);
    expect(result.truncated?.totalChars).toBe(40_000);
    expect(result.truncated?.shownChars).toBe(
      DESKTOP_COMMAND_OUTPUT_HEAD_CHARS + DESKTOP_COMMAND_OUTPUT_TAIL_CHARS,
    );
    expect(result.text).toContain("24000 characters omitted");
  });

  it("执行器侧 4 MiB 硬上限命中：即使没超过头尾上限也标截断", () => {
    const result = desktopCommandText("short", true);
    expect(result.truncated).toEqual({ shownChars: 5, totalChars: 5, hardCap: true });
  });

  it("按码点切：不把代理对切坏", () => {
    const text = `${"🙂".repeat(DESKTOP_COMMAND_OUTPUT_HEAD_CHARS)}${"🙂".repeat(DESKTOP_COMMAND_OUTPUT_TAIL_CHARS + 1)}`;
    const result = desktopCommandText(text);
    expect(result.text.startsWith("🙂")).toBe(true);
    expect(result.text.endsWith("🙂")).toBe(true);
    expect(result.text).not.toContain("\uFFFD");
    expect(result.truncated?.totalChars).toBe(
      DESKTOP_COMMAND_OUTPUT_HEAD_CHARS + DESKTOP_COMMAND_OUTPUT_TAIL_CHARS + 1,
    );
  });
});

describe("回模型的输出与终端卡（SIGLA-2255，规格 §5.4 / §10.6）", () => {
  it("成功：命令 / cwd / 输出 nonce 包裹；卡带退出码、耗时、放行来源与残留进程", () => {
    const output = desktopRunOutput({
      result: {
        exitCode: 1,
        output: "line 1\nline 2\n",
        durationMs: 1_234,
        truncated: false,
        leftoverProcesses: 2,
      },
      command: "ls ~/nope",
      cwd: "/Users/a",
      timeoutSec: 120,
      side: "phone",
      node,
      asOf: "2026-11-11T00:00:00.000Z",
      nonce: "n",
    });
    expect(output).toMatchObject({
      asOf: "2026-11-11T00:00:00.000Z",
      exitCode: 1,
      durationMs: 1_234,
      leftoverProcesses: 2,
      cards: [
        {
          kind: "desktop.command",
          command: "ls ~/nope",
          cwd: "/Users/a",
          status: "exited",
          exitCode: 1,
          durationMs: 1_234,
          leftoverProcesses: 2,
          side: "phone",
          executionTarget: { kind: "desktop", nodeId: "n1", name: "MacBook Pro" },
        },
      ],
    });
    expect(output.output).toMatch(/^<<<untrusted_content id="n"/);
    expect(output.output).toContain("line 1\nline 2");
    expect(output).not.toHaveProperty("truncated");
  });

  it("停止：error 形状 + 已产生的输出 + 状态 stopped 的终端卡", () => {
    const output = desktopRunStoppedOutput({
      result: {
        exitCode: 137,
        output: "partial\n",
        durationMs: 900,
        truncated: false,
        leftoverProcesses: 1,
      },
      command: "sleep 30",
      cwd: "/Users/a",
      timeoutSec: 60,
      side: "trusted",
      node,
      asOf: "2026-11-11T00:00:00.000Z",
      message: "stopped",
      nonce: "n",
    });
    expect(output).toMatchObject({
      error: "desktop_stopped",
      cards: [
        {
          kind: "desktop.command",
          status: "stopped",
          exitCode: null,
          leftoverProcesses: 1,
        },
      ],
    });
    expect(output.output).toContain("partial");
  });

  it("超时：error 形状 + 已产生的输出 + 状态 timeout 的终端卡", () => {
    const output = desktopRunTimeoutOutput({
      result: {
        exitCode: 0,
        output: "partial output",
        durationMs: 120_000,
        truncated: true,
        leftoverProcesses: 0,
      },
      command: "sleep 999",
      cwd: "/Users/a",
      timeoutSec: 120,
      side: "desktop",
      node,
      asOf: "2026-11-11T00:00:00.000Z",
      message: "timed out",
      nonce: "n",
    });
    expect(output).toMatchObject({
      error: "command_timeout",
      message: "timed out",
      durationMs: 120_000,
      truncated: { shownChars: 14, totalChars: 14, hardCap: true },
      cards: [{ kind: "desktop.command", status: "timeout", exitCode: null, side: "desktop" }],
    });
    expect(output.output).toContain("partial output");
    expect(output).not.toHaveProperty("leftoverProcesses");
  });
});
