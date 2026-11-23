/**
 * 两端设备管理与撤销的真实旅程（ADR-0207 §6，SIGLA-1705；ADR-0050 层二「测试替手机」）。
 *
 * 前置同 `paired-phone-login.testnet-write.ts`：本地 `apps/server` + 本检出的 web（DEV_AUTO_AUTH=0）；
 *   E2E_TESTNET_WALLET_PRIVATE_KEY = 一把**未入金**的一次性 testnet key（扮演手机上的钱包）；
 *   E2E_PAIRING_FUNDER_PRIVATE_KEY = 有 testnet USDC 的资金钱包。
 * 旅程：入金 → 两台电脑先后扫码登录、互不顶掉 → 电脑 A 的设备页列出手机与两台电脑 →
 *   A「登出其他电脑」发到手机、手机签 → 电脑 B 当场被登出、链上 B 的 agent 变 missing →
 *   手机在自己的设备页登出 A → A 当场被登出、链上 A 的 agent 变 missing。
 */
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import type { Page } from "@playwright/test";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { expect, test } from "../../fixtures/testnetWrite";
import { createPhoneStandIn } from "../../phone/phoneStandIn";

const API_ORIGIN = process.env["E2E_PAIRING_API_ORIGIN"] ?? "http://localhost:8787";
const PHONE_KEY = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"] as Hex;
const FUNDER_KEY = process.env["E2E_PAIRING_FUNDER_PRIVATE_KEY"] as Hex | undefined;
/** 「立即失效」的上限：实时通道推送，不靠轮询。 */
const KICK_WITHIN_MS = 10_000;
const SHOT_DIR = process.env["E2E_CHECKPOINT_DIR"];

const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

async function role(user: string): Promise<string> {
  return (await info.userRole({ user: user as Hex })).role;
}

type Phone = ReturnType<typeof createPhoneStandIn>;

/** 一台电脑扫码登录（已入金：手机一批签 siweLogin + 设备 agent）。 */
async function pairComputer(page: Page, phone: Phone): Promise<void> {
  await page.goto("/en-US/trade/BTC");
  const login = page.getByTestId("account-popover-connect");
  await expect(login).toHaveAccessibleName("Log in", { timeout: 90_000 });
  await login.click();
  const dialog = page.getByTestId("pairing-login-dialog");
  const pairUrl = await dialog.locator("[data-pair-url]").getAttribute("data-pair-url");
  const pairingId = pairUrl?.split("/pair/")[1] ?? "";
  const scan = await phone.scan(pairingId);
  expect(await phone.approve(pairingId, scan)).toMatchObject({ tradingEnabled: true });
  // 手机确认后弹窗自动关（ADR-0208 §1，无成功页）。
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

test("@live 两台电脑共存 → Web 登出其他电脑经手机 → 手机登出本机：会话当场失效、链上 agent missing", async ({
  page,
  browser,
}) => {
  test.skip(!FUNDER_KEY, "需提供 E2E_PAIRING_FUNDER_PRIVATE_KEY（有 testnet USDC 的资金钱包）");
  test.setTimeout(600_000);
  const phone = createPhoneStandIn({ apiOrigin: API_ORIGIN, privateKey: PHONE_KEY });
  expect(await role(phone.address), "手机账户必须是未入金的一次性 key").toBe("missing");

  // ── 入金（HL 拒零资产地址的 approveAgent）──
  const funder = new ExchangeClient({ transport, wallet: privateKeyToAccount(FUNDER_KEY!) });
  const usdc = (await info.spotMeta()).tokens.find((token) => token.name === "USDC");
  await funder.sendAsset({
    destination: phone.address,
    sourceDex: "spot",
    destinationDex: "spot",
    token: `USDC:${usdc!.tokenId}`,
    amount: "5",
  });
  await expect.poll(() => role(phone.address), { timeout: 60_000 }).toBe("user");
  await phone.login();

  // ── 两台电脑先后登录，互不顶掉 ──
  const contextB = await browser.newContext({ locale: "en-US" });
  await contextB.addInitScript(() => localStorage.setItem("sigla.network", "testnet"));
  const pageB = await contextB.newPage();
  await pairComputer(page, phone);
  await pairComputer(pageB, phone);
  const computers = (await phone.sessions()).filter(
    (item) => item.client === "web" && item.endedAt === null,
  );
  expect(computers, "两台电脑同时登录").toHaveLength(2);
  const [sessionA, sessionB] = computers.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  await expect(page.getByTestId("account-popover-connect")).toHaveCount(0);
  await expect(pageB.getByTestId("account-popover-connect")).toHaveCount(0);

  // ── 电脑 A 的设备页：手机 + 两台电脑（本机标出、交易 key 到期日）──
  await page.goto("/en-US/settings/devices");
  const pageList = page.getByTestId("devices-page");
  await expect(pageList.getByTestId(`computer-${sessionA!.sessionId}`)).toContainText(
    "This device",
  );
  await expect(pageList.getByTestId(`computer-${sessionB!.sessionId}`)).toContainText(
    "Trading key expires",
  );
  await expect(pageList.getByText("Holds your wallet")).toBeVisible();
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/1705-01-web-devices.png` });

  // ── Web 登出其他电脑 → 手机待签请求 → 手机签 → B 当场被登出 ──
  await pageList.getByTestId("devices-logout-others").click();
  await expect(page.getByTestId("phone-approval-dialog")).toBeVisible();
  const revokeB = await phone.waitFor("revokeDevice");
  const kickedB = Date.now();
  await phone.sign(revokeB);
  await expect(pageB.getByTestId("account-popover-connect")).toHaveAccessibleName("Log in", {
    timeout: KICK_WITHIN_MS,
  });
  await expect(pageB.getByText("Logged out from your phone")).toBeVisible();
  test.info().annotations.push({
    type: "kick-latency",
    description: `computer B logged out ${Date.now() - kickedB}ms after phone approval`,
  });
  if (SHOT_DIR) await pageB.screenshot({ path: `${SHOT_DIR}/1705-02-web-b-kicked.png` });
  await expect
    .poll(() => role(sessionB!.agentAddress!), { timeout: 240_000, intervals: [5_000] })
    .toBe("missing");
  await expect(pageList.getByTestId(`computer-${sessionB!.sessionId}`)).toHaveCount(0, {
    timeout: 30_000,
  });

  // ── 手机设备页登出 A → A 当场被登出、链上 missing ──
  const kickedA = Date.now();
  await phone.logOutComputer(sessionA!.sessionId);
  await expect(page.getByTestId("account-popover-connect")).toHaveAccessibleName("Log in", {
    timeout: KICK_WITHIN_MS,
  });
  test.info().annotations.push({
    type: "kick-latency",
    description: `computer A logged out ${Date.now() - kickedA}ms after phone kick`,
  });
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/1705-03-web-a-kicked.png` });
  await expect
    .poll(() => role(sessionA!.agentAddress!), { timeout: 240_000, intervals: [5_000] })
    .toBe("missing");
  await contextB.close();
});
