// 云电脑文件工具与完整日志（SIGLA-2200，ADR-0257 §1 §4 §5）：聊天 Run 调 `computer__read_file` / `write_file` /
// `edit_file` 的全链——BotOwner 经 RPC 调所有者的 BotComputer DO，机器是 `@sigla/bot/testing` 的内存替身（装配见
// tests/testing/computerHarness.ts）。覆盖成功路径、封闭错误码（path_not_found / edit_conflict / disk_full / invalid_input /
// binary）与 exec 日志轮转（只留 100 份）。

import { describe, expect, it } from "vitest";

import {
  chat,
  COMPUTER_OFF,
  computerState,
  createBot,
  exec,
  execParts,
  fakeServer,
  fileParts,
  FILES_OWNER,
  latestRun,
  registerComputerHooks,
  scriptComputer,
  tool,
} from "../tests/testing/computerHarness";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";

registerComputerHooks(FILES_OWNER);

const readFile = (input: Record<string, unknown>) => tool("computer__read_file", input);
const writeFile = (input: Record<string, unknown>) => tool("computer__write_file", input);
const editFile = (input: Record<string, unknown>) => tool("computer__edit_file", input);

const notePath = (botId: string) => `/workspace/${botId}/notes/funding.md`;

describe("computer__read_file / write_file / edit_file（聊天 Run）", () => {
  it("写 → 读 → 改一条链：路径与内容 nonce 包装、带行号；sizeBytes / replacements 回给模型", async () => {
    const botId = await createBot();
    const { thread, reply } = await chat(
      botId,
      [
        writeFile({ path: `notes/funding.md`, content: "one\ntwo\nthree\n" }),
        readFile({ path: `notes/funding.md`, limit: 2 }),
        editFile({ path: `notes/funding.md`, oldText: "two", newText: "TWO" }),
      ].join(" "),
    );

    const [write] = fileParts(thread, "computer__write_file");
    expect(write).toMatchObject({ state: "output-available", input: { path: "notes/funding.md" } });
    const writeOutput = write!["output"] as { path: string; sizeBytes: number; cards: unknown[] };
    expect(writeOutput.sizeBytes).toBe(14);
    expect(writeOutput.cards).toEqual([]);
    expect(writeOutput.path).toContain(`\n${notePath(botId)}\n`);

    const [read] = fileParts(thread, "computer__read_file");
    expect(read).toMatchObject({
      state: "output-available",
      output: { offset: 1, totalLines: 3, nextOffset: 3 },
    });
    const readOutput = read!["output"] as { content: string };
    expect(readOutput.content).toContain("1\tone\n2\ttwo");
    expect(readOutput.content).not.toContain("three");

    const [edit] = fileParts(thread, "computer__edit_file");
    expect(edit).toMatchObject({ state: "output-available", output: { sizeBytes: 14 } });
    expect((edit!["output"] as { replacements: number }).replacements).toBe(1);

    expect(reply).toContain("Done after 3 tool results");
    expect((await computerState()).files).toContain(notePath(botId));

    const { run, calls } = await latestRun(botId);
    expect(run).toMatchObject({ status: "succeeded", readUntrusted: true, toolCallCount: 3 });
    expect(calls.map((call) => call.tool)).toEqual([
      "computer__write_file",
      "computer__read_file",
      "computer__edit_file",
    ]);
    expect(calls.every((call) => call.ok)).toBe(true);
  });

  it("覆盖已存在文件：第二次 write_file 回 overwritten: true（卡上 Updated），新建那次没有该字段", async () => {
    const botId = await createBot();
    const { thread } = await chat(
      botId,
      [
        writeFile({ path: "notes/again.md", content: "one\n" }),
        writeFile({ path: "notes/again.md", content: "one\ntwo\n" }),
      ].join(" "),
    );
    const [created, updated] = fileParts(thread, "computer__write_file");
    expect(created).toMatchObject({ output: { sizeBytes: 4 } });
    expect((created!["output"] as Record<string, unknown>)["overwritten"]).toBeUndefined();
    expect(updated).toMatchObject({ output: { sizeBytes: 8, overwritten: true } });
    expect(await computerState()).toMatchObject({
      files: expect.arrayContaining([`/workspace/${botId}/notes/again.md`]),
    });
  });

  it("二进制只回元数据；不存在的路径回 path_not_found；越界路径回 invalid_input（都不中断本轮）", async () => {
    const botId = await createBot();
    await scriptComputer({ fileContents: { "/workspace/plot.png": "PNG\u0000data" } });

    const { thread, reply } = await chat(
      botId,
      [
        readFile({ path: "/workspace/plot.png" }),
        readFile({ path: "/workspace/missing.md" }),
        readFile({ path: "/etc/passwd" }),
      ].join(" "),
    );

    const [binary, missing, outside] = fileParts(thread, "computer__read_file");
    expect(binary).toMatchObject({
      state: "output-available",
      output: { binary: true, sizeBytes: 8, mime: "application/octet-stream" },
    });
    expect(missing).toMatchObject({
      state: "output-available",
      output: { error: "path_not_found" },
    });
    expect(outside).toMatchObject({
      state: "output-available",
      output: { error: "invalid_input" },
    });
    expect(reply).toContain("Done after 3 tool results");

    const { run, calls } = await latestRun(botId);
    expect(run).toMatchObject({ status: "succeeded", readUntrusted: true });
    expect(calls.map((call) => [call.ok, call.errorCode])).toEqual([
      [true, null],
      [false, "path_not_found"],
      [false, "invalid_input"],
    ]);
  });

  it("edit_conflict：oldText 不唯一且没给 replaceAll，文件不动；replaceAll 替换全部", async () => {
    const botId = await createBot();
    await scriptComputer({ fileContents: { [`/workspace/${botId}/a.py`]: "a\nb\na\n" } });

    const conflict = await chat(botId, editFile({ path: "a.py", oldText: "a", newText: "A" }));
    expect(fileParts(conflict.thread, "computer__edit_file")[0]).toMatchObject({
      output: { error: "edit_conflict" },
    });
    const { run, calls } = await latestRun(botId);
    expect(calls[0]).toMatchObject({ ok: false, errorCode: "edit_conflict" });
    expect(run.readUntrusted).toBe(true);

    const secondBot = await createBot();
    await scriptComputer({ fileContents: { [`/workspace/${secondBot}/a.py`]: "a\nb\na\n" } });
    const all = await chat(
      secondBot,
      editFile({ path: "a.py", oldText: "a", newText: "A", replaceAll: true }),
    );
    expect(
      (fileParts(all.thread, "computer__edit_file")[0]!["output"] as { replacements: number })
        .replacements,
    ).toBe(2);
  });

  it("写 / 改会超工作区 5 GB → disk_full，一个字节都不落盘", async () => {
    const botId = await createBot();
    await scriptComputer({
      fileContents: { [`/workspace/${botId}/a.txt`]: "hello\n" },
      workspaceUsedBytes: 5 * 1024 * 1024 * 1024,
    });

    const { thread } = await chat(
      botId,
      [
        writeFile({ path: "new.txt", content: "x" }),
        editFile({ path: "a.txt", oldText: "hello", newText: "hello world" }),
      ].join(" "),
    );

    expect(fileParts(thread, "computer__write_file")[0]).toMatchObject({
      output: { error: "disk_full" },
    });
    expect(fileParts(thread, "computer__edit_file")[0]).toMatchObject({
      output: { error: "disk_full" },
    });
    const state = await computerState();
    expect(state.files).not.toContain(`/workspace/${botId}/new.txt`);
    expect(state.files).toContain(`/workspace/${botId}/a.txt`);
  });

  it("文件工具计入每 Run 12 次 tool 调用预算（同一套闸）", async () => {
    const botId = await createBot();
    const calls = Array.from({ length: 12 }, () => readFile({ path: "missing.md" })).join(" ");
    const { thread } = await chat(botId, calls);
    expect(fileParts(thread, "computer__read_file")).toHaveLength(12);
    const { run, calls: recorded } = await latestRun(botId);
    expect(run.status).toBe("succeeded");
    expect(recorded).toHaveLength(12);
  });

  it("权益关掉：文件工具不可见、调用被拒，机器不起来", async () => {
    await fakeServer().setEntitlement(FILES_OWNER.userId, COMPUTER_OFF);
    const tools = await chat(await createBot(), "[tools]");
    expect(tools.reply).not.toContain("computer__read_file");
    expect(tools.reply).not.toContain("computer__write_file");
    expect(tools.reply).not.toContain("computer__edit_file");

    const { thread } = await chat(await createBot(), writeFile({ path: "a.txt", content: "x" }));
    expect(
      fileParts(thread, "computer__write_file").filter(
        (part) => part["state"] === "output-available",
      ),
    ).toEqual([]);
    expect(await computerState()).toMatchObject({ boots: 0, execs: [] });
  });

  it("exec 跑完轮转完整日志：只留最近 100 份（新的在最前，最旧的被删）", async () => {
    const botId = await createBot();
    const existing = Array.from(
      { length: 105 },
      (_, index) => `/workspace/.sigla/logs/old-${String(index)}.log`,
    );
    await scriptComputer({ logs: existing });
    const { thread } = await chat(botId, exec({ command: "echo hi" }));
    expect(execParts(thread)[0]).toMatchObject({ output: { exitCode: 0 } });
    const state = await computerState();
    expect(state.logs).toHaveLength(100);
    expect(state.logs).toContain("/workspace/.sigla/logs/old-104.log");
    expect(state.logs).not.toContain(existing[0]);
    expect(state.logs.at(-1)).toMatch(/\/workspace\/\.sigla\/logs\/[^/]+\.log$/);
  });

  it("线程帧序列正常（读文件那条也在同一线程里）", async () => {
    const botId = await createBot();
    const { frames } = await chat(botId, readFile({ path: "missing.md" }));
    expect(frames.some((frame) => isThreadFrame(frame))).toBe(true);
    expect(mergedThread(frames).at(-1)?.["role"]).toBe("assistant");
  });
});
