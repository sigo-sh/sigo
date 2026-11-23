/**
 * API wallets 查看与撤销的真实旅程（SIGLA-1394；ADR-0050 层二「测试替手机」）。
 *
 * 前置同 `paired-phone-login.testnet-write.ts`：本地 `apps/server`（带 `revokeAgent` 种类）+ 本检出的 web（DEV_AUTO_AUTH=0）；
 *   E2E_TESTNET_WALLET_PRIVATE_KEY = 一把**未入金**的一次性 testnet key（扮演手机上的钱包）；
 *   E2E_PAIRING_FUNDER_PRIVATE_KEY = 有 testnet USDC 的资金钱包。
 * 旅程：入金 → 扫码登录（设备 agent 上链）→ 「别的 app」用 master 授权一把第三方 agent →
 *   API wallets 页列出本机（This computer）与第三方 → 撤销第三方 → 手机签 `revokeAgent`（零地址同名 approveAgent）→
 *   Web 提交 HL → 行消失、链上 `extraAgents` 不再有它、名额当场释放。
 */
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { expect, test } from "../../fixtures/testnetWrite";
import { createPhoneStandIn } from "../../phone/phoneStandIn";

const API_ORIGIN = process.env["E2E_PAIRING_API_ORIGIN"] ?? "http://localhost:8787";
const PHONE_KEY = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"] as Hex;
const FUNDER_KEY = process.env["E2E_PAIRING_FUNDER_PRIVATE_KEY"] as Hex | undefined;
const SHOT_DIR = process.env["E2E_CHECKPOINT_DIR"];
const THIRD_PARTY = "qa-script";

const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

async function agentNames(user: string): Promise<string[]> {
  return (await info.extraAgents({ user: user as Hex })).map((agent) => agent.name);
}

test("@live API wallets：列出本机与第三方 agent → 经手机撤销第三方 → 链上当场移除", async ({
  page,
}) => {
  test.skip(!FUNDER_KEY, "需提供 E2E_PAIRING_FUNDER_PRIVATE_KEY（有 testnet USDC 的资金钱包）");
  test.setTimeout(420_000);
  const phone = createPhoneStandIn({ apiOrigin: API_ORIGIN, privateKey: PHONE_KEY });
  expect(
    (await info.userRole({ user: phone.address })).role,
    "手机账户必须是未入金的一次性 key",
  ).toBe("missing");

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
  await expect
    .poll(async () => (await info.userRole({ user: phone.address })).role, { timeout: 60_000 })
    .toBe("user");
  await phone.login();

  // ── 扫码登录：设备 agent 上链 ──
  await page.goto("/en-US/trade/BTC");
  const login = page.getByTestId("account-popover-connect");
  await expect(login).toHaveAccessibleName("Log in", { timeout: 90_000 });
  await login.click();
  const dialog = page.getByTestId("pairing-login-dialog");
  const pairUrl = await dialog.locator("[data-pair-url]").getAttribute("data-pair-url");
  const pairingId = pairUrl?.split("/pair/")[1] ?? "";
  expect(await phone.approve(pairingId, await phone.scan(pairingId))).toMatchObject({
    tradingEnabled: true,
  });
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const [computer] = (await phone.sessions()).filter(
    (item) => item.client === "web" && item.endedAt === null,
  );
  expect(computer?.agentAddress).toBeTruthy();

  // ── 「别的 app」用 master 直接授权一把第三方 agent（占一个名额）──
  const thirdParty = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  await new ExchangeClient({ transport, wallet: privateKeyToAccount(PHONE_KEY) }).approveAgent({
    agentAddress: thirdParty as Hex,
    agentName: `${THIRD_PARTY} valid_until ${Date.now() + 2 * 60 * 60 * 1000}`,
  });
  await expect.poll(() => agentNames(phone.address), { timeout: 30_000 }).toContain(THIRD_PARTY);

  // ── API wallets 页：本机 + 第三方 ──
  await page.goto("/en-US/api-wallets");
  const own = page.getByTestId(`api-wallet-${computer!.agentAddress!.toLowerCase()}`);
  const third = page.getByTestId(`api-wallet-${thirdParty}`);
  await expect(own).toContainText("This computer", { timeout: 60_000 });
  await expect(third).toContainText(THIRD_PARTY);
  await expect(third).toContainText("Valid until");
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/1394-01-web-api-wallets.png` });

  // ── 撤销第三方：确认弹窗 → 手机签 revokeAgent → Web 提交 HL ──
  await third.getByTestId("api-wallet-remove").click();
  await expect(page.getByTestId("api-wallet-remove-dialog")).toContainText(thirdParty);
  await page.getByTestId("api-wallet-remove-confirm").click();
  await expect(page.getByTestId("phone-approval-dialog")).toBeVisible();
  const request = await phone.waitFor("revokeAgent");
  await phone.sign(request);
  await expect(third).toHaveCount(0, { timeout: 30_000 });
  await expect(own).toBeVisible();
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/1394-02-web-removed.png` });
  // 零地址撤销 = 当场移除（不留新 agent 占名额）。
  await expect
    .poll(() => agentNames(phone.address), { timeout: 30_000 })
    .not.toContain(THIRD_PARTY);
  expect(
    (await info.extraAgents({ user: phone.address })).some(
      (agent) => agent.address === "0x0000000000000000000000000000000000000000",
    ),
  ).toBe(false);
});
