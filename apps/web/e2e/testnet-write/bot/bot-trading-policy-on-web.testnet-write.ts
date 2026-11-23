/**
 * Web 上的 bot 交易限额与 kill switch 真实旅程（SIGLA-1833；ADR-0218 §2 / §3；ADR-0050 层二「测试替手机」）。
 *
 * 前置：本地 `apps/server` + `apps/bot`（wrangler dev，真所有者 DO）+ 本检出的 web（DEV_AUTO_AUTH=0，`SIGLA_DEV_BACKEND=local`）；
 *   E2E_TESTNET_WALLET_PRIVATE_KEY = 一把**未入金**的一次性 testnet key（扮演手机上的钱包）；
 *   E2E_PAIRING_FUNDER_PRIVATE_KEY = 有 testnet USDC 的资金钱包（扫码配对要批设备 agent，HL 拒零资产地址的 approveAgent）。
 * 旅程：扫码登录（真 web 级会话）→ Bot 设置「Trading limits」只读展示默认值、区内没有输入框、唯一按钮是「Stop now」→
 *   用这份 web 会话直接打 bot：调松（切闸内自动 + 调高单笔）回 403 `PHONE_REQUIRED`、收紧回 200 →
 *   点「Stop now」：卡片显示已停、提示去手机恢复、不再有按钮 → web 会话解除 kill switch 回 403，刷新后仍是已停。
 */
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import type { Request } from "@playwright/test";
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

test("@live Web：交易限额只读 + Stop now；web 会话调松 / 解除 kill switch 回 403", async ({
  page,
}) => {
  test.skip(!FUNDER_KEY, "需提供 E2E_PAIRING_FUNDER_PRIVATE_KEY（有 testnet USDC 的资金钱包）");
  test.setTimeout(300_000);
  const phone = createPhoneStandIn({ apiOrigin: API_ORIGIN, privateKey: PHONE_KEY });
  const shot = async (name: string) => {
    if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: true });
  };
  expect((await info.userRole({ user: phone.address })).role, "一次性 key").toBe("missing");

  // ── 入金（配对批设备 agent 要求账户有资产）→ 扫码登录 ──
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

  // 页面打 bot 的 Bearer 就是这份 web 级会话（server 按配对签发端定 client = web）
  let webToken: string | null = null;
  page.on("request", (request: Request) => {
    if (!request.url().startsWith(`${EXECUTION_ORIGIN}/v1/trading-policy`)) return;
    const bearer = /^Bearer (\S+)$/.exec(request.headers()["authorization"] ?? "")?.[1];
    if (bearer) webToken = bearer;
  });

  await page.goto("/en-US/bot/settings");
  const login = page.getByTestId("account-popover-connect");
  await expect(login).toHaveAccessibleName("Log in", { timeout: 90_000 });
  await login.click();
  const pairing = page.getByTestId("pairing-login-dialog");
  const pairUrl = await pairing.locator("[data-pair-url]").getAttribute("data-pair-url");
  const pairingId = pairUrl?.split("/pair/")[1] ?? "";
  await phone.login();
  await phone.approve(pairingId, await phone.scan(pairingId));
  await expect(pairing).toBeHidden({ timeout: 30_000 });

  // ── 只读展示：默认每笔确认 + 默认额度；区内无输入框，唯一按钮是 Stop now ──
  const section = page.getByTestId("bot-settings-trading-policy");
  await expect(section).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("bot-settings-trading-mode")).toHaveText("Confirm each order");
  await expect(page.getByTestId("bot-settings-limit-order")).toHaveText("$100");
  await expect(page.getByTestId("bot-settings-limit-daily")).toHaveText("$1,000");
  await expect(page.getByTestId("bot-settings-limit-loss")).toHaveText("$200");
  await expect(page.getByTestId("bot-settings-limit-actions")).toHaveText(
    "100 per day · 10 per minute",
  );
  await expect(section.getByRole("textbox")).toHaveCount(0);
  await expect(section.getByRole("button")).toHaveText(["Stop now"]);
  await section.scrollIntoViewIfNeeded();
  await shot("01-trading-limits-read-only");

  // ── web 会话直打 bot：调松 403，收紧 200 ──
  await expect.poll(() => webToken, { timeout: 30_000 }).not.toBeNull();
  const bot = (path: string, method: string, body: unknown) =>
    fetch(`${EXECUTION_ORIGIN}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${webToken!}`,
        "content-type": "application/json",
        // 最低客户端版本闸（ADR-0319 §6）：以非发布构建的 web 身份直打 bot。
        "x-sigla-app-version": "web/dev",
      },
      body: JSON.stringify(body),
    });
  const view = (await (
    await fetch(`${EXECUTION_ORIGIN}/v1/trading-policy`, {
      headers: { authorization: `Bearer ${webToken!}`, "x-sigla-app-version": "web/dev" },
    })
  ).json()) as { policy: Record<string, unknown>; canLoosen: boolean };
  expect(view.canLoosen, "web 会话不能调松").toBe(false);
  const loosen = await bot("/trading-policy", "PUT", {
    policy: { ...view.policy, mode: "auto", maxOrderNotionalUsd: "500" },
  });
  expect(loosen.status).toBe(403);
  expect(await loosen.json()).toEqual({
    error: "PHONE_REQUIRED",
    loosened: ["mode", "maxOrderNotionalUsd"],
  });
  const tighten = await bot("/trading-policy", "PUT", {
    policy: { ...view.policy, maxOrderNotionalUsd: "50" },
  });
  expect(tighten.status).toBe(200);
  await page.reload();
  await expect(page.getByTestId("bot-settings-limit-order")).toHaveText("$50", {
    timeout: 90_000,
  });

  // ── Stop now：当场停，卡片提示去手机恢复、不再有按钮 ──
  await page.getByTestId("bot-settings-kill-switch-engage").click();
  const status = page.getByTestId("bot-settings-kill-switch-status");
  await expect(status).toHaveAttribute("data-engaged", "true");
  await expect(status).toContainText("Resume it on your phone");
  await expect(section.getByRole("button")).toHaveCount(0);
  await shot("02-kill-switch-engaged");

  // ── web 会话解除 kill switch：403，刷新后仍是已停 ──
  const release = await bot("/trading-policy/kill-switch", "POST", { engaged: false });
  expect(release.status).toBe(403);
  expect(await release.json()).toEqual({ error: "PHONE_REQUIRED" });
  await page.reload();
  await expect(page.getByTestId("bot-settings-kill-switch-status")).toHaveAttribute(
    "data-engaged",
    "true",
    { timeout: 90_000 },
  );
  await page.getByTestId("bot-settings-trading-policy").scrollIntoViewIfNeeded();
  await shot("03-still-stopped-after-reload");
});
