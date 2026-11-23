import type { BrowserContext, Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import { installBotThreadMock, type MockBot, type MockMessage } from "../mocks/botThreadMock";
import { installStrategyMock } from "../mocks/strategyMock";

/**
 * 外部服务 connector 曳光弹（SIGLA-2391，ADR-0295 §5 §6；待确认 SIGLA-2393 / ADR-0302；一键连接 ADR-0335）：连接页 Add 段点 Connect
 * Google Calendar 即开授权弹窗 → 假 Google 同意 → 共用回调 → 弹窗落到本 origin 的 `/connect-done.html#c=<完成码>`，同源广播把完成码
 * 交回发起页 → 自动用默认别名确认（不读账号、不出确认步）→ 新连接对所有 bot 默认 Read → 聊天问「今天有什么会」→ 线程里 `tool_search`
 * 加载 + 读日程 → 回答。
 *
 * 后端是确定性 mock：bot HTTP / 线程 WS 用 `botThreadMock`，本 spec 在其上叠「连接」端点与授权弹窗（假 Google 授权页 + bot 的
 * `/connect/callback`、`/connect/done`）。服务端真实行为（PKCE、加密 state、nonce 一次性、刷新、出网边界、tool_search 真加载与真读
 * 日程）由 apps/bot 的 `connector.integration.test.ts` 在真 workerd 里对假 Google 断言。
 */

const BOT_ORIGIN = "http://localhost:8788";
const BOT: MockBot = { botId: "bot-calendar", name: "Assistant", messages: [] };
const CONNECTION_ID = "c0ffee00-0000-4000-8000-000000000001";
const DRAFT_ID = "d0d0d0d0-0000-4000-8000-000000000001";
const COMPLETION_CODE = "e2eCompletionCode_".padEnd(43, "x");
const AUTHORIZE_URL =
  "https://accounts.google.com/o/oauth2/v2/auth?client_id=e2e&response_type=code&state=v1.e2e&code_challenge=x&code_challenge_method=S256&redirect_uri=http%3A%2F%2Flocalhost%3A8788%2Fv1%2Fconnect%2Fcallback";

const HL_CONNECTION = {
  connectionId: "hl",
  connectorId: "hl",
  title: "Hyperliquid",
  alias: "hl",
  externalAccount: null,
  status: "active",
  builtin: true,
  writable: true,
  writeAuthorized: true,
  grants: [{ botId: BOT.botId, level: "write", writeMode: "ask" }],
};
const CALENDAR_CONNECTION = {
  connectionId: CONNECTION_ID,
  connectorId: "google_calendar",
  title: "Google Calendar",
  alias: "trader",
  externalAccount: "trader@example.com",
  status: "active",
  builtin: false,
  writable: true,
  writeAuthorized: false,
  grants: [{ botId: BOT.botId, level: "read", writeMode: "ask" }],
};

/** 「连接」端点 + 授权弹窗的服务端状态。 */
async function installConnectMock(page: Page, context: BrowserContext) {
  const state = {
    called: false,
    connected: false,
    authorizeBodies: [] as unknown[],
    reviewBodies: [] as unknown[],
    confirmBodies: [] as unknown[],
    draftPolls: 0,
  };
  const draftView = () => ({
    draftId: DRAFT_ID,
    connectorId: "google_calendar",
    status: state.connected ? "active" : state.called ? "confirming" : "pending",
    connectionId: state.connected ? CONNECTION_ID : null,
    reconnected: false,
    failure: null,
    externalAccount: state.connected ? "trader@example.com" : null,
    alias: state.connected ? "trader" : null,
  });
  await page.route(
    /^http:\/\/(localhost|127\.0\.0\.1):8788\/v1\/(connectors|connections)(\/.*)?$/,
    (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      const path = new URL(request.url()).pathname.replace(/^\/v1/, "");
      if (path === "/connectors") {
        return route.fulfill({
          json: {
            connectors: [
              {
                connectorId: "google_calendar",
                title: "Google Calendar",
                provider: "Google",
                connected: state.connected ? 1 : 0,
                limit: 5,
              },
            ],
          },
        });
      }
      if (path === "/connections") {
        return route.fulfill({
          json: {
            connections: state.connected ? [HL_CONNECTION, CALENDAR_CONNECTION] : [HL_CONNECTION],
          },
        });
      }
      if (path === "/connections/google_calendar/authorize" && request.method() === "POST") {
        state.authorizeBodies.push(request.postDataJSON());
        return route.fulfill({ json: { draftId: DRAFT_ID, authorizeUrl: AUTHORIZE_URL } });
      }
      if (path === `/connections/drafts/${DRAFT_ID}/review` && request.method() === "POST") {
        state.reviewBodies.push(request.postDataJSON());
        return route.fulfill({
          json: {
            draft: { ...draftView(), externalAccount: "trader@example.com", alias: "trader" },
          },
        });
      }
      if (path === `/connections/drafts/${DRAFT_ID}/confirm` && request.method() === "POST") {
        state.confirmBodies.push(request.postDataJSON());
        state.connected = true;
        return route.fulfill({ json: { draft: draftView() } });
      }
      if (path === `/connections/drafts/${DRAFT_ID}`) {
        state.draftPolls += 1;
        return route.fulfill({ json: { draft: draftView() } });
      }
      return route.fallback();
    },
  );
  // 弹窗是同一 context 的另一页：授权页与回调都挂在 context 上。
  await context.route("https://accounts.google.com/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Fake Google</title><a id="allow" href="${BOT_ORIGIN}/v1/connect/callback?state=v1.e2e&code=4%2Fe2e&iss=https%3A%2F%2Faccounts.google.com">Allow</a>`,
    }),
  );
  await context.route(`${BOT_ORIGIN}/v1/connect/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/v1/connect/callback") {
      // 新账号停在待确认：回调把弹窗送回发起页 origin 的「已完成」静态页，完成码在 fragment 里（ADR-0302）。
      state.called = true;
      const webOrigin = new URL(page.url()).origin;
      return route.fulfill({
        status: 302,
        headers: { location: `${webOrigin}/connect-done.html#c=${COMPLETION_CODE}` },
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Done</title><p>You can close this window</p><script>setTimeout(function(){window.close()},300)</script>",
    });
  });
  return state;
}

/** 模型回合：`tool_search` 加载 → 读日程 → 作答（形态照 AI SDK 的 tool part）。 */
function assistantTurn(): MockMessage {
  return {
    id: "a-calendar",
    role: "assistant",
    parts: [
      {
        type: "tool-tool_search",
        toolCallId: "call-search",
        state: "output-available",
        input: { query: "calendar meetings today" },
        output: { loaded: ["google_calendar__list_events"] },
      },
      {
        type: "tool-google_calendar__list_events",
        toolCallId: "call-events",
        state: "output-available",
        input: {
          timeMin: "2026-11-14T00:00:00+08:00",
          timeMax: "2026-11-15T00:00:00+08:00",
          detail: "titles",
        },
        output: {
          connector: "google_calendar",
          events: [
            {
              eventId: "standup",
              title: "Trading desk standup",
              start: "2026-11-14T10:00:00+08:00",
            },
            {
              eventId: "review",
              title: "Risk review with Bob",
              start: "2026-11-14T14:00:00+08:00",
            },
          ],
        },
      },
      {
        type: "text",
        text: "You have 2 meetings today: Trading desk standup at 10:00 and Risk review with Bob at 14:00.",
      },
    ],
  };
}

test("连接 Google Calendar → 默认 Read → 聊天问今天的会 → 读到日程", async ({ page, context }) => {
  // 登录后全局布局会连社交收件箱的 WS / 拉群头；与本旅程无关，认领下来保持静默（同 strategy-deployment-assembly）。
  await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
  await page.route("**/api/social/v1/inbox/group-heads**", (route) =>
    route.fulfill({ json: { groups: [], at: new Date().toISOString() } }),
  );
  const thread = await installBotThreadMock(page, { bots: [BOT] });
  // bot 页右栏会拉这个 bot 建的策略（与本旅程无关）。
  await installStrategyMock(page);
  const server = await installConnectMock(page, context);

  await page.goto("/en-US/bot/connections");
  const add = page.getByTestId("bot-connections-add");
  await expect(add).toContainText("Google Calendar", { timeout: 60_000 });
  // 一键连接：点 Connect 即开授权弹窗，所有 bot 默认 Read（ADR-0335）。
  const popupOpened = page.waitForEvent("popup");
  await page.getByTestId("bot-connect-google_calendar").click();
  const popup = await popupOpened;
  const dialog = page.getByTestId("bot-connect-dialog");
  await expect(dialog).toContainText("Connect Google Calendar");
  await expect(dialog.getByTestId("bot-connect-waiting")).toContainText("Waiting for Google");
  expect(server.authorizeBodies).toEqual([{ bots: [BOT.botId], client: "web" }]);

  await popup.waitForURL(/accounts\.google\.com/);
  await popup.locator("#allow").click();
  // 「已完成」页把完成码同源广播回本页后自关。
  await expect.poll(() => popup.isClosed(), { timeout: 10_000 }).toBe(true);

  // 新账号：完成码一到即用默认别名确认（不传别名、不读账号）。
  await expect
    .poll(() => server.confirmBodies, { timeout: 10_000 })
    .toEqual([{ code: COMPLETION_CODE }]);
  expect(server.reviewBodies).toEqual([]);

  // 草稿轮询到 active：关对话框、跳到新连接、bot 默认 Read；Add 段里不再有它。
  await expect(dialog).toHaveCount(0, { timeout: 10_000 });
  await expect(page).toHaveURL(new RegExp(`/bot/connections/${CONNECTION_ID}$`));
  const detail = page.getByTestId(`bot-connection-${CONNECTION_ID}`);
  await expect(detail.getByTestId("bot-connection-subtitle")).toHaveText(
    "trader · trader@example.com",
  );
  await expect(detail.getByTestId(`grant-${CONNECTION_ID}-${BOT.botId}-read`)).toHaveAttribute(
    "data-state",
    "on",
  );
  await expect(page.getByTestId("bot-connections-add")).toHaveCount(0);

  // 聊天：发问 → 线程里 tool_search 加载、读日程、作答。
  await page.goto(`/en-US/bot/${BOT.botId}`);
  // 线程 WS 连上之前回车不发：等首帧同步（空线程提示）出来再发。
  await expect(page.getByTestId("bot-thread-empty")).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    await page.getByTestId("bot-composer").fill("What meetings do I have today?");
    await page.getByTestId("bot-composer").press("Enter");
    expect(thread.chatFrames.length).toBeGreaterThan(0);
  }).toPass({ timeout: 15_000 });
  expect(thread.chatFrames[0]).toContain("What meetings do I have today?");
  thread.pushDelta(BOT.botId, [
    {
      id: "u-calendar",
      role: "user",
      parts: [{ type: "text", text: "What meetings do I have today?" }],
    },
    assistantTurn(),
  ]);
  await expect(page.getByTestId("bot-thread")).toContainText("Trading desk standup at 10:00");
});
