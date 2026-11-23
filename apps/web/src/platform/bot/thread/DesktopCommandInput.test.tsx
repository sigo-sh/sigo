// @vitest-environment jsdom
// 后台命令结束唤起的输入消息（SIGLA-2256，ADR-0277 §6）：按「你的电脑」来源展示，不当成用户发言、不显示给模型看的英文提示。
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { botChatMessageKindOf } from "@sigla/bot/shell";

import { render } from "@/platform/i18n/renderWithI18n.fixture";

import { DesktopCommandInput } from "./DesktopCommandInput";

const input = (metadata: unknown): UIMessage => ({
  id: "m1",
  role: "user",
  parts: [{ type: "text", text: "[Background command finished] … desktop__command_output …" }],
  metadata,
});

describe("desktop_command 来源的输入消息", () => {
  it("消息种类：有投影（哪条命令）或 Think 自带 source 都按 desktop_command；普通用户消息仍是 user", () => {
    expect(
      botChatMessageKindOf(
        input({
          source: "desktop_command",
          desktopCommand: {
            commandId: "c1",
            nodeId: "n1",
            summary: "claude -p hi",
            state: "exited",
            exitCode: 0,
            killedReason: null,
          },
        }),
      ),
    ).toBe("desktop_command");
    expect(botChatMessageKindOf(input({ source: "desktop_command" }))).toBe("desktop_command");
    expect(botChatMessageKindOf(input(undefined))).toBe("user");
  });

  it("气泡：「Your computer」来源标签 + 结局 + 命令摘要，不出给模型的英文提示", () => {
    const { container } = render(
      <DesktopCommandInput
        input={{
          commandId: "c1",
          nodeId: "n1",
          summary: "claude -p 'fix the failing tests'",
          state: "exited",
          exitCode: 2,
          killedReason: null,
        }}
      />,
    );
    const bubble = container.querySelector('[data-kind="desktop_command"]')!;
    expect(bubble).not.toBeNull();
    expect(bubble.textContent).toContain("Your computer");
    expect(bubble.textContent).toContain("finished with exit code 2");
    expect(bubble.textContent).toContain("claude -p 'fix the failing tests'");
    expect(bubble.textContent).not.toContain("desktop__command_output");
  });

  it("被停：说「was stopped」；没有投影时只说结束了", () => {
    const { container, unmount } = render(
      <DesktopCommandInput
        input={{
          commandId: "c1",
          nodeId: "n1",
          summary: "sleep 100",
          state: "killed",
          exitCode: null,
          killedReason: "stopped",
        }}
      />,
    );
    expect(container.textContent).toContain("was stopped");
    unmount();
    const second = render(<DesktopCommandInput input={null} />);
    expect(second.container.textContent).toContain("ended");
  });
});
