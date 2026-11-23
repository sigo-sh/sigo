/**
 * 交易页下单栏 Bot tab 真旅程（SIGLA-1816，ADR-0201）：扫码登录 → 接模型 + 建 bot → ⌘J 切 Bot tab →
 * 抓聊天帧断言附件只含领域 ID → 挂单行就近入口 → 非交易页 / compact / 侧栏头像。
 *
 * 前置（本地，与 paired-phone-login 同款）：`SIGLA_DEV_BACKEND=local` 起本检出的 web + `apps/server` + `apps/bot`
 *   （默认 API :8787 / Bot :8788，换端口时 `E2E_PAIRING_API_ORIGIN` 跟着改，SIGLA-1843）+ `apps/bot/scripts/fake-provider.mjs`（DeepSeek 替身，
 *   假 key `sk-ok-…`），web 用 DEV_AUTO_AUTH=0。
 *   E2E_TESTNET_WALLET_PRIVATE_KEY = 未入金的一次性 key（扮演手机）；E2E_PAIRING_FUNDER_PRIVATE_KEY = 资金钱包。
 */
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { PERPS_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import { createPhoneStandIn } from "../../phone/phoneStandIn";
import {
  beginSubmissionTracking,
  cancelExactOrder,
  cleanupOrderAttempt,
  readMarkPrice,
  restingOids,
  submissionAttempt,
  submitConfirmed,
} from "../order-lifecycle/testnetOrderHelpers";

const API_ORIGIN = process.env["E2E_PAIRING_API_ORIGIN"] ?? "http://localhost:8787";
const PHONE_KEY = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"] as Hex;
const FUNDER_KEY = process.env["E2E_PAIRING_FUNDER_PRIVATE_KEY"] as Hex | undefined;
const FUND_USD = "20";
const FAKE_DEEPSEEK_KEY = "sk-ok-0123456789abcdefwxyz";
const SHOT_DIR = process.env["E2E_CHECKPOINT_DIR"];

const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

interface ChatBody {
  readonly attachments?: unknown;
  readonly messages?: { readonly parts?: { readonly text?: string }[] }[];
}

test("@live 交易页 Bot tab：⌘J / chip / 帧里附件只含 ID / 挂单行入口 / 非交易页无效", async ({
  page,
}) => {
  test.skip(!FUNDER_KEY, "需提供 E2E_PAIRING_FUNDER_PRIVATE_KEY");
  test.setTimeout(480_000);
  const phone = createPhoneStandIn({ apiOrigin: API_ORIGIN, privateKey: PHONE_KEY });
  const shot = async (name: string) => {
    if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
  };
  // 发出的聊天帧（Think chat 协议）：包 WebSocket.send，只存 `cf_agent_use_chat_request`
  await page.addInitScript(() => {
    const frames: string[] = [];
    Object.assign(window, { __chatFrames: frames });
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data: Parameters<typeof send>[0]) {
      if (typeof data === "string" && data.includes("cf_agent_use_chat_request")) frames.push(data);
      return send.call(this, data);
    };
  });
  const lastChatBody = async (): Promise<ChatBody> =>
    page.evaluate(() => {
      const frames = (window as unknown as { __chatFrames: string[] }).__chatFrames;
      const frame = JSON.parse(frames[frames.length - 1] ?? "{}") as { init?: { body?: string } };
      const body = JSON.parse(frame.init?.body ?? "{}") as Record<string, unknown>;
      delete body["sessionToken"]; // 会话 token 不进断言 / 日志
      return body;
    });

  // ── 扫码登录（未入金只签 siweLogin）──
  await page.goto("/en-US/trade/BTC");
  const login = page.getByTestId("account-popover-connect");
  await expect(login).toHaveAttribute("aria-label", "Log in", { timeout: 90_000 });
  await login.click();
  const dialog = page.getByTestId("pairing-login-dialog");
  await expect(dialog).toBeVisible();
  const pairUrl = await dialog.locator("[data-pair-url]").getAttribute("data-pair-url");
  const pairingId = pairUrl?.split("/pair/")[1] ?? "";
  await phone.login();
  await phone.approve(pairingId, await phone.scan(pairingId));
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // ── 接模型（假 key）+ 建 bot ──
  await page.goto("/en-US/bot/settings");
  await page.getByTestId("bot-models-add-key").click({ timeout: 90_000 });
  await page.getByTestId("bot-models-provider-deepseek").click();
  await page.getByTestId("bot-connect-api-key").fill(FAKE_DEEPSEEK_KEY);
  await page.getByTestId("bot-connect-submit").click();
  await expect(page.getByTestId("bot-models-done")).toBeVisible({ timeout: 30_000 });
  await page.goto("/en-US/bot");
  await expect(page.getByTestId("bot-empty-create")).toBeVisible({ timeout: 90_000 });
  await page.getByTestId("bot-empty-create").click();
  await page.getByTestId("bot-form-name").fill("Scout");
  await page.getByTestId("bot-form-submit").click();
  await expect(page.getByTestId("bot-form-dialog")).toBeHidden({ timeout: 30_000 });

  // ── 入金 → 开启交易 → 转 perps（挂单行需要）──
  const funder = new ExchangeClient({ transport, wallet: privateKeyToAccount(FUNDER_KEY!) });
  const usdc = (await info.spotMeta()).tokens.find((token) => token.name === "USDC");
  await funder.sendAsset({
    destination: phone.address,
    sourceDex: "spot",
    destinationDex: "spot",
    token: `USDC:${usdc!.tokenId}`,
    amount: FUND_USD,
  });
  await expect
    .poll(async () => (await info.userRole({ user: phone.address })).role, { timeout: 60_000 })
    .toBe("user");
  await page.goto("/en-US/trade/BTC");
  const enable = page.getByTestId("gate-enable-trading");
  await expect(enable).toBeVisible({ timeout: 90_000 });
  await enable.click();
  const explainer = page.getByTestId("enable-trading-explainer");
  await explainer.getByTestId("enable-trading-explainer-confirm").click();
  await phone.sign(await phone.waitFor("enableTrading"));
  await expect(explainer).toHaveCount(0, { timeout: 60_000 });
  // 转账 UI 不是本旅程的被测面：手机账户自己的 key 直接把 spot 划到 perps
  await new ExchangeClient({ transport, wallet: privateKeyToAccount(PHONE_KEY) }).usdClassTransfer({
    amount: FUND_USD,
    toPerp: true,
  });
  await expect
    .poll(async () => (await info.clearinghouseState({ user: phone.address })).withdrawable, {
      timeout: 60_000,
    })
    .not.toBe("0.0");
  await page.keyboard.press("Escape");

  // ── 下单栏两个 tab，默认 Order ──
  const tabs = page.getByRole("tablist", { name: "Order panel" });
  await expect(tabs.getByRole("tab")).toHaveText(["Order", "Bot"]);
  await expect(tabs.getByRole("tab", { name: "Order" })).toHaveAttribute("aria-selected", "true");
  await shot("01-order-bot-tabs");

  // ── ⌘J 切 Bot tab；chip 自动带当前 coin；宽度不小于 320 ──
  await page.getByTestId("size-input").fill("0.001"); // 草稿：切走再切回不丢
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Meta+j");
  await expect(tabs.getByRole("tab", { name: "Bot" })).toHaveAttribute("aria-selected", "true");
  const dock = page.getByTestId("trade-bot-dock");
  await expect(dock).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("trade-bot-chip")).toHaveText(/Market\s*BTC/);
  expect(
    (await page.getByTestId("trade-right-column").boundingBox())!.width,
  ).toBeGreaterThanOrEqual(319);
  await shot("02-bot-tab-coin-chip");

  // ── 发消息：帧里附件只含 coin 领域 ID；模型看到的这条 user 消息后面挂着只有 ID 的附件段（SIGLA-2013）──
  await page.getByTestId("bot-composer").fill("[history]");
  await page.getByTestId("bot-composer-send").click();
  await expect(dock).toContainText("identifiers only", { timeout: 60_000 });
  expect((await lastChatBody()).attachments).toEqual([{ kind: "coin", coin: "BTC" }]);
  await shot("03-coin-attachment-sent");
  await expect(dock).not.toContainText("Place order");

  // ── 挂单行入口：附件 order + oid，发出后一次性 chip 清掉、coin chip 仍在 ──
  const attempt = submissionAttempt();
  await beginSubmissionTracking(attempt);
  let createdOid: number | undefined;
  try {
    await tabs.getByRole("tab", { name: "Order" }).click();
    await expect(page.getByTestId("size-input")).toHaveValue("0.001");
    const mark = await readMarkPrice(page);
    const price = mark.multipliedBy("0.5").decimalPlaces(0, BigNumber.ROUND_FLOOR).toFixed(0);
    const size = new BigNumber(12)
      .dividedBy(price)
      .decimalPlaces(5, BigNumber.ROUND_CEIL)
      .toFixed(5);
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.limit).click();
    await page.getByTestId("price-input").fill(price);
    await page.getByTestId("size-input").fill(size);
    const { payload } = await submitConfirmed(page, "buy", "order", attempt);
    createdOid = restingOids(payload)[0];
    expect(createdOid, "限价单 resting").toBeDefined();
    await page.getByTestId("tab-orders").click();
    await page.getByTestId("ask-bot-button").first().click();
    await expect(tabs.getByRole("tab", { name: "Bot" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("trade-bot-chip")).toHaveText([/Market\s*BTC/, /Order\s*BTC/]);
    await shot("04-order-row-chip");
    await page.getByTestId("bot-composer").fill("[system]");
    await page.getByTestId("bot-composer-send").click();
    await expect
      .poll(async () => (await lastChatBody()).attachments)
      .toEqual([
        { kind: "coin", coin: "BTC" },
        { kind: "order", coin: "BTC", oid: createdOid },
      ]);
    await expect(page.getByTestId("trade-bot-chip")).toHaveText(/Market\s*BTC/);
    await expect(page.getByTestId("trade-bot-chip")).toHaveCount(1);

    // ── 左栏 bot 头像：交易页内不离开页面，切到 Bot tab ──
    await tabs.getByRole("tab", { name: "Order" }).click();
    await page.locator('[data-testid^="sidebar-bot-"]').first().click();
    await expect(page).toHaveURL(/\/trade\//);
    await expect(tabs.getByRole("tab", { name: "Bot" })).toHaveAttribute("aria-selected", "true");

    // ── compact：入口关闭（⌘J 无效、头像进 Bot 页）──
    await tabs.getByRole("tab", { name: "Order" }).click();
    await page.setViewportSize({ width: 900, height: 900 });
    await page.keyboard.press("Meta+j");
    await expect(page.getByTestId("order-panel-bot")).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByTestId("tab-orders").click();
    await cancelExactOrder(page, createdOid!);
    createdOid = undefined;
    attempt.cloids = [];
  } finally {
    if (createdOid !== undefined || attempt.placementSent) await cleanupOrderAttempt(page, attempt);
  }

  // ── 非交易页：⌘J 无效果、没有行入口 ──
  await page.goto("/en-US/portfolio");
  await page.keyboard.press("Meta+j");
  await expect(page.getByTestId("trade-bot-dock")).toHaveCount(0);
  await expect(page.getByTestId("ask-bot-button")).toHaveCount(0);
  await shot("05-portfolio-no-bot");
});
