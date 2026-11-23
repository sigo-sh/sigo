import { describe, expect, it } from "vitest";

import { desktopCommandFinishedPrompt } from "./desktopBackgroundCommands";

// 后台命令结束唤起 bot 的提示（ADR-0277 §6，SIGLA-2256）：执行器交回执的终态让 bot 读输出尾部；DO 侧推断的终态（电脑已不可达）
// 带上结束原因、标明输出不可得。
describe("desktopCommandFinishedPrompt", () => {
  it("执行器交回的终态：退出码 + 让 bot 读输出尾部", () => {
    const prompt = desktopCommandFinishedPrompt({
      commandId: "c1",
      nodeName: "MacBook Pro",
      status: { state: "exited", exitCode: 2, killedReason: null },
    });
    expect(prompt).toContain("exited with code 2");
    expect(prompt).toContain('desktop__command_output (commandId "c1", no cursor)');
  });

  it.each([
    ["removed", "removed from Sigla"],
    ["disabled", "turned off remotely"],
    ["desktop_unavailable", "paused all bots' access"],
  ] as const)("DO 推断的终态 %s：带原因、输出不可得、不让读输出", (reason, phrase) => {
    const prompt = desktopCommandFinishedPrompt({
      commandId: "c1",
      nodeName: "MacBook Pro",
      status: { state: "killed", exitCode: null, killedReason: reason },
      outputAvailable: false,
    });
    expect(prompt).toContain(`It was stopped (${reason}).`);
    expect(prompt).toContain(phrase);
    expect(prompt).toContain("Its output is not available: do not call desktop__command_output");
    expect(prompt).not.toContain("no cursor");
  });
});
