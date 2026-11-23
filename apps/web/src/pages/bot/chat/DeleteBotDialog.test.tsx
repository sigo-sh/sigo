// @vitest-environment jsdom
// 删 bot 确认（SIGLA-2190，稿 `web-bot-chat` dialog = deleteBot / deleteBotRunning）：它建的策略还有部署在跑时写明会继续运行、列出
// 来，勾「Also stop them」就先逐个停完再删、停不了就不删；没有在跑的只提一句策略留在 Strategies。列表没拉到先不让删，关掉再开回到不勾。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot, type BotView } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot, type StrategyList } from "@sigla/strategy";
import { createTestStrategyRuntime } from "@sigla/strategy/testing";

import { act, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { DeleteBotDialog } from "./DeleteBotDialog";

const mocks = vi.hoisted(() => ({
  /** 这个 bot 建的策略列表；undefined = 一直在拉。真 `useStrategies` / `useBotDeployments` 经 fake runtime 的端点读写。 */
  list: undefined as unknown,
  stopDeployment: vi.fn(),
  /** 删 bot 回执里「因此被自动停用的 skill」。 */
  disabledSkills: [] as { skillId: string; name: string; title: string | null }[],
  toastError: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: Object.assign(mocks.toast, { error: mocks.toastError }),
}));

// 真 `useDeleteBot` 跑在假 apps/bot 上（ADR-0323 §5）：删 = `DELETE /bots/:botId`，回执带被自动停用的 skill。
const botFake = createTestBotRuntime({
  routes: { "DELETE /bots/:botId": () => ({ disabledSkills: mocks.disabledSkills }) },
});
const deleteCalls = () => botFake.calls.filter((call) => call.method === "DELETE");
let restoreFetch: () => void = () => undefined;
const skill = (skillId: string) => ({ skillId, name: skillId, title: null });

const BOT = { botId: "b1", name: "Morning Brief" } as BotView;

const run = (
  id: string,
  mode: "live" | "paper",
  status: "running" | "paused",
  returnPct: string,
) => ({
  deployment: { id, mode, status },
  returnPct,
});

const RUNNING_LIST = {
  scripts: [
    {
      script: { id: "s1", name: "BTC trend rider" },
      activeRuns: [run("d1", "live", "running", "2.31"), run("d2", "paper", "running", "4.86")],
    },
    {
      script: { id: "s2", name: "ETH RSI dip buyer" },
      activeRuns: [run("d3", "paper", "paused", "-1.12")],
    },
  ],
  summary: {},
};

/** 等 fake 端点与 React Query 落定。 */
async function flush() {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderDialog(onDeleted = vi.fn()) {
  const list = mocks.list as StrategyList | undefined;
  const runtime = createTestStrategyRuntime({
    api: {
      ...(list === undefined ? {} : { listStrategies: () => Promise.resolve(list) }),
      stopDeployment: mocks.stopDeployment,
    },
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(strategyRuntimeSlot, runtime),
          bindRuntime(botRuntimeSlot, botFake.runtime),
        ]}
      >
        <DeleteBotDialog
          open
          onOpenChange={vi.fn()}
          session={createTestBotOwnerSession()}
          bot={BOT}
          onDeleted={onDeleted}
        />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  await flush();
  return onDeleted;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list = undefined;
  mocks.disabledSkills = [];
  mocks.stopDeployment.mockResolvedValue({ status: "stopped" });
  botFake.calls.length = 0;
  restoreFetch = botFake.installFetch();
});
afterEach(() => restoreFetch());

describe("DeleteBotDialog", () => {
  it("它建的策略还有部署在跑：写明会继续运行（按策略计数、注明实盘几个），逐个列出", async () => {
    mocks.list = RUNNING_LIST;
    await renderDialog();

    const box = screen.getByTestId("bot-delete-running").textContent;
    expect(box).toContain("Morning Brief created 2 strategies that are still deployed (1 live)");
    expect(box).toContain("They keep running after you delete this bot.");
    expect(box).toContain("BTC trend rider");
    expect(box).toContain("ETH RSI dip buyer");
    expect(box).toContain("Paused");
    expect(screen.getByTestId("bot-delete-confirm").textContent).toBe("Delete");
  });

  it("不勾「Also stop them」：直接删，策略照常运行", async () => {
    mocks.list = RUNNING_LIST;
    await renderDialog();
    fireEvent.click(screen.getByTestId("bot-delete-confirm"));
    await flush();

    expect(mocks.stopDeployment).not.toHaveBeenCalled();
    expect(deleteCalls().map((call) => call.path)).toEqual(["/bots/b1"]);
  });

  it("勾上：按钮变「Delete and stop 3」，先逐个停完（交给 useBotDeployments，实盘平仓）再删", async () => {
    mocks.list = RUNNING_LIST;
    const onDeleted = await renderDialog();
    fireEvent.click(screen.getByTestId("bot-delete-also-stop"));
    expect(screen.getByTestId("bot-delete-confirm").textContent).toBe("Delete and stop 3");

    fireEvent.click(screen.getByTestId("bot-delete-confirm"));
    expect(deleteCalls()).toHaveLength(0);
    await flush();
    expect(mocks.stopDeployment.mock.calls).toEqual([
      ["d1", "close"],
      ["d2", undefined],
      ["d3", undefined],
    ]);
    expect(deleteCalls().map((call) => call.path)).toEqual(["/bots/b1"]);
    expect(onDeleted).toHaveBeenCalledOnce();
    // 没有因此停用的 skill：不出 skill 提示
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("删掉后只给它用的 skill 被自动停用：站内提示一次（单复数分开）（SIGLA-2482）", async () => {
    mocks.list = { scripts: [], summary: {} };
    await renderDialog();
    mocks.disabledSkills = [skill("s1")];
    fireEvent.click(screen.getByTestId("bot-delete-confirm"));
    await flush();
    expect(mocks.toast).toHaveBeenCalledWith(
      "A skill only for Morning Brief was turned off",
      expect.objectContaining({ description: "Pick other bots for it in Skills to use it again." }),
    );
    mocks.disabledSkills = [skill("s1"), skill("s2")];
    fireEvent.click(screen.getByTestId("bot-delete-confirm"));
    await flush();
    expect(mocks.toast).toHaveBeenLastCalledWith(
      "2 skills only for Morning Brief were turned off",
      expect.anything(),
    );
  });

  it("有一个停不了：不删 bot，提示一次", async () => {
    mocks.list = RUNNING_LIST;
    mocks.stopDeployment.mockRejectedValueOnce(new Error("CLOSE_FAILED"));
    await renderDialog();
    fireEvent.click(screen.getByTestId("bot-delete-also-stop"));
    fireEvent.click(screen.getByTestId("bot-delete-confirm"));
    await flush();

    expect(deleteCalls()).toHaveLength(0);
    expect(mocks.toastError).toHaveBeenCalledOnce();
  });

  it("取消后再开：「Also stop them」回到不勾", async () => {
    mocks.list = RUNNING_LIST;
    await renderDialog();
    fireEvent.click(screen.getByTestId("bot-delete-also-stop"));
    expect(screen.getByTestId("bot-delete-confirm").textContent).toBe("Delete and stop 3");

    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.getByTestId("bot-delete-confirm").textContent).toBe("Delete");
  });

  it("这个 Bot 的策略列表还在拉：先不让删，免得漏掉在跑的提示", async () => {
    await renderDialog();
    expect(screen.getByTestId("bot-delete-confirm")).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByTestId("bot-delete-confirm"));
    expect(deleteCalls()).toHaveLength(0);
  });

  it("有策略但都没在跑：只提一句策略留在 Strategies；没有策略：什么都不提", async () => {
    mocks.list = {
      scripts: [{ script: { id: "s1", name: "ETH funding fade" }, activeRuns: [] }],
      summary: {},
    };
    await renderDialog();
    expect(screen.getByText("Its strategies stay in Strategies. None are running.")).toBeTruthy();
    expect(screen.queryByTestId("bot-delete-running")).toBeNull();
  });
});
