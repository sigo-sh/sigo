// @vitest-environment jsdom
// 设置页「Computer」区的重置二次确认（SIGLA-2206，稿 `web-bot-settings` · `resetDialog`）：真实渲染 uikit `confirm`
// 弹层，断言稿面文案与「取消不发请求」。其它用例注入 mock 的 `confirm`（`ComputerSection.test.tsx`），这里不 mock。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { executionTargetRuntimeSlot, type ComputerSettingsView } from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { fireEvent, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { ComputerSection } from "./ComputerSection";

const state = vi.hoisted(() => ({
  view: {
    status: "idle",
    lastResetAt: null,
    lastResetBy: null,
    bannedAt: null,
  } as ComputerSettingsView,
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const SESSION = createTestBotOwnerSession();

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：设置视图 = `GET /computer`，重置 = `POST /computer/reset`。
const fake = createTestBotRuntime({
  routes: { "GET /computer": () => state.view, "POST /computer/reset": () => undefined },
});
let restoreFetch: () => void = () => undefined;
beforeEach(() => {
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("重置二次确认（resetDialog）", () => {
  it("弹层文案说明产物保留；取消不发请求", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(executionTargetRuntimeSlot, fake.runtime),
          ]}
        >
          <ComputerSection session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByTestId("bot-settings-computer-reset"));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Reset computer?");
    expect(dialog.textContent).toContain(
      "Files your bots already shared in chat stay. If a bot is running something now, that step stops.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});
