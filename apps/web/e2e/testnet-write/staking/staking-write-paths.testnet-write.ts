import BigNumber from "bignumber.js";

import { expect, test } from "../../fixtures/testnetWrite";
import {
  attachEvidence,
  delegatedTo,
  expectExchangeOk,
  expectSuccessToast,
  openStakingPage,
  readDelegations,
  readDelegatorHistory,
  readDelegatorSummary,
  selectValidatorByIndex,
  submitAndCapture,
  testWalletAddress,
  waitForAvailable,
} from "./testnetStakingHelpers";

/**
 * 四条质押写路径的 testnet 三段证据（SIGLA-412）。
 *
 * 判官是 `docs/adr/0107-staking-standalone-surface-and-master-signed-writes.md` 的「安全门」
 * —— `docs/adr/` 下有三份同号 0107，引用必须带文件名。
 *
 * 每条路径都断言：提交参数（`/exchange` request `action`）→ 回包 `status: "ok"` →
 * HL 权威 `/info`（`delegatorSummary` / `delegations` / `delegatorHistory`）前后数值变化。
 *
 * 金额取满足协议的最小可用值（`wei` = HYPE × 1e8 整数）。四条路径**顺序耦合**：
 * cDeposit 备出 undelegated → delegate 花掉一半 → undelegate 还回来 → cWithdraw 提走。
 * 故用 `describe.serial`；任一条失败后续不再空跑。
 *
 * ⚠️ **只能指向本地 dev server（`DEV_AUTO_AUTH=1`，`DEV_WALLET_PK` = 专用钱包）**：部署环境的
 * Web 登录只剩扫码配对（ADR-0207），master 写动作要手机签，本套件不扮演手机。
 *
 * HL 语义引证：
 *  - spot→staking 即时、staking→spot 7 天队列、单 validator 1 天锁定
 *    https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/staking
 *  - `cDeposit` / `cWithdraw` / `tokenDelegate` 均为 master 钱包 user-signed action
 *    https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
 */

const DEPOSIT_HYPE = "0.02";
const DELEGATE_HYPE = "0.01";
const UNDELEGATE_HYPE = "0.01";
const WITHDRAW_HYPE = "0.02";

/** 锁定等待的预算上限。testnet 实测 2 分钟；超预算说明环境按 mainnet 1 天锁定跑，直接判失败而不是挂死。 */
const LOCKUP_WAIT_BUDGET_MS = 15 * 60 * 1000;

const user = testWalletAddress();

/** 上一条路径落地的 validator；undelegate 与后续断言复用（本账户委托集合此前为空）。 */
let stakedValidator: string | null = null;

function hype(value: string): BigNumber {
  return new BigNumber(value);
}

/** `wei` = HYPE × 1e8 的整数，提交参数逐字对拍用。 */
function wei(value: string): number {
  return hype(value).shiftedBy(8).toNumber();
}

test.describe.serial("ADR-0107 质押四条写路径", () => {
  test("路径 1：cDeposit 把 spot HYPE 转进 staking balance", async ({ page }) => {
    const before = await readDelegatorSummary(user);
    await openStakingPage(page);

    await page.getByTestId("staking-open-transfer").click();
    await expect(page.getByTestId("staking-transfer-dialog")).toBeVisible();
    // 方向默认 Spot → Staking，本条路径刻意不动 toggle。
    await waitForAvailable(
      page,
      "staking-transfer-dialog",
      "Available to Transfer to Staking Balance",
      DEPOSIT_HYPE,
    );
    await page.locator("#staking-transfer-amount").fill(DEPOSIT_HYPE);

    const evidence = await submitAndCapture(page, "staking-transfer-submit", "cDeposit");
    await attachEvidence("cDeposit", evidence);
    expectExchangeOk(evidence, "cDeposit");
    expect(evidence.action["wei"], "cDeposit 提交的 wei 应与输入逐字对应").toBe(wei(DEPOSIT_HYPE));

    await expectSuccessToast(page, 30_000);
    await expect(page.getByTestId("staking-transfer-dialog")).toBeHidden({ timeout: 30_000 });

    const after = await readDelegatorSummary(user);
    await attachEvidence("cDeposit-delegatorSummary", { before, after });
    expect(
      hype(after.undelegated).minus(before.undelegated).toFixed(),
      "undelegated 应精确增加转入额（spot→staking 即时到账）",
    ).toBe(hype(DEPOSIT_HYPE).toFixed());
  });

  test("路径 2：tokenDelegate 委托给 validator", async ({ page }) => {
    const before = await readDelegatorSummary(user);
    await openStakingPage(page);

    await page.getByTestId("staking-open-stake").click();
    await expect(page.getByTestId("staking-stake-dialog")).toBeVisible();
    await selectValidatorByIndex(page, 0);
    await waitForAvailable(page, "staking-stake-dialog", "Available to Stake", DELEGATE_HYPE);
    await page.locator("#staking-delegate-amount").fill(DELEGATE_HYPE);

    const evidence = await submitAndCapture(page, "staking-delegate-submit", "tokenDelegate");
    await attachEvidence("tokenDelegate-delegate", evidence);
    expectExchangeOk(evidence, "tokenDelegate(delegate)");
    expect(evidence.action["isUndelegate"], "委托方向应为 false").toBe(false);
    expect(evidence.action["wei"]).toBe(wei(DELEGATE_HYPE));
    const validator = evidence.action["validator"];
    expect(typeof validator, "提交参数应带 validator 地址").toBe("string");
    stakedValidator = validator as string;

    await expectSuccessToast(page, 30_000);
    await expect(page.getByTestId("staking-stake-dialog")).toBeHidden({ timeout: 30_000 });

    const after = await readDelegatorSummary(user);
    const delegations = await readDelegations(user);
    await attachEvidence("tokenDelegate-delegate-info", { before, after, delegations });
    expect(
      hype(after.delegated).minus(before.delegated).toFixed(),
      "delegated 应精确增加委托额",
    ).toBe(hype(DELEGATE_HYPE).toFixed());
    expect(
      hype(before.undelegated).minus(after.undelegated).toFixed(),
      "undelegated 应等额减少",
    ).toBe(hype(DELEGATE_HYPE).toFixed());
    expect(
      delegatedTo(delegations, stakedValidator).gte(DELEGATE_HYPE),
      "delegations 应记入该 validator",
    ).toBe(true);
  });

  test("路径 3：锁定期内 Unstake 按钮 disable，解锁后 tokenDelegate 解委托", async ({ page }) => {
    expect(stakedValidator, "路径 2 未产出 validator，路径 3 无法继续").not.toBeNull();
    const validator = stakedValidator as string;
    const before = await readDelegatorSummary(user);
    const lockedUntilMs = (await readDelegations(user)).find(
      (entry) => entry.validator.toLowerCase() === validator.toLowerCase(),
    )?.lockedUntilTimestamp;
    expect(lockedUntilMs, "delegations 应给出该 validator 的锁定到期时间").not.toBeUndefined();
    const waitMs = (lockedUntilMs ?? 0) - Date.now();
    expect(
      waitMs,
      `锁定剩余 ${String(Math.round(waitMs / 1000))}s 超出本套件预算；mainnet 1 天锁定需另行安排`,
    ).toBeLessThan(LOCKUP_WAIT_BUDGET_MS);
    test.setTimeout(LOCKUP_WAIT_BUDGET_MS + 120_000);

    await openStakingPage(page);
    await page.getByTestId("staking-open-unstake").click();
    await expect(page.getByTestId("staking-stake-dialog")).toBeVisible();
    // unstake 下拉只列有委托的 validator，本账户此前无委托 ⇒ 第 0 项即路径 2 那笔。
    await selectValidatorByIndex(page, 0);

    // ── 锁定态：提交按钮 disable + 明写可解锁时间 ────────────────────────────
    // 这是安全门点名要覆盖的那一态，**不能**做成「碰上就断言」的机会分支：
    // 路径 2 刚委托完就进来，锁定必然未到期；若已到期说明前置被打断（重跑 / 时钟漂移 /
    // 锁定期变化），此时静默跳过等于把这一态从覆盖面里悄悄摘掉。
    expect(waitMs, "路径 3 进入时该笔委托已解锁，锁定态无从取证").toBeGreaterThan(0);
    await expect(page.getByTestId("staking-lockup-notice")).toBeVisible();
    await expect(page.getByTestId("staking-delegate-submit")).toBeDisabled();
    await page.screenshot({ path: test.info().outputPath("undelegate-locked.png") });
    await test.info().attach("undelegate-locked", {
      path: test.info().outputPath("undelegate-locked.png"),
      contentType: "image/png",
    });

    // ── 解锁后：同一个弹窗自己失效（useNow 每秒推进），无需重开 ────────────────
    await expect(page.getByTestId("staking-delegate-submit")).toBeEnabled({
      timeout: Math.max(30_000, waitMs + 30_000),
    });
    await expect(page.getByTestId("staking-lockup-notice")).toBeHidden();
    await waitForAvailable(page, "staking-stake-dialog", "Available to Unstake", UNDELEGATE_HYPE);
    await page.locator("#staking-delegate-amount").fill(UNDELEGATE_HYPE);

    const evidence = await submitAndCapture(page, "staking-delegate-submit", "tokenDelegate");
    await attachEvidence("tokenDelegate-undelegate", evidence);
    expectExchangeOk(evidence, "tokenDelegate(undelegate)");
    expect(evidence.action["isUndelegate"], "解委托方向应为 true").toBe(true);
    expect(evidence.action["wei"]).toBe(wei(UNDELEGATE_HYPE));

    await expectSuccessToast(page, 30_000);
    await expect(page.getByTestId("staking-stake-dialog")).toBeHidden({ timeout: 30_000 });

    const after = await readDelegatorSummary(user);
    const delegations = await readDelegations(user);
    await attachEvidence("tokenDelegate-undelegate-info", { before, after, delegations });
    expect(
      hype(before.delegated).minus(after.delegated).toFixed(),
      "delegated 应精确减少解委托额",
    ).toBe(hype(UNDELEGATE_HYPE).toFixed());
    expect(
      hype(after.undelegated).minus(before.undelegated).toFixed(),
      "undelegated 应等额回流",
    ).toBe(hype(UNDELEGATE_HYPE).toFixed());
  });

  test("路径 4：cWithdraw 进 7 天队列，pending 计数与倒计时同步", async ({ page }) => {
    const before = await readDelegatorSummary(user);
    await openStakingPage(page);

    await page.getByTestId("staking-open-transfer").click();
    await expect(page.getByTestId("staking-transfer-dialog")).toBeVisible();
    await page.getByTestId("staking-transfer-direction").click();
    await expect(page.getByTestId("staking-transfer-direction")).toContainText(
      "Staking Balance to Spot Balance",
    );
    // staking→spot 一侧的可用额是 staking 账户里的 undelegated。
    await waitForAvailable(page, "staking-transfer-dialog", "Available to Stake", WITHDRAW_HYPE);
    await page.locator("#staking-transfer-amount").fill(WITHDRAW_HYPE);

    const evidence = await submitAndCapture(page, "staking-transfer-submit", "cWithdraw");
    await attachEvidence("cWithdraw", evidence);
    expectExchangeOk(evidence, "cWithdraw");
    expect(evidence.action["wei"]).toBe(wei(WITHDRAW_HYPE));

    await expectSuccessToast(page, 30_000);
    await expect(page.getByTestId("staking-transfer-dialog")).toBeHidden({ timeout: 30_000 });

    const after = await readDelegatorSummary(user);
    // 按 time desc 自排再截：HL 未文档化 `delegatorHistory` 的顺序，
    // 裸 slice 万一拿到最旧的六条，附件里就正好没有本次那笔。
    const history = [...(await readDelegatorHistory(user))].sort((a, b) => b.time - a.time);
    await attachEvidence("cWithdraw-info", { before, after, history: history.slice(0, 6) });
    expect(after.nPendingWithdrawals - before.nPendingWithdrawals, "未完成提取计数应 +1").toBe(1);
    expect(
      hype(after.totalPendingWithdrawal).minus(before.totalPendingWithdrawal).toFixed(),
      "未完成提取金额应精确增加提取额",
    ).toBe(hype(WITHDRAW_HYPE).toFixed());

    // 🔴 断言渲染值之前先整页重载：`useStakingOverview` 没有 refetchInterval，写落地后
    // 唯一那次 invalidate 紧跟 `/exchange` 回包发出，HL 若尚未索引这笔就再也不会补拉，
    // 断言会以 30s 超时假失败。重载 = 一次干净的权威回读。
    await openStakingPage(page);

    // Staking Balance 卡片：`<金额> HYPE (n)` 与权威 summary 逐字一致。
    const pendingText = `${hype(after.totalPendingWithdrawal).toFormat(8)} HYPE (${String(
      after.nPendingWithdrawals,
    )})`;
    await expect(page.getByText(pendingText, { exact: true }).first()).toBeVisible({
      timeout: 30_000,
    });

    // Action History：最新一行是本笔 initiated，倒计时按 7 天窗口起表。
    await page.getByRole("tab", { name: "Staking Action History" }).click();
    // 面板同时只渲染一张表（tab 条件挂载），故 `table tbody tr` 唯一。
    // 不用 `getByLabel`：`@sigla/uikit` 的 `Table` 不透传 `aria-label`（见报告「顺带发现」）。
    const firstRow = page.locator("table tbody tr").first();
    await expect(firstRow).toContainText("Staking to Spot Transfer Initiated", { timeout: 30_000 });
    await expect(firstRow).toContainText(/6d \d{2}:\d{2}:\d{2}/);
    await page.screenshot({ path: test.info().outputPath("withdraw-pending.png") });
    await test.info().attach("withdraw-pending", {
      path: test.info().outputPath("withdraw-pending.png"),
      contentType: "image/png",
    });
  });
});
