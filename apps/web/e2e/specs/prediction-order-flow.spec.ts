import { expect, test } from "../fixtures/prediction";

/**
 * prediction 写路径旅程（确定性层）。
 *
 * 抓的浏览器专属故障面 = **门态阶梯 → 票据 → 真签名 → CLOB 应答 → 用户反馈**这条跨 provider
 * 装配链。逻辑侧（order struct / tick 网格 / 拒单分类 / 门判据）已由 `contexts/prediction` 的
 * `PredictionOrderSession.integration` `clobWriteClient.test` `orderReject.test` `tradingGate.test`
 * 覆盖——**不在此重复**（ADR-0051「能被低层抓到的 bug 绝不上 e2e」）。
 *
 * 🔴 **为什么必须 mock、不能真下单**：Polymarket **永久无 testnet**（ADR-0067：CLOB 无 Amoy host，
 * SDK 的 `preproduction` chainId 仍是 137）⇒ 真实 = mainnet 真钱。且三条主流程都**不可重复**：
 * 授权是链上永久状态（第二次跑走的是另一条分支）、真单会成交产生真持仓。真实签名链路的验证档位
 * 是**人工一次性真钱冒烟**（ADR-0067 决策 6），不进套件。
 *
 * app 侧跑真实代码：真 EIP-712 L1 签名 → 真 HMAC L2 header → 真 order struct（含 builderCode），
 * 只有 CLOB 的应答是伪造的（同 hlMock 对 `/exchange` 的做法）。
 */

/** 默认夹具里的 binary event（`BTC_EVENT`）。 */
const DETAIL_URL = "/en-US/prediction/markets/will-btc-hit-100k";

const ticketSubmit = (page: import("@playwright/test").Page) =>
  page.getByTestId("prediction-ticket-submit");

test.describe("prediction 门未就绪", { tag: "@smoke" }, () => {
  // 缺交易授权 ⇒ 门落 `NeedsEnableTrading`。
  // 🔴 这个态在**真实环境里看不到**：确定性层身份是全网公开的 Hardhat #1，它的 Polymarket 代理
  // 钱包早被陌生人授权满了（且 gasless 可随时被任何人翻转）——门态只有靠夹具才钉得住。
  test.use({ predictionMock: { chain: { approvalsGranted: false } } });

  test("票据出 Enable Trading 门 CTA，**不出**提交按钮（门挡在下单之前）", async ({ page }) => {
    await page.goto(DETAIL_URL);

    await expect(page.getByTestId("prediction-gate-enable-trading")).toBeVisible();
    // 三元的另一支：门未就绪时提交按钮整个不渲染，不是渲染成 disabled。
    await expect(ticketSubmit(page)).toHaveCount(0);
  });

  test("点 Enable Trading → 逐步授权弹窗开（不真签，只验装配）", async ({ page }) => {
    await page.goto(DETAIL_URL);

    await page.getByTestId("prediction-gate-enable-trading").click();

    await expect(page.getByTestId("prediction-enable-trading-modal")).toBeVisible();
  });
});

test.describe("prediction 门未就绪（另一支：钱包未部署）", { tag: "@smoke" }, () => {
  /**
   * 门有**两步**（ADR-0067 决策 1）：`deploy`（relayer 部署代理钱包）+ `approve`（交易授权批）。
   * 上面那组测的是缺 approve；本组测缺 deploy——**判据不同源**：deploy 读 relayer `/deployed`
   * 的 registry 真相（不是链上 bytecode，registry 滞后于 mined，ADR-0067 决策 5），
   * approve 读链上 allowance。任一缺口都该把门挡下来。
   */
  test.use({ predictionMock: { chain: { walletDeployed: false } } });

  test("relayer 说未部署 → 门同样挡住（不因授权齐全就放行）", async ({ page }) => {
    await page.goto(DETAIL_URL);

    await expect(page.getByTestId("prediction-gate-enable-trading")).toBeVisible();
    await expect(ticketSubmit(page)).toHaveCount(0);
  });
});

test.describe("prediction 门就绪但余额不足", { tag: "@smoke" }, () => {
  test.use({ predictionMock: { chain: { pusdBalance: "0" } } });

  test("提交按钮当场说破「Not enough balance」且不可点（不让用户签完再等 400）", async ({
    page,
  }) => {
    await page.goto(DETAIL_URL);

    await page.getByLabel("Number of shares").fill("10");

    const submit = ticketSubmit(page);
    await expect(submit).toBeVisible();
    await expect(submit).toBeDisabled();
    await expect(submit).toContainText("Not enough balance");
  });
});

test.describe("prediction 下单成功", { tag: "@smoke" }, () => {
  test("填 shares → 估值算出来 → 提交 → CLOB 收到单 → 成功反馈", async ({ page }) => {
    await page.goto(DETAIL_URL);

    await page.getByLabel("Number of shares").fill("10");

    // 票据把「买 10 股 @ 62¢」折成金额：成本 < 到手（结算价恒 $1.00/股）。
    await expect(page.getByText("$10.00", { exact: true })).toBeVisible();

    const orderRequest = page.waitForRequest(
      (r) => r.url().includes("clob.polymarket.com/order") && r.method() === "POST",
    );

    const submit = ticketSubmit(page);
    await expect(submit).toBeEnabled();
    await submit.click();

    // 钉住真的发出了单——**payload 形状不在这里断言**（那是 clobWriteClient.test 的活）。
    await orderRequest;

    await expect(page.getByText("Order placed.")).toBeVisible();
  });
});

test.describe("prediction 下单被拒", { tag: "@smoke" }, () => {
  /**
   * 🔴 拒单走 SDK 的**第二副面孔**：非 2xx 时它**不抛异常**，回 `{ error, status }`，
   * 且详情在 `error` 字段而非 `errorMsg`——d.ts 只承认成功那副。本仓的拒单文案分支曾因此
   * **从上线起就是死代码**，正是这条链缺 e2e 兜底的直接产物。
   */
  test.use({ predictionMock: { clobWrite: { rejectOrder: "not enough balance / allowance" } } });

  test("出**消歧后**的错误文案 + 表单保活（不清空输入、不卡死在 loading）", async ({ page }) => {
    await page.goto(DETAIL_URL);

    await page.getByLabel("Number of shares").fill("10");
    await ticketSubmit(page).click();

    /**
     * 🔴 断言**正向信号**，不断言「成功 toast 不存在」——缺席型断言会在点击后立刻求值、
     * 赶在 toast 渲染之前通过，于是**拒单坏掉时测试照样绿**（本条的初版就是这么假绿的，
     * 由红证当场逮到）。
     *
     * 这条文案还顺带钉住了跨层消歧：服务端把「余额不足」与「授权没同步」**合写一条**，
     * 由 domain 的 `classifyPredictionReject` 拿**链上余额**交叉消歧。此处余额 1000 pUSD
     * 远大于成本 ⇒ 必须落 `approvalNotSynced` 那一支，而不是笼统的「Order failed」。
     */
    await expect(page.getByText("Your trading approval isn't synced yet.")).toBeVisible();

    // 表单保活：用户填的 10 股还在，不必重填。
    await expect(page.getByLabel("Number of shares")).toHaveValue("10");
    // 票据仍可再次提交（没被拒单卡死在 loading）。
    await expect(ticketSubmit(page)).toBeEnabled();
  });
});
