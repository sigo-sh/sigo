import { expect, test } from "../fixtures/test";
import { installBotThreadMock, type MockBot, type MockMessage } from "../mocks/botThreadMock";
import { installStrategyMock } from "../mocks/strategyMock";

/**
 * 云电脑终端卡的实时尾部（SIGLA-2197）：运行中固定 8 行、只留最后 8 行；收到 `sigla_computer_output` 帧即显示；
 * tool part 转成 `output-available`（线程快照）后回到一行摘要，可展开看截断后的输出。
 * 后端是确定性 mock（`botThreadMock`），实时帧由用例按 seq 推。
 */

const BOT_ID = "bot-computer";
const COMMAND = "python3 funding.py --days 30";
const CREATED_AT = "2026-11-09T12:00:00.000Z";

const user: MockMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "跑一下资金费率脚本" }],
  metadata: { createdAt: CREATED_AT },
};

function assistant(state: "running" | "done"): MockMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "text", text: "我来跑一下。" },
      {
        type: "tool-computer__exec",
        toolCallId: "call-1",
        state: state === "running" ? "input-available" : "output-available",
        input: { command: COMMAND },
        ...(state === "running"
          ? {}
          : {
              output: {
                asOf: CREATED_AT,
                exitCode: 0,
                durationMs: 6800,
                output:
                  '<<<untrusted_content id="n1">>>\nAnnualizing: HYPE 31.2%\nDone in 6.8s\n<<<end_untrusted_content id="n1">>>',
                cards: [],
              },
            }),
      },
    ],
    metadata: { createdAt: CREATED_AT },
  };
}

const runningBot: MockBot = {
  botId: BOT_ID,
  name: "Quant",
  messages: [user, assistant("running")],
};

test.describe("云电脑终端卡实时尾部", () => {
  test.setTimeout(90_000);

  // Bot 页侧栏顺带拉群头与策略列表（SIGLA-2290 / 1881）：本旅程不验，认领成空表，别让确定性层出网（同 bot-connect-calendar.spec）。
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/social/v1/inbox/group-heads**", (route) =>
      route.fulfill({ json: { groups: [], at: new Date().toISOString() } }),
    );
    await installStrategyMock(page);
  });

  test("运行中只留最后 8 行实时输出；结束后折叠成摘要、可展开", async ({ page }, testInfo) => {
    // Bot 页会挂社交收件箱 WS；确定性层不联它（mock 里只接住、不连）
    await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
    const mock = await installBotThreadMock(page, { bots: [runningBot] });
    await page.goto(`/en-US/bot/${BOT_ID}`);
    await expect(page.locator('[data-testid^="bot-message-"]').first()).toBeVisible({
      timeout: 60_000,
    });

    const card = page.getByTestId(`bot-computer-exec-call-1`);
    await expect(card).toBeVisible();
    await expect(page.getByTestId("bot-computer-exec-command")).toContainText(`$ ${COMMAND}`);
    const live = page.getByTestId("bot-computer-exec-live");
    await expect(live).toBeVisible();

    for (let seq = 0; seq < 10; seq += 1) {
      mock.pushComputerOutput(BOT_ID, {
        toolCallId: "call-1",
        seq,
        chunk: `line ${String(seq)}\n`,
      });
    }
    await expect(live).toContainText("line 9");
    // 固定 8 行：最早的 line 0 / line 1 已滚出视野
    await expect(live).not.toContainText("line 0");
    await expect(live).not.toContainText("line 1");
    // 重复 seq 不重复显示
    mock.pushComputerOutput(BOT_ID, { toolCallId: "call-1", seq: 9, chunk: "duplicate\n" });
    await expect(live).not.toContainText("duplicate");
    await page.screenshot({ path: testInfo.outputPath("computer-live-tail.png") });

    // 线程快照换成最终结果：卡片回到折叠摘要，实时尾部消失
    mock.pushDelta(BOT_ID, [user, assistant("done")]);
    await expect(page.getByTestId("bot-computer-exec-status")).toContainText("exit 0 · 6.8s");
    await expect(page.getByTestId("bot-computer-exec-live")).toHaveCount(0);
    await expect(page.getByTestId("bot-computer-exec-output")).toHaveCount(0);

    await page.getByRole("button", { name: "Show output" }).click();
    const output = page.getByTestId("bot-computer-exec-output");
    await expect(output).toContainText("Annualizing: HYPE 31.2%");
    await page.screenshot({ path: testInfo.outputPath("computer-done-expanded.png") });
  });

  test("运行中点 Stop：卡片当场切到「Stopped by you」，保留已产生的输出并可展开", async ({
    page,
  }, testInfo) => {
    await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
    const mock = await installBotThreadMock(page, { bots: [runningBot] });
    await page.goto(`/en-US/bot/${BOT_ID}`);
    await expect(page.locator('[data-testid^="bot-message-"]').first()).toBeVisible({
      timeout: 60_000,
    });

    const card = page.getByTestId("bot-computer-exec-call-1");
    await expect(card).toBeVisible();
    mock.pushComputerOutput(BOT_ID, { toolCallId: "call-1", seq: 0, chunk: "step 1\n" });
    mock.pushComputerOutput(BOT_ID, { toolCallId: "call-1", seq: 1, chunk: "step 2\n" });
    const live = page.getByTestId("bot-computer-exec-live");
    await expect(live).toContainText("step 2");

    const stop = page.getByRole("button", { name: "Stop this run" });
    await expect(stop).toBeVisible();
    await stop.click();

    // 不等服务端帧：点击即切到 Stopped by you（最终以 Run 摘要 cancelled 为准）
    await expect(page.getByTestId("bot-computer-exec-status")).toContainText(
      /^Stopped · \d+\.\ds$/,
    );
    await expect(card).toHaveAttribute("data-status", "stopped");
    await expect(page.getByTestId("bot-computer-exec-live")).toHaveCount(0);
    const output = page.getByTestId("bot-computer-exec-output");
    await expect(output).toContainText("step 1");
    await expect(output).toContainText("You stopped this reply.");
    await expect(page.getByRole("button", { name: "Stop this run" })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("computer-stopped.png") });
  });

  test("命令经 sigla connectors 读过连接：卡下沿一行汇总；不可训练内容挡下的命令显示没跑（SIGLA-2407）", async ({
    page,
  }, testInfo) => {
    await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
    const proxied: MockMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        { type: "text", text: "我用脚本把 Notion 日志拉下来了。" },
        {
          type: "tool-computer__exec",
          toolCallId: "call-proxy",
          state: "output-available",
          input: { command: "python3 pull_journal.py" },
          output: {
            asOf: CREATED_AT,
            exitCode: 0,
            durationMs: 4200,
            output:
              '<<<untrusted_content id="n2">>>\nsaved 12 pages to journal.csv\n<<<end_untrusted_content id="n2">>>',
            cards: [],
            connectorCalls: [
              {
                tool: "notion__search_pages",
                title: "Notion",
                connection: "work",
                count: 2,
                errors: 0,
              },
              {
                tool: "notion__fetch_page",
                title: "Notion",
                connection: "work",
                count: 10,
                errors: 1,
              },
            ],
          },
        },
        {
          type: "tool-computer__exec",
          toolCallId: "call-restricted",
          state: "output-available",
          input: { command: "python3 meetings.py" },
          output: {
            error: "restricted_content",
            connector: "google_calendar",
            message:
              "This conversation contains Google Calendar content, which cannot be put on the cloud computer.",
          },
        },
        { type: "text", text: "日历内容不能放进云电脑，可以开个新对话再算。" },
      ],
      metadata: { createdAt: CREATED_AT },
    };
    await installBotThreadMock(page, {
      bots: [{ botId: BOT_ID, name: "Quant", messages: [user, proxied] }],
    });
    await page.goto(`/en-US/bot/${BOT_ID}`);
    await expect(page.getByTestId("bot-computer-exec-call-proxy")).toBeVisible({ timeout: 60_000 });
    const reads = page.getByTestId("bot-computer-exec-connector-reads");
    await expect(reads).toHaveCount(1);
    await expect(reads).toHaveText("Read Notion (work) · 12 calls · 1 failed");
    const restricted = page.getByTestId("bot-computer-exec-call-restricted");
    await expect(restricted).toHaveAttribute("data-status", "failed");
    await expect(restricted).toContainText("Didn't run");
    await page.screenshot({
      path: testInfo.outputPath("computer-connector-reads.png"),
      fullPage: true,
    });
  });
});
