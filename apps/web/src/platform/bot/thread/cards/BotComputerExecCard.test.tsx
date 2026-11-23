// @vitest-environment jsdom
// 云电脑终端卡（SIGLA-2196 / 2197）：运行中实时尾部（固定 8 行、只留尾部）/ 完成折叠 → 展开 / 非零退出码与超时默认展开 /
// Computer unavailable（含 busy）/ 没跑成。SIGLA-2199：状态行（启动中 / 待机 / 环境已重建）与意外停机卡。
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ComputerExecView } from "@sigla/execution-target";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotComputerExecCard, BotComputerStatusLine } from "./BotComputerExecCard";

const COMMAND = "python3 funding.py --coins BTC,ETH,HYPE --days 30";

/** 夹具可省 `environmentRebuilt` / `executionTarget`（缺省 null / 云电脑）。 */
type ViewFixture = ComputerExecView extends infer View
  ? View extends ComputerExecView
    ? Omit<View, "environmentRebuilt" | "executionTarget" | "connectorReads"> & {
        environmentRebuilt?: ComputerExecView["environmentRebuilt"];
        connectorReads?: ComputerExecView["connectorReads"];
        executionTarget?: ComputerExecView["executionTarget"];
      }
    : never
  : never;

function renderCard(
  view: ViewFixture,
  liveTail?: string,
  starting?: boolean,
  extra: { onStop?: () => void; stoppedByRun?: boolean } = {},
) {
  return render(
    <BotComputerExecCard
      view={
        {
          environmentRebuilt: null,
          executionTarget: { kind: "computer" },
          connectorReads: [],
          ...view,
        } as ComputerExecView
      }
      liveTail={liveTail}
      starting={starting ?? false}
      stoppedByRun={extra.stoppedByRun ?? false}
      {...(extra.onStop === undefined ? {} : { onStop: extra.onStop })}
    />,
  );
}

describe("BotComputerExecCard", () => {
  it("命令经 sigla connectors 读过连接：卡下沿一行汇总（SIGLA-2407）；没读过不出", () => {
    const view = {
      toolCallId: "c1",
      command: COMMAND,
      status: "exited",
      exitCode: 0,
      failed: false,
      durationMs: 1200,
      lines: [],
      truncated: null,
      defaultOpen: false,
    } as const;
    const { unmount } = renderCard({
      ...view,
      connectorReads: [
        { connector: "notion", title: "Notion", connection: "work", count: 12, errors: 1 },
        { connector: "notion", title: "Notion", connection: "", count: 1, errors: 0 },
      ],
    });
    const line = screen.getByTestId("bot-computer-exec-connector-reads");
    expect(line.textContent).toContain("Read Notion (work) · 12 calls · 1 failed");
    expect(line.textContent).toContain("Read Notion · 1 call");
    unmount();
    renderCard(view);
    expect(screen.queryByTestId("bot-computer-exec-connector-reads")).toBeNull();
  });

  it("运行中：命令 + 耗时走字，显示实时尾部（固定 8 行，只留最后 8 行），没有展开按钮", () => {
    renderCard(
      { toolCallId: "c1", command: COMMAND, status: "running" },
      "l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nl9\nl10\n",
    );
    expect(screen.getByTestId("bot-computer-exec-command").textContent).toContain(`$ ${COMMAND}`);
    // 耗时从 0s 起算（本地计时，重连后重新起算；最终耗时以结果为准）
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toMatch(/^\d+s$/);
    expect(screen.getByLabelText("Running")).toBeTruthy();
    const live = screen.getByTestId("bot-computer-exec-live");
    expect(live.textContent.startsWith("l3")).toBe(true);
    expect(live.textContent).not.toContain("l2");
    expect(live.textContent).toContain("l10");
    expect(screen.queryByTestId("bot-computer-exec-output")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("运行中还没有输出：尾部区是空的（固定高度，不占位文案）", () => {
    renderCard({ toolCallId: "c1", command: COMMAND, status: "running" });
    expect(screen.getByTestId("bot-computer-exec-live").textContent).toBe("");
  });

  it("运行中显示 Stop：点后当场切到「Stopped by you」并回调取消所在 Run", async () => {
    const onStop = vi.fn();
    renderCard(
      { toolCallId: "c1", command: COMMAND, status: "running" },
      "step 1\nstep 2\n",
      false,
      { onStop },
    );
    expect(screen.getByLabelText("Running")).toBeTruthy();
    const stop = screen.getByRole("button", { name: "Stop this run" });
    expect(stop.getAttribute("title")).toBe("Stops the whole reply and the command");

    await userEvent.click(stop);
    expect(onStop).toHaveBeenCalledTimes(1);
    const card = screen.getByTestId("bot-computer-exec-c1");
    expect(screen.getByTestId("bot-card-execution-target").textContent).toBe(
      "On the cloud computer",
    );
    expect(card.dataset["status"]).toBe("stopped");
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toMatch(
      /^Stopped · \d+\.\ds$/,
    );
    expect(screen.getByLabelText("Stopped")).toBeTruthy();
    // 实时尾部换成已产生输出的展开块 + 说明，不再有 Stop
    expect(screen.queryByTestId("bot-computer-exec-live")).toBeNull();
    const output = screen.getByTestId("bot-computer-exec-output");
    expect(output.textContent).toContain("step 1");
    expect(output.textContent).toContain("You stopped this reply.");
    expect(screen.queryByRole("button", { name: "Stop this run" })).toBeNull();
  });

  it("刷新后 Run 已取消（线程摘要 status = cancelled）：运行中的卡同样显示 Stopped by you，且没有 Stop 按钮", () => {
    renderCard({ toolCallId: "c1", command: COMMAND, status: "running" }, "step 1\n", false, {
      stoppedByRun: true,
    });
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toBe("Stopped");
    const output = screen.getByTestId("bot-computer-exec-output");
    expect(output.textContent).toContain("step 1");
    expect(output.textContent).toContain("You stopped this reply.");
    expect(screen.queryByRole("button", { name: "Stop this run" })).toBeNull();
  });

  it("点 Stop 后服务端把工具结果刷成 exit 137（SIGKILL）：卡片仍是 Stopped by you，不翻回 exited", async () => {
    const onStop = vi.fn();
    const { rerender } = renderCard(
      { toolCallId: "c1", command: COMMAND, status: "running" },
      "step 1\nstep 2\n",
      false,
      { onStop },
    );
    await userEvent.click(screen.getByRole("button", { name: "Stop this run" }));

    rerender(
      <BotComputerExecCard
        view={{
          toolCallId: "c1",
          command: COMMAND,
          status: "exited",
          exitCode: 137,
          failed: true,
          durationMs: 6900,
          lines: [{ text: "step 1", error: false }],
          truncated: null,
          defaultOpen: true,
          environmentRebuilt: null,
          executionTarget: { kind: "computer" },
          connectorReads: [],
        }}
        liveTail={undefined}
        starting={false}
        stoppedByRun={false}
      />,
    );
    expect(screen.getByTestId("bot-computer-exec-c1").dataset["status"]).toBe("stopped");
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toMatch(/^Stopped · /);
    const output = screen.getByTestId("bot-computer-exec-output");
    expect(output.textContent).toContain("step 1");
    expect(output.textContent).toContain("You stopped this reply.");
    // 不按失败红字显示 exit 137
    expect(screen.getByLabelText("Stopped")).toBeTruthy();
  });

  it("刷新后 Run 已取消、卡上是被 SIGKILL 的 exit 137：同样显示 Stopped by you，耗时用工具结果的 durationMs", () => {
    renderCard(
      {
        toolCallId: "c1",
        command: COMMAND,
        status: "exited",
        exitCode: 137,
        failed: true,
        durationMs: 6900,
        lines: [{ text: "step 1", error: false }],
        truncated: null,
        defaultOpen: true,
      },
      undefined,
      false,
      { stoppedByRun: true },
    );
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toBe("Stopped · 6.9s");
    expect(screen.getByTestId("bot-computer-exec-output").textContent).toContain(
      "You stopped this reply.",
    );
  });

  it("取消的 Run 里已正常结束的 exec（exit 0）不误标 Stopped by you", () => {
    renderCard(
      {
        toolCallId: "c1",
        command: COMMAND,
        status: "exited",
        exitCode: 0,
        failed: false,
        durationMs: 6800,
        lines: [],
        truncated: null,
        defaultOpen: false,
      },
      undefined,
      false,
      { stoppedByRun: true },
    );
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toContain("exit 0 · 6.8s");
    expect(screen.queryByText("You stopped this reply.")).toBeNull();
  });

  it("完成（exit 0）：折叠成一行摘要「exit 0 · 6.8s」，点开看输出与按行的截断说明，再点收起", async () => {
    renderCard(
      {
        toolCallId: "c1",
        command: COMMAND,
        status: "exited",
        exitCode: 0,
        failed: false,
        durationMs: 6800,
        lines: [
          { text: "Annualizing: HYPE 31.2%", error: false },
          { text: "Done in 6.8s", error: false },
        ],
        truncated: { shownChars: 16000, totalChars: 84000, shownLines: 40, totalLines: 1284 },
        defaultOpen: false,
      },
      "stale live tail",
    );
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toContain("exit 0 · 6.8s");
    expect(screen.queryByTestId("bot-computer-exec-output")).toBeNull();
    // 结束态以线程里的最终结果为准：不再显示实时尾部
    expect(screen.queryByTestId("bot-computer-exec-live")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Show output" }));
    const output = screen.getByTestId("bot-computer-exec-output");
    expect(output.textContent).toContain("Done in 6.8s");
    expect(output.textContent).toContain("Output trimmed · showing 40 of 1,284 lines");

    await userEvent.click(screen.getByRole("button", { name: "Hide output" }));
    expect(screen.queryByTestId("bot-computer-exec-output")).toBeNull();
  });

  it("非零退出码默认展开，出错行标红", () => {
    renderCard({
      toolCallId: "c1",
      command: COMMAND,
      status: "exited",
      exitCode: 1,
      failed: true,
      durationMs: 2300,
      lines: [
        { text: "Traceback (most recent call last):", error: true },
        { text: "NameError: name 'pd' is not defined", error: true },
      ],
      truncated: null,
      defaultOpen: true,
    });
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toContain("exit 1 · 2.3s");
    expect(screen.getByLabelText("Failed")).toBeTruthy();
    expect(screen.getByText("NameError: name 'pd' is not defined").className).toContain(
      "text-short",
    );
    expect(screen.getByRole("button", { name: "Hide output" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
  });

  it("超时：状态「Timed out · 30s」，默认展开，带已产生的输出与说明", () => {
    renderCard({
      toolCallId: "c1",
      command: COMMAND,
      status: "timeout",
      timeoutSec: 30,
      lines: [{ text: "step 1 of 3", error: false }],
      truncated: null,
      defaultOpen: true,
    });
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toContain("Timed out · 30s");
    const output = screen.getByTestId("bot-computer-exec-output");
    expect(output.textContent).toContain("step 1 of 3");
    expect(output.textContent).toContain("Stopped at the 30 s limit.");
  });

  it("Computer unavailable：一张状态卡，busy 时加「Try again later」", () => {
    const { unmount } = renderCard({
      toolCallId: "c1",
      command: COMMAND,
      status: "unavailable",
      busy: false,
    });
    expect(screen.getByRole("status").textContent).toContain("Computer unavailable");
    expect(screen.getByRole("status").textContent).toContain("This step didn't run.");
    expect(screen.queryByText("Try again later")).toBeNull();
    unmount();

    renderCard({ toolCallId: "c1", command: COMMAND, status: "unavailable", busy: true });
    expect(screen.getByText("Try again later")).toBeTruthy();
  });

  it("没跑成（入参不合法 / 内部错误）：命令 + Didn't run", () => {
    renderCard({ toolCallId: "c1", command: "ls", status: "failed" });
    expect(screen.getByTestId("bot-computer-exec-status").textContent).toContain("Didn't run");
  });

  it("冷启动超过 ~2 s：运行中的卡前一行「Starting computer…」；结束后不再显示", () => {
    const { unmount } = renderCard(
      { toolCallId: "c1", command: COMMAND, status: "running" },
      undefined,
      true,
    );
    expect(screen.getByTestId("bot-computer-status-starting").textContent).toBe(
      "Starting computer…",
    );
    unmount();
    renderCard(
      {
        toolCallId: "c1",
        command: COMMAND,
        status: "exited",
        exitCode: 0,
        failed: false,
        durationMs: 10,
        lines: [],
        truncated: null,
        defaultOpen: false,
      },
      undefined,
      true,
    );
    expect(screen.queryByTestId("bot-computer-status-starting")).toBeNull();
  });

  it("environment.rebuilt（snapshot 过期 / 镜像变更）：卡前一行「Environment rebuilt. Your files are still there.」，不当错误", () => {
    for (const reason of ["snapshot_expired", "image_changed"] as const) {
      const { unmount } = renderCard({
        toolCallId: "c1",
        command: COMMAND,
        status: "exited",
        exitCode: 0,
        failed: false,
        durationMs: 10,
        lines: [],
        truncated: null,
        defaultOpen: false,
        environmentRebuilt: reason,
      });
      expect(screen.getByTestId("bot-computer-status-rebuilt").textContent).toBe(
        "Environment rebuilt. Your files are still there.",
      );
      expect(screen.getByTestId("bot-computer-exec-c1").dataset["status"]).toBe("exited");
      unmount();
    }
  });

  it("environment.rebuilt 且 reason = reset（所有者重置）：文案说文件已清空（SIGLA-2206）", () => {
    renderCard({
      toolCallId: "c1",
      command: COMMAND,
      status: "exited",
      exitCode: 1,
      failed: true,
      durationMs: 10,
      lines: [],
      truncated: null,
      defaultOpen: true,
      environmentRebuilt: "reset",
    });
    expect(screen.getByTestId("bot-computer-status-rebuilt").textContent).toBe(
      "Environment rebuilt. Its files were cleared.",
    );
    expect(screen.getByTestId("bot-computer-exec-c1").dataset["status"]).toBe("exited");
  });

  it("待机状态行：一行灰字「Computer is idle. Your files are kept.」", () => {
    render(<BotComputerStatusLine status="idle" />);
    expect(screen.getByRole("status").textContent).toBe("Computer is idle. Your files are kept.");
  });

  it("意外停机（computer_interrupted）：说明已回到上次待机的现场，没有操作项", () => {
    renderCard({ toolCallId: "c1", command: COMMAND, status: "interrupted" });
    const card = screen.getByTestId("bot-computer-interrupted");
    expect(card.textContent).toContain("Computer stopped unexpectedly");
    expect(card.textContent).toContain(
      "It's back to how it was when it last went idle. Changes after that weren't saved.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});
