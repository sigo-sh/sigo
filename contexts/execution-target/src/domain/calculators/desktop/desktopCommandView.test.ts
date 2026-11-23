import { describe, expect, it } from "vitest";

import type { DesktopCommandCard } from "../../tools/desktop/desktopCards";
import { desktopCommandExecView } from "./desktopCommandView";

const card = (patch: Partial<DesktopCommandCard>): DesktopCommandCard => ({
  kind: "desktop.command",
  command: "npm test",
  cwd: "/Users/me/app",
  status: "exited",
  exitCode: 0,
  durationMs: 3_100,
  timeoutSec: 120,
  side: "desktop",
  executionTarget: { kind: "desktop", nodeId: "n1", name: "MacBook" },
  ...patch,
});

describe("desktopCommandExecView（SIGLA-2255）", () => {
  it("跑完：退出码与耗时照抄，0 默认折叠；输出按行切、出错行标红", () => {
    const view = desktopCommandExecView(card({}), "ok\nError: boom\n", "t1");
    expect(view).toMatchObject({
      toolCallId: "t1",
      command: "npm test",
      status: "exited",
      exitCode: 0,
      failed: false,
      durationMs: 3_100,
      defaultOpen: false,
      environmentRebuilt: null,
      executionTarget: { kind: "desktop", name: "MacBook" },
    });
    expect(view.status === "exited" && view.lines).toEqual([
      { text: "ok", error: false },
      { text: "Error: boom", error: true },
    ]);
  });

  it("非零退出码按失败、默认展开；缺退出码按 1", () => {
    expect(desktopCommandExecView(card({ exitCode: 2 }), "", "t")).toMatchObject({
      exitCode: 2,
      failed: true,
      defaultOpen: true,
    });
    expect(desktopCommandExecView(card({ exitCode: null }), "", "t")).toMatchObject({
      exitCode: 1,
    });
  });

  it("被停止记成 exit 137（云电脑「Stopped」口径）；超时用命令时限、默认展开", () => {
    expect(
      desktopCommandExecView(card({ status: "stopped", exitCode: null }), "", "t"),
    ).toMatchObject({ status: "exited", exitCode: 137 });
    expect(
      desktopCommandExecView(card({ status: "timeout", timeoutSec: 30 }), "", "t"),
    ).toMatchObject({
      status: "timeout",
      timeoutSec: 30,
      defaultOpen: true,
      lines: [],
    });
  });
});
