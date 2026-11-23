/**
 * Web 发起、手机签的 bot 委托授权真实旅程（SIGLA-1830；ADR-0207 2026-10-31 修订 / ADR-0217 §5；ADR-0050 层二「测试替手机」）。
 *
 * 前置：本地 `apps/server` + `apps/bot`（wrangler dev，真所有者 DO / 真 attestation）+ 本检出的 web（DEV_AUTO_AUTH=0，
 *   `SIGLA_DEV_BACKEND=local`）；E2E_TESTNET_WALLET_PRIVATE_KEY = 一把**未入金**的一次性 testnet key（扮演手机上的钱包）；
 *   E2E_PAIRING_FUNDER_PRIVATE_KEY = 有 testnet USDC 的资金钱包（HL 拒零资产地址的 approveAgent）。
 * 旅程：扫码登录（手机只签 siweLogin）→ 入金 → Bot 设置「Allow bots to trade」→ 弹「Approve on your phone」→
 *   替身手机照 attested 原文签 `sigla-bot`、先结掉待签请求再交回 bot DO → 弹窗「Approved」→ 卡片跟到「On until …」，
 *   链上 `extraAgents` 出现 sigla-bot → 停用：卡片当场不再 active，链上顶替送手机签 → 卡片「Off」、委托 key 地址不再存活
 *  （同名顶替到短效丢弃地址）。
 * 浏览器里没有 master 签名器：两次 approveAgent 都只出现在手机待签请求里。替身不签 builder fee（委托 active 只看 approveAgent）。
 */
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { expect, test } from "../../fixtures/testnetWrite";
import { createPhoneStandIn } from "../../phone/phoneStandIn";

const API_ORIGIN = process.env["E2E_PAIRING_API_ORIGIN"] ?? "http://localhost:8787";
const EXECUTION_ORIGIN = process.env["E2E_EXECUTION_ORIGIN"] ?? "http://localhost:9087";
const PHONE_KEY = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"] as Hex;
const FUNDER_KEY = process.env["E2E_PAIRING_FUNDER_PRIVATE_KEY"] as Hex | undefined;
const FUND_USD = "5";
/** 可选：给票附证据的检查点截图目录（不设就不截）。 */
const SHOT_DIR = process.env["E2E_CHECKPOINT_DIR"];

const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

async function liveBotAgent(user: string) {
  const agents = await info.extraAgents({ user: user as Hex });
  return agents.find(
    (agent) => agent.name === "sigla-bot" && (agent.validUntil ?? Infinity) > Date.now(),
  );
}

test("@live Web 发起 bot 交易授权 → 手机签 → 卡片 active → Web 停用 → 手机收口 → Off", async ({
  page,
}) => {
  test.skip(!FUNDER_KEY, "需提供 E2E_PAIRING_FUNDER_PRIVATE_KEY（有 testnet USDC 的资金钱包）");
  test.setTimeout(420_000);
  const phone = createPhoneStandIn({ apiOrigin: API_ORIGIN, privateKey: PHONE_KEY });
  const shot = async (name: string) => {
    if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
  };
  expect((await info.userRole({ user: phone.address })).role, "一次性 key").toBe("missing");

  // ── 入金（approveAgent 要求账户有资产）→ 扫码登录 ──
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

  await page.goto("/en-US/bot/settings");
  const login = page.getByTestId("account-popover-connect");
  // Bot 页顶栏是图标钮：可访问名即「Log in」
  await expect(login).toHaveAccessibleName("Log in", { timeout: 90_000 });
  await login.click();
  const pairing = page.getByTestId("pairing-login-dialog");
  const pairUrl = await pairing.locator("[data-pair-url]").getAttribute("data-pair-url");
  const pairingId = pairUrl?.split("/pair/")[1] ?? "";
  await phone.login();
  await phone.approve(pairingId, await phone.scan(pairingId));
  await expect(pairing).toBeHidden({ timeout: 30_000 });

  // ── 允许：只发起，签名请求落到手机 ──
  const card = page.getByTestId("bot-settings-delegation");
  const status = page.getByTestId("bot-settings-delegation-status");
  await expect(status).toHaveAttribute("data-phase", "none", { timeout: 90_000 });
  await shot("01-card-off");
  await card.getByTestId("bot-settings-delegation-activate").click();
  const approval = page.getByTestId("phone-approval-dialog");
  await expect(approval).toHaveAttribute("data-status", "waiting");
  await expect(approval).toContainText("Allow bots to trade");
  await expect(approval).toContainText("sigla-bot");
  await shot("02-allow-waiting-phone");

  const allow = await phone.waitFor("botDelegation");
  const allowed = await phone.signBotDelegation(allow, EXECUTION_ORIGIN);
  expect(allowed).toMatchObject({ status: 200 });
  await expect(approval).toHaveAttribute("data-status", "approved", { timeout: 30_000 });
  await shot("03-allow-approved");
  await page.getByTestId("phone-approval-close").click();
  await expect(status).toHaveAttribute("data-phase", "active", { timeout: 60_000 });
  await expect(status).toContainText("On until");
  await shot("04-card-active");
  await expect.poll(() => liveBotAgent(phone.address), { timeout: 60_000 }).toBeDefined();
  const delegated = (await liveBotAgent(phone.address))!.address.toLowerCase();

  // ── 停用：点下即生效（卡片不再 active），链上顶替送手机收口 ──
  await card.getByTestId("bot-settings-delegation-revoke").click();
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(approval).toHaveAttribute("data-status", "waiting", { timeout: 30_000 });
  await expect(approval).toContainText("Turn off bot trading");
  await shot("05-revoke-waiting-phone");
  const off = await phone.waitFor("botDelegation");
  expect(off.requestId).not.toBe(allow.requestId);
  const revoked = await phone.signBotDelegation(off, EXECUTION_ORIGIN);
  expect(revoked).toMatchObject({ status: 200, body: { delegation: { status: "revoked" } } });
  await expect(approval).toHaveAttribute("data-status", "approved", { timeout: 30_000 });
  await page.getByTestId("phone-approval-close").click();
  await expect(status).toHaveAttribute("data-phase", "none", { timeout: 60_000 });
  await expect(status).toHaveText("Off");
  await shot("06-card-off-again");
  // 撤销 = 同名顶替到无人持有的丢弃地址、短效（ADR-0188 §2.3）：委托 key 地址不再存活
  await expect
    .poll(async () => (await liveBotAgent(phone.address))?.address.toLowerCase(), {
      timeout: 90_000,
    })
    .not.toBe(delegated);
  const discard = await liveBotAgent(phone.address);
  if (discard !== undefined)
    expect((discard.validUntil ?? Infinity) - Date.now()).toBeLessThanOrEqual(10 * 60_000);
});
