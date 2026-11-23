/**
 * 扫码登录 + 配对手机签名器的真实旅程（ADR-0207；ADR-0050 层二「测试替手机」）。
 *
 * 前置：本地 `apps/server`（wrangler dev，真实配对 / 待签 Durable Object）+ 本检出的 web（DEV_AUTO_AUTH=0）；
 *   E2E_TESTNET_WALLET_PRIVATE_KEY = 一把**未入金**的一次性 testnet key（扮演手机上的钱包）；
 *   E2E_PAIRING_FUNDER_PRIVATE_KEY = 有 testnet USDC 的资金钱包（中途给手机账户 usdSend 入金）。
 * 旅程：未登录只有「Log in」→ 扫码 → 手机取消、Web 自动换码并提示 → 重扫 → Web 显示「Scanned」（ADR-0208）→
 *   手机只签 siweLogin（未入金）→ 弹窗自动关 + toast「Logged in」带「Deposit」→ 入金 →
 *   开启交易一条手机请求（agent + builder fee 一次签）→ spot → perps 转账发到手机签 →
 *   设备 agent 下 BTC 被动限价单并按 oid 撤单 →
 *   提现发到手机、手机拒绝 → 退出：会话结束 + 自动发撤销设备请求，手机签完交 server 中继，链上 agent 变 missing。
 * 断言 master 句柄 custody 为 `phone`（浏览器里没有 master 私钥 / 签名器，开启交易与提现都落成手机待签请求）。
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
/** 可选：给票附证据的检查点截图目录（不设就不截）。 */
const SHOT_DIR = process.env["E2E_CHECKPOINT_DIR"];

const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

/** 从 React fiber 读 auth context 的 master 句柄 custody（verify skill 的 readWallet 同款）。 */
function masterCustody(): string | null {
  const host = [...document.querySelectorAll("body *")].find((el) =>
    Object.keys(el).some((key) => key.startsWith("__reactFiber$")),
  );
  if (!host) return null;
  type Fiber = {
    memoizedProps?: { value?: unknown };
    child?: Fiber;
    sibling?: Fiber;
    return?: Fiber;
  };
  let fiber = (host as unknown as Record<string, Fiber>)[
    Object.keys(host).find((key) => key.startsWith("__reactFiber$")) ?? ""
  ];
  while (fiber?.return) fiber = fiber.return;
  const stack: Fiber[] = fiber ? [fiber] : [];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const value = node.memoizedProps?.value as
      { masterWallet?: { custody: string } | null } | undefined;
    if (value && typeof value === "object" && value.masterWallet) return value.masterWallet.custody;
    if (node.sibling) stack.push(node.sibling);
    if (node.child) stack.push(node.child);
  }
  return null;
}

async function role(user: string): Promise<string> {
  return (await info.userRole({ user: user as Hex })).role;
}

test("@live 扫码登录 → 手机签开启交易 → 设备 agent 下单撤单 → 手机拒提现 → 退出撤销设备", async ({
  page,
}) => {
  test.skip(!FUNDER_KEY, "需提供 E2E_PAIRING_FUNDER_PRIVATE_KEY（有 testnet USDC 的资金钱包）");
  test.setTimeout(420_000);
  const phone = createPhoneStandIn({ apiOrigin: API_ORIGIN, privateKey: PHONE_KEY });
  const shot = async (name: string) => {
    if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
  };
  expect(await role(phone.address), "手机账户必须是未入金的一次性 key").toBe("missing");

  // ── 未登录入口只有「Log in」→ 扫码 ──
  await page.goto("/en-US/trade/BTC");
  const login = page.getByTestId("account-popover-connect");
  await expect(login).toHaveAccessibleName("Log in", { timeout: 90_000 });
  await login.click();
  const dialog = page.getByTestId("pairing-login-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/MetaMask|Continue with email/)).toHaveCount(0);
  const pairUrl = await dialog.locator("[data-pair-url]").getAttribute("data-pair-url");
  const pairingId = pairUrl?.split("/pair/")[1] ?? "";
  expect(pairingId).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await shot("01-login-qr");

  // ── 手机在确认窗取消 → Web 自动换新码，码上方提示一行（ADR-0208 §5）──
  await phone.login();
  await phone.decline(pairingId, await phone.scan(pairingId));
  await expect(dialog.getByTestId("pairing-cancelled-on-phone")).toBeVisible();
  const nextUrl = await dialog.locator("[data-pair-url]").getAttribute("data-pair-url");
  const nextPairingId = nextUrl?.split("/pair/")[1] ?? "";
  expect(nextPairingId).not.toBe(pairingId);
  await shot("02a-cancelled-on-phone");

  // ── 重扫 → Web 只显示「Scanned」（不带账户信息）→ 原生确认窗一次签：未入金只签 siweLogin ──
  const scan = await phone.scan(nextPairingId);
  await expect(dialog.getByTestId("pairing-scanned")).toBeVisible();
  await expect(dialog).not.toContainText(phone.address.slice(2, 8), { ignoreCase: true });
  await shot("02-pairing-scanned");
  const approved = await phone.approve(nextPairingId, scan);
  expect(approved).toEqual({ agentName: scan.agent.name, tradingEnabled: false });
  // 无成功页：弹窗自动关，toast「Logged in」；未入金带「Deposit」动作。
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const loggedIn = page.locator('[data-sonner-toast][data-type="success"]', {
    hasText: "Logged in",
  });
  await expect(loggedIn).toBeVisible();
  await expect(loggedIn.getByRole("button", { name: "Deposit" })).toBeVisible();
  await shot("03-logged-in-unfunded");

  // ── 入金后开启交易：一条手机请求，agent + builder fee 一次签 ──
  const funder = new ExchangeClient({ transport, wallet: privateKeyToAccount(FUNDER_KEY!) });
  // 资金钱包是 unified 账户（usdSend 被禁）：走 Core sendAsset spot → spot。
  const usdc = (await info.spotMeta()).tokens.find((token) => token.name === "USDC");
  await funder.sendAsset({
    destination: phone.address,
    sourceDex: "spot",
    destinationDex: "spot",
    token: `USDC:${usdc!.tokenId}`,
    amount: FUND_USD,
  });
  await expect.poll(() => role(phone.address), { timeout: 60_000 }).toBe("user");
  await page.reload();
  const enable = page.getByTestId("gate-enable-trading");
  await expect(enable).toBeVisible({ timeout: 90_000 });
  await enable.click();
  const explainer = page.getByTestId("enable-trading-explainer");
  await expect(explainer.getByTestId("enable-trading-explainer-phone-note")).toBeVisible();
  await explainer.getByTestId("enable-trading-explainer-confirm").click();
  await expect(explainer.getByTestId("enable-trading-explainer-confirm")).toHaveText(
    "Waiting for your phone…",
  );
  await shot("04-enable-trading-waiting-phone");
  const enableRequest = await phone.waitFor("enableTrading");
  await phone.sign(enableRequest);
  await expect(explainer).toHaveCount(0, { timeout: 60_000 });
  const agents = await info.extraAgents({ user: phone.address });
  const deviceAgent = agents.find((agent) => /^sigla-[a-z2-7]{6}$/.test(agent.name));
  expect(deviceAgent, "链上出现本机设备 agent").toBeDefined();
  expect((deviceAgent!.validUntil ?? 0) - Date.now()).toBeGreaterThan(29 * 86_400_000);

  // ── 转账走手机：spot → perps（新账户是标准模式，资金在 spot）──
  await page.getByRole("button", { name: "Transfer to Perps" }).click();
  await page.getByTestId("internal-transfer-amount-input").fill(FUND_USD);
  await page.getByTestId("internal-transfer-submit").click();
  await expect(page.getByTestId("phone-approval-dialog")).toContainText(
    "Approve this transfer on your phone.",
  );
  await shot("05-transfer-waiting-phone");
  await phone.sign(await phone.waitFor("transfer"));
  await expect(page.getByTestId("phone-approval-dialog")).toHaveCount(0, { timeout: 30_000 });
  await expect
    .poll(async () => (await info.clearinghouseState({ user: phone.address })).withdrawable, {
      timeout: 60_000,
    })
    .not.toBe("0.0");
  await page.keyboard.press("Escape");

  // ── 设备 agent 下单 / 撤单（浏览器不弹签名）──
  const attempt = submissionAttempt();
  await beginSubmissionTracking(attempt);
  let createdOid: number | undefined;
  try {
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
    await shot("06-order-resting");
    expect(createdOid, "限价单 resting").toBeDefined();
    await page.getByTestId("tab-orders").click();
    await cancelExactOrder(page, createdOid!);
    createdOid = undefined;
    attempt.cloids = [];
  } finally {
    if (createdOid !== undefined || attempt.placementSent) await cleanupOrderAttempt(page, attempt);
  }

  // ── 提现走手机：等待弹窗 → 手机拒绝 ──
  await page.goto("/en-US/portfolio");
  await page.getByRole("button", { name: "Withdraw" }).first().click();
  await page
    .getByTestId("withdraw-destination-input")
    .fill("0x000000000000000000000000000000000000dEaD");
  await page.getByTestId("withdraw-amount-input").fill("2");
  await page.getByTestId("withdraw-submit").click();
  await expect(page.getByTestId("phone-approval-dialog")).toBeVisible();
  await shot("07-withdraw-waiting-phone");
  await phone.reject(await phone.waitFor("withdraw"));
  await expect(page.getByTestId("phone-approval-dialog")).toHaveCount(0, { timeout: 15_000 });

  // master 是配对手机：浏览器里没有任何 master 签名器（custody `phone`，签名全经手机待签请求）。
  expect(await page.evaluate(masterCustody)).toBe("phone");

  // ── 退出：会话结束 + 自动发撤销设备请求 → 手机签 → server 串行中继 → 链上 missing ──
  await page.keyboard.press("Escape");
  await page.getByTestId("account-popover-trigger").click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByTestId("account-popover-connect")).toHaveAccessibleName("Log in");
  await shot("08-logged-out");
  const revoke = await phone.waitFor("revokeDevice");
  await phone.sign(revoke);
  await expect
    .poll(() => role(deviceAgent!.address), { timeout: 240_000, intervals: [5_000] })
    .toBe("missing");
});

test("@live 已入金扫码：手机一批签 siweLogin + 设备 agent（缺 builder fee 时连带），Web 中继上链即可交易", async ({
  page,
}) => {
  test.skip(!FUNDER_KEY, "需提供 E2E_PAIRING_FUNDER_PRIVATE_KEY（有 testnet USDC 的资金钱包）");
  test.setTimeout(240_000);
  // 同一把一次性 key 在上一条用例里已入金并退出：此处它是「已入金、名下没有活跃电脑」的账户。
  const phone = createPhoneStandIn({ apiOrigin: API_ORIGIN, privateKey: PHONE_KEY });
  expect(await role(phone.address)).toBe("user");

  await page.goto("/en-US/trade/BTC");
  await page.getByTestId("account-popover-connect").click();
  const dialog = page.getByTestId("pairing-login-dialog");
  const pairUrl = await dialog.locator("[data-pair-url]").getAttribute("data-pair-url");
  const pairingId = pairUrl?.split("/pair/")[1] ?? "";
  await phone.login();
  const scan = await phone.scan(pairingId);
  const approved = await phone.approve(pairingId, scan);
  expect(approved).toMatchObject({ tradingEnabled: true });
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const loggedIn = page.locator('[data-sonner-toast][data-type="success"]', {
    hasText: "Logged in",
  });
  await expect(loggedIn).toBeVisible();
  await expect(loggedIn.getByRole("button", { name: "Deposit" })).toHaveCount(0);
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/09-logged-in-funded.png` });

  // 中继的 approveAgent 已上链：设备 agent 在 extraAgents 里，下单门直接可用（不再要开启交易）。
  await expect
    .poll(async () =>
      (await info.extraAgents({ user: phone.address })).some(
        (agent) => agent.name === scan.agent.name,
      ),
    )
    .toBe(true);
  await expect(page.getByTestId("gate-enable-trading")).toHaveCount(0, { timeout: 60_000 });
  expect(await page.evaluate(masterCustody)).toBe("phone");

  await page.getByTestId("account-popover-trigger").click();
  await page.getByRole("button", { name: "Log out" }).click();
  await phone.sign(await phone.waitFor("revokeDevice"));
});
