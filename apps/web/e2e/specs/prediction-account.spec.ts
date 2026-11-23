import type { Locator, Page } from "@playwright/test";
import { privateKeyToAccount } from "viem/accounts";

import { E2E_DEV_PK } from "../devIdentity";
import { expect, test } from "../fixtures/prediction";
import {
  PREDICTION_DEPOSIT_ADDRESS,
  PREDICTION_DEPOSIT_ADDRESS_SVM,
  PREDICTION_WITHDRAWAL_ADDRESS,
} from "../mocks/polymarketAccount";
import { PREDICTION_ACTIVE_WALLET } from "../mocks/polymarketChain";

/**
 * prediction 账户面旅程（确定性层）——`/prediction/mine` 路由面 + 从它拉起的**充值弹窗**。
 *
 * ⚠️ **充值不再是路由面**（ADR-0081）：`/prediction/deposit` 整页已删，改为就地弹窗 ⇒ 所有充值断言的
 * 入口都是「goto mine 页 → 点 Deposit」。断言**目标**一字未改（复制按钮 / 最小额 / 进度三态 /
 * 失败态绝不渲地址），换的只是容器。
 *
 * 抓的浏览器专属故障面 = **身份派生 → 链上余额 → Data API / bridge → 整页装配**这条跨 provider 链：
 * 从 master EOA 派生 Polymarket 代理地址、按地址读 pUSD、再拿它去问持仓/活动/充值地址——**任何一环
 * 错位在低层都测不出来**（低层各自的 mapper / hook 已有 `mapPosition.test`、`fetchPositions.integration`、
 * `depositProgress.test` 等覆盖，此处不重复）。
 *
 * ⚠️ **这两个面有数秒级异步沉降**（派生地址 → RPC → data-api 三跳）。断言一律等**沉降后的正向信号**，
 * 别断言「空」——读得太早会把加载中误判成空态（侦查时当场踩过）。
 */

const MINE_URL = "/en-US/prediction/mine";

/**
 * 收款账户的短址——details 区那条**核对信息**（短址、不可复制），与 bridge 地址刻意长得不一样。
 * 大小写不敏感：地址在链上派生时是 checksum 形态、夹具常量是全小写，两者是同一个地址。
 */
const ACCOUNT_SHORT_ADDRESS = new RegExp(
  `${PREDICTION_ACTIVE_WALLET.slice(0, 6)}\u2026${PREDICTION_ACTIVE_WALLET.slice(-4)}`,
  "i",
);

/** Data API 持仓行（形状 = `DataApiPositionDto`，字段照 `mapPosition` 消费的那些）。 */
const BTC_POSITION = {
  asset: "1001",
  conditionId: "0xcond-btc",
  size: 42,
  avgPrice: 0.55,
  initialValue: 23.1,
  currentValue: 26.04,
  cashPnl: 2.94,
  percentPnl: 12.72,
  totalBought: 23.1,
  realizedPnl: 0,
  curPrice: 0.62,
  redeemable: false,
  title: "Will BTC hit $100k?",
  icon: "",
  eventSlug: "will-btc-hit-100k",
  outcome: "Yes",
};

test.describe("prediction 我的持仓（空账户基线）", () => {
  test("四张汇总卡 + 三 tab 齐出；持仓空态说人话（不是白板）", async ({ page }) => {
    await page.goto(MINE_URL);

    // 活跃 deposit wallet 的链上余额（按地址区分，非其他候选账户的）。
    await expect(page.getByText("$1,000.00")).toBeVisible();

    await expect(page.getByRole("tab", { name: "Positions" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Orders" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "History" })).toBeVisible();

    // 空态是**有文案的空态**，不是渲染不出来的白板。
    await expect(page.getByText("No positions", { exact: true })).toBeVisible();
    await expect(page.getByTestId("prediction-position-row")).toHaveCount(0);
  });

  test("Orders tab 是**签名门**空态，不是空列表（挂单无公开 endpoint，看列表就要签）", async ({
    page,
  }) => {
    await page.goto(MINE_URL);
    await page.getByRole("tab", { name: "Orders" }).click();

    await expect(page.getByRole("button", { name: "View open orders" })).toBeVisible();
    await expect(page.getByTestId("prediction-order-row")).toHaveCount(0);
  });

  test("History tab 活动空态", async ({ page }) => {
    await page.goto(MINE_URL);
    await page.getByRole("tab", { name: "History" }).click();

    await expect(page.getByText("No activity", { exact: true })).toBeVisible();
  });
});

/**
 * CLOB 挂单行（形状 = `ClobOpenOrderDto`）。`order_type: "GTC"` ⇒ `expirationMs` 恒 null
 * （Sigla 只造 GTC；GTD 分支是为「别处挂的单」留的，归 `mapOpenOrder.test`）。
 */
const RESTING_ORDER = {
  id: "0xorder-e2e-1",
  asset_id: "1001",
  market: "0xcond-btc",
  side: "BUY",
  outcome: "Yes",
  price: "0.55",
  original_size: "100",
  size_matched: "20",
  order_type: "GTC",
  expiration: "0",
  status: "LIVE",
};

test.describe("prediction 挂单（签名后才看得到）", () => {
  test.use({ predictionMock: { clobWrite: { openOrders: [RESTING_ORDER] } } });

  /**
   * 🔴 挂单是**认证数据**，Polymarket 没有公开 endpoint ⇒ 看一眼列表就得签一次名（打破了本 context
   * 其余读路径的「零签名」惯例，ADR-0071）。所以这条旅程的第一步不是取数、是解锁。
   */
  test("解锁 → 挂单行装配出来（价格 / 已成交量都落到位）", async ({ page }) => {
    await page.goto(MINE_URL);
    await page.getByRole("tab", { name: "Orders" }).click();

    await page.getByRole("button", { name: "View open orders" }).click();

    const row = page.getByTestId("prediction-order-row");
    await expect(row).toHaveCount(1);
    // 价格 / 已成交量 / 名义额都从 DTO 落到行上（55¢ × 100 股，已成交 20）。
    await expect(row).toContainText("55¢");
    await expect(row).toContainText("20 / 100");
    // GTC ⇒ `expirationMs` 恒 null ⇒ 渲染成「永不过期」而不是某个假到期时刻。
    await expect(row).toContainText("Until cancelled");
    // Gamma join 上来的富化标题（缺富化时整行降级为占位，不丢单）。
    await expect(row).toContainText("Yes");
  });

  test.describe("解锁失败", () => {
    test.use({ predictionMock: { clobWrite: { failCreds: true } } });

    test("creds 派生 401 → 明确失败态 + 重试出路（不是永远转圈）", async ({ page }) => {
      await page.goto(MINE_URL);
      await page.getByRole("tab", { name: "Orders" }).click();
      await page.getByRole("button", { name: "View open orders" }).click();

      await expect(page.getByText("Couldn't load your orders")).toBeVisible();
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    });
  });

  test("撤单 → 打到 CLOB 的撤单端（DELETE /order）", async ({ page }) => {
    await page.goto(MINE_URL);
    await page.getByRole("tab", { name: "Orders" }).click();
    await page.getByRole("button", { name: "View open orders" }).click();
    await expect(page.getByTestId("prediction-order-row")).toHaveCount(1);

    const cancelRequest = page.waitForRequest(
      (r) => r.url().includes("clob.polymarket.com/order") && r.method() === "DELETE",
    );
    // ⚠️ 必须**在行内**精确定位：页面上还有一个「Cancel all」排在前面，`/Cancel/i` 会先命中它
    // ——那是另一个 endpoint，测出来的就是别的东西了。
    await page
      .getByTestId("prediction-order-row")
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await cancelRequest;
  });
});

test.describe("prediction 钱在别的账户里", () => {
  /**
   * Polymarket 的账户是**复数**：同一个 owner EOA 可能对应多个 deposit wallet（不同钱包类型 /
   * 历史迁移），而 Sigla 只能交易其中「活跃」那个。钱躺在别处时**必须说破**——否则用户看到
   * 余额 0 会以为钱丢了。
   */
  test.use({ predictionMock: { chain: { otherAccountsBalance: "250" } } });

  test("其他候选账户有余额 → 明确提示钱在哪、且不计入可交易余额", async ({ page }) => {
    await page.goto(MINE_URL);

    await expect(page.getByText("You have funds in other Polymarket accounts")).toBeVisible();
    // 「没丢，只是 Sigla 还不能用它交易」——这句是这个提示存在的全部意义。
    await expect(page.getByText(/This money isn't lost/)).toBeVisible();
  });
});

test.describe("prediction 我的持仓（有持仓）", () => {
  test.use({ predictionMock: { account: { positions: [BTC_POSITION] } } });

  test("持仓行装配出来：标题 / 方向 / 盈亏都落到位", async ({ page }) => {
    await page.goto(MINE_URL);

    const row = page.getByTestId("prediction-position-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Will BTC hit $100k?");
    await expect(row).toContainText("Yes");
  });
});

test.describe("prediction 我的持仓（取数失败）", () => {
  test.use({ predictionMock: { account: { failPositions: true } } });

  test("Data API 500 → 页面骨架仍在（汇总卡 + tab 不跟着塌）", async ({ page }) => {
    await page.goto(MINE_URL);

    // 取数挂了不该连累整页：tab 骨架照渲。
    await expect(page.getByRole("tab", { name: "Positions" })).toBeVisible();
    await expect(page.getByTestId("prediction-position-row")).toHaveCount(0);
  });
});

/**
 * 打开充值弹窗：mine 页 → 点 Deposit → 等窗内的正向信号（地址已到）。
 *
 * ⚠️ 等的是**地址**不是弹窗本身：弹窗一点就在，而窗内内容要走「派生账户 → RPC → POST /deposit」
 * 三跳；不等沉降就断言会把加载中误判成缺席（本 spec 文件头那条教训的同一形状）。
 */
/** mine 页的 Deposit 入口钮。⚠️ 必须限定在 `main` 内——全局 header 还有一个 **HL 的** Deposit 钮。 */
// 🔴 限定到**账户操作区**那一份：A-15 之后本页顶部的 `PredictionNav` 也有一个 Deposit（全局入口），
// 两者拉起同一个弹窗，但按名字在 `main` 里找会同时命中两个 ⇒ strict mode violation。
const depositTrigger = (page: Page): Locator =>
  page
    .getByTestId("prediction-profile-header")
    .getByRole("button", { name: "Deposit", exact: true });

async function openDepositDialog(page: Page): Promise<Locator> {
  await page.goto(MINE_URL);
  await depositTrigger(page).click();
  const dialog = page.getByTestId("prediction-deposit-dialog");
  await expect(dialog.getByTestId("prediction-deposit-address")).toBeVisible();
  return dialog;
}

test.describe("prediction 充值弹窗（容器）", () => {
  test("mine 页点 Deposit 就地开窗；Esc 关掉后回到原处（持仓上下文没丢）", async ({ page }) => {
    const dialog = await openDepositDialog(page);
    await expect(dialog).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // 🔴 弹窗的全部意义：关掉之后用户还在他刚才那一页上（换页面就没这一条了）。
    await expect(page).toHaveURL(/\/prediction\/mine/);
    await expect(page.getByRole("tab", { name: "Positions" })).toBeVisible();
  });

  /**
   * 🔴 **反回归线**（ADR-0081 决策 9）：申请充值地址是**有副作用的写请求**。所有数据 hook 都住在
   * `DialogContent` 内部 ⇒ 不开窗就不该发。把它们提到入口按钮那一层，就会变成「每次进 mine 页都
   * 申请一次地址」——一个纯新增的回归，而它在 UI 上完全看不出来。
   */
  test("不开窗就不发申请收款地址的写请求", async ({ page }) => {
    const depositWrites: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("bridge.polymarket.com/deposit")) {
        depositWrites.push(req.url());
      }
    });

    await page.goto(MINE_URL);
    // 先等页面**沉降完**（余额出来 = 身份链跑完），否则「还没发」只是「还没来得及发」。
    await expect(page.getByText("$1,000.00")).toBeVisible();
    expect(depositWrites).toHaveLength(0);

    await depositTrigger(page).click();
    await expect(
      page.getByTestId("prediction-deposit-dialog").getByTestId("prediction-deposit-address"),
    ).toBeVisible();
    expect(depositWrites.length).toBeGreaterThan(0);
  });
});

test.describe("prediction 充值", () => {
  test("选择器 + 充值地址 + 最小额 + 到账账户余额，一次装配齐", async ({ page }) => {
    const dialog = await openDepositDialog(page);

    // bridge 申请来的地址（`POST /deposit`，真实端幂等）。
    await expect(dialog.getByRole("button", { name: /Copy deposit address 0xEd0F/ })).toBeVisible();

    // 两个选择器（Tokens / Chains）+ 默认选中 USDC on Ethereum（响应顺序第一条）。
    await expect(dialog.getByTestId("prediction-deposit-token-picker")).toContainText("USDC");
    await expect(dialog.getByTestId("prediction-deposit-chain-picker")).toContainText("Ethereum");

    // 最小额（**实时来自 API**，夹具 Ethereum = $5）与「钱落在哪个账户」的余额。
    await expect(dialog.getByText("Min $5.00")).toBeVisible();
    // 余额与标签同一行断言（格式化走 formatCapacityQuote，带千分位）。
    await expect(dialog.getByText(/Polymarket balance\s*1,000\.00 pUSD/)).toBeVisible();
  });

  /**
   * 🔴 **本功能风险最高的一条**：地址随**地址族**变，不随链变。切错族 = 钱进虚空，而 UI 上
   * 「地址没变」与「地址该变却没变」长得一模一样 ⇒ 必须有一条非-EVM 链在夹具里（Solana）。
   */
  test("切到 Solana → 地址换成另一个族的地址；EVM 链之间切换地址保持不变", async ({ page }) => {
    const dialog = await openDepositDialog(page);
    const address = dialog.getByTestId("prediction-deposit-address");
    await expect(address).toHaveText(PREDICTION_DEPOSIT_ADDRESS);

    // EVM ↔ EVM：**地址不变是正确行为**（所有 EVM 链共用同一个 EVM 地址），不是 bug。
    await dialog.getByTestId("prediction-deposit-chain-picker").click();
    await page.getByRole("option", { name: /Polygon/ }).click();
    await expect(dialog.getByTestId("prediction-deposit-chain-picker")).toContainText("Polygon");
    await expect(address).toHaveText(PREDICTION_DEPOSIT_ADDRESS);

    // 跨族：地址必须真的换掉。
    await dialog.getByTestId("prediction-deposit-chain-picker").click();
    await page.getByRole("option", { name: /Solana/ }).click();
    await expect(address).toHaveText(PREDICTION_DEPOSIT_ADDRESS_SVM);
    // 地址族提示恒显、随链变——它是防丢钱信息，**不许**藏进折叠区。
    await expect(dialog.getByText(/only accepts assets sent on Solana/)).toBeVisible();
  });

  /** (币, 链) 联动的两条方向；穷举归 `depositSelection.test.ts`，这里只验壳真把领域规则接上了。 */
  test("选单链币 → 链自动跳过去且链列表相应收窄；选一条不收当前币的链 → 币被自动换掉", async ({
    page,
  }) => {
    const dialog = await openDepositDialog(page);
    const tokenPicker = dialog.getByTestId("prediction-deposit-token-picker");
    const chainPicker = dialog.getByTestId("prediction-deposit-chain-picker");

    // SOL 只存在于 Solana ⇒ 选它，链被强制跳过去。
    await tokenPicker.click();
    await page.getByRole("option", { name: /^SOL$/ }).click();
    await expect(tokenPicker).toContainText("SOL");
    await expect(chainPicker).toContainText("Solana");

    // 「收窄」= 收该币的链单独成组，且组里只有 Solana 一条。
    await chainPicker.click();
    const supported = page.getByRole("group", { name: "Accepts this token" });
    await expect(supported.getByRole("option")).toHaveCount(1);
    await expect(supported.getByRole("option")).toContainText("Solana");

    // 🔴 选一条不收 SOL 的链（Ethereum 在「Switches the token」组里）⇒ 币被换成该链上的 USDC，
    // 屏幕上永远不出现「往 Ethereum 打 SOL」这个收不到的组合。
    await page.getByRole("option", { name: /Ethereum/ }).click();
    await expect(chainPicker).toContainText("Ethereum");
    await expect(tokenPicker).toContainText("USDC");
  });
});

/**
 * 真实端有 **137 个不重复 symbol**（实调 `GET /supported-assets`：221 行 / 13 链），远超列表的
 * `max-h` ⇒ Tokens 下拉**必然要滚**。夹具默认那五条撑不满，滚动断言会恒绿——故本组单独喂长表。
 */
const LONG_TOKEN_TABLE = Array.from({ length: 40 }, (_, i) => ({
  chainId: "1",
  chainName: "Ethereum",
  token: {
    name: `Token ${i}`,
    symbol: `TK${String(i).padStart(2, "0")}`,
    address: `0x${String(i).padStart(4, "0")}`,
    decimals: 18,
  },
  minCheckoutUsd: 5,
}));

test.describe("prediction 充值选择器 · 弹窗内浮层的滚动", () => {
  test.use({ predictionMock: { account: { supportedAssets: LONG_TOKEN_TABLE } } });

  /**
   * 🔴 **只有真浏览器抓得到**：列表 DOM 上一直是可滚的（`overflow-y-auto` 在），坏的是**滚轮事件**——
   * Radix Dialog 把 `RemoveScroll` 挂在 Overlay 上、只把 `DialogContent` 注册为 shard，而
   * `react-remove-scroll` 在 `document` 上的 wheel 监听对**任何不在 shard 内的 target** 无条件
   * `preventDefault()`（`SideEffect.js`：`shardNodes.length > 0 ? … : !noIsolation`，
   * 而 `noIsolation` 不在 `RemoveScroll.defaultProps` 里 ⇒ 恒 `true`）。
   * popover 被 portal 到 `document.body` ⇒ 正好落在 shard 外。
   *
   * ⚠️ 断言必须用**滚轮**：键盘 ↓ 与拖滚动条都不走 wheel，两者在 bug 存在时照样能滚 ⇒ 换成它们即恒绿。
   */
  test("Tokens 下拉的长列表能用滚轮滚动（弹窗的 scroll-lock 不许掐死窗内浮层）", async ({
    page,
  }) => {
    const dialog = await openDepositDialog(page);
    await dialog.getByTestId("prediction-deposit-token-picker").click();

    const list = page.locator("[data-slot=command-list]");
    await expect(list).toBeVisible();
    // 先确认它**确实溢出**了——否则 scrollTop 恒 0，测的是「没内容可滚」而不是「滚不动」。
    expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);

    // wheel 按指针位置派发 ⇒ 必须先把指针移到列表上。
    await list.hover();
    await page.mouse.wheel(0, 400);

    await expect.poll(async () => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });
});

test.describe("prediction 充值 details 折叠区", () => {
  test("展开 → 五行事实可见（You receive 是 pUSD）；且全程不出现滑点百分比", async ({ page }) => {
    const dialog = await openDepositDialog(page);

    // 🔴 **默认折叠**同时是安全约束：收款地址与账户地址都是 42 字符 hex，折叠保证两个裸 hex 不同屏。
    await expect(dialog.getByText(ACCOUNT_SHORT_ADDRESS)).toHaveCount(0);

    await dialog.getByRole("button", { name: "Deposit details" }).click();

    await expect(dialog.getByText("Minimum")).toBeVisible();
    // `exact` 是必须的：标题行右侧那个 `Min $5.00` 也含这四个字符（同一个值、两处露出）。
    await expect(dialog.getByText("$5.00", { exact: true })).toBeVisible();
    // 到账资产是 **pUSD**，不是稿子写的「USDC on Sigla」——Sigla 不托管任何资产。
    await expect(dialog.getByText("You receive")).toBeVisible();
    await expect(dialog.getByText("pUSD", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Credited to")).toBeVisible();
    await expect(dialog.getByText(ACCOUNT_SHORT_ADDRESS)).toBeVisible();
    await expect(dialog.getByText("Conversion")).toBeVisible();
    await expect(dialog.getByText("Network fee")).toBeVisible();

    /**
     * 🔴 稿子那行 `Price impact: 0.00% / < 0.25%` **不许出现**：bridge 没有任何报价 endpoint，
     * 那几个数是按币种类别写死的启发式。编一个金额相关的数字 = 对用户撒谎。
     */
    await expect(dialog.getByText(/\d+(\.\d+)?%/)).toHaveCount(0);
    // 同理：`/supported-assets` 全文 0 处 lightning，Bitcoin 链只有 BTC 一个资产。
    await expect(dialog.getByText(/Lightning/i)).toHaveCount(0);
  });
});

/**
 * bridge `/status` 的腿（形状 = `DepositLegDto`）。相位判据见 `deriveDepositProgress`：
 * 有非终态腿 → `bridging`；有 FAILED 腿 → `failed`；全 COMPLETED 但余额没涨 → `bridged`
 * （**不是完成**——包装成 pUSD 那步还在途，这正是本模块存在的唯一理由）。
 */
const leg = (status: string) => ({
  status,
  /**
   * 🔴 必须晚于**基线时刻**（首次打开充值弹窗时记的 `sinceMs`）：`/status` 返回该地址的**全部历史**
   * 转账（实测几天前那笔至今仍在响应里），只认基线之后的腿——用固定的过去时间戳会被正确地
   * 滤掉，相位恒 `idle`、卡根本不渲染（本条初版就是这么写错的）。
   * 取「一小时后」而非 `Date.now()`：夹具在模块加载时求值一次，留足余量免得跑到这条时已过期。
   */
  createdTimeMs: Date.now() + 3_600_000,
  txHash: "0xe2edeadbeef",
});

test.describe("prediction 充值进度", () => {
  test.describe("桥接中", () => {
    test.use({ predictionMock: { account: { depositLegs: [leg("PROCESSING")] } } });

    test("有非终态腿 → 进行中提示（用户知道钱在路上，不必刷新)", async ({ page }) => {
      const dialog = await openDepositDialog(page);
      await expect(dialog.getByText("Deposit in progress")).toBeVisible();
      /**
       * 文案史（SIGLA-91 条 3）：初版是 "We spotted your transfer. This usually takes under a
       * minute."（305fc396 引入、本 spec 照断）；4a99994b 冻结英文源时改写为
       * "We detected your transfer. The bridge is processing it."，断言未跟 → 基线常驻红。
       * 现按 `DepositProgressCard.tsx` 现行文案断言。
       */
      await expect(dialog.getByText(/We detected your transfer/)).toBeVisible();
    });
  });

  test.describe("桥完了但 pUSD 没到账", () => {
    test.use({ predictionMock: { account: { depositLegs: [leg("COMPLETED")] } } });

    /**
     * 🔴 **`/status` 的 COMPLETED ≠ pUSD 到账**——桥的终点是 USDC.e，包装成 pUSD 那步不在它里头。
     * 所以这里必须仍显「进行中/等待余额」，**绝不能报成功**：报早了用户会以为能下单了。
     */
    test("腿全 COMPLETED 但余额未涨 → 仍是等待态，不谎报完成", async ({ page }) => {
      const dialog = await openDepositDialog(page);
      await expect(dialog.getByText("Deposit in progress")).toBeVisible();
      await expect(dialog.getByText(/Waiting for your pUSD balance/)).toBeVisible();
      await expect(dialog.getByText("Funds credited")).toHaveCount(0);
    });
  });

  test.describe("转账失败", () => {
    test.use({ predictionMock: { account: { depositLegs: [leg("FAILED")] } } });

    test("有 FAILED 腿 → 明确告知失败（不让用户无限等下去）", async ({ page }) => {
      const dialog = await openDepositDialog(page);
      await expect(dialog.getByText("Transfer failed")).toBeVisible();
    });
  });
});

test.describe("prediction 充值取地址失败", () => {
  test.use({ predictionMock: { account: { failDepositAddress: true } } });

  test("bridge 400 → **绝不**渲染出一个地址让用户往里打钱", async ({ page }) => {
    await page.goto(MINE_URL);
    await depositTrigger(page).click();
    const dialog = page.getByTestId("prediction-deposit-dialog");

    /**
     * 先等**正向的错误态信号**再断言缺席——否则 `toHaveCount(0)` 会在地址渲染之前就满足，
     * 变成一条永远绿的假测试（本 spec 的姊妹条就是这么被红证逮到的）。
     */
    await expect(dialog.getByText("Couldn't get a deposit address")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Retry" })).toBeVisible();

    // 地址必须缺席：这条是**钱的安全线**，渲染一个错地址等于让用户把钱打进虚空。
    await expect(dialog.getByRole("button", { name: /Copy deposit address/ })).toHaveCount(0);
    await expect(dialog.getByTestId("prediction-deposit-address")).toHaveCount(0);
    // 而且必须写明「你还没转任何钱」——否则用户会以为刚才那笔已经发出去了。
    await expect(dialog.getByText(/Nothing was sent/)).toBeVisible();
  });
});

/**
 * ── 提现弹窗（ADR-0082）────────────────────────────────────────────────────────
 *
 * 与充值**同容器不同性质**：提现要签一次名、地址与目的地绑定且**明令不许预生成**。
 * 故这一组的重点是三条**否定断言**——「没点 CTA 之前一个申请都没发」「失败态不残留地址」
 * 「发出去的 body 与屏幕上的目的地逐字一致」。钱走错地方比任何肯定断言都贵。
 *
 * ⚠️ **签名 + relayer 执行在确定性层跑不了**（夹具让 relayer 恒 503）⇒ 提交必然以失败告终。
 * 这不削弱上面三条：它们全在签名之前/之后。签名那一步的正确性由 integration 层（注入 fake
 * session）与真钱冒烟负责。
 */

/** 连接的钱包地址（确定性层身份 = Hardhat #1）——「Use connected」填的必须**就是它**。 */
const CONNECTED_ADDRESS = privateKeyToAccount(E2E_DEV_PK).address;

/** mine 页的 Withdraw 入口钮。⚠️ 限定在 `main` 内——全局 header 还有一个 **HL 的** Withdraw。 */
const withdrawTrigger = (page: Page): Locator =>
  page.getByRole("main").getByRole("button", { name: "Withdraw", exact: true });

async function openWithdrawDialog(page: Page): Promise<Locator> {
  await page.goto(MINE_URL);
  // 先等页面沉降（余额出来 = 身份链跑完）——窗内内容全依赖它。
  await expect(page.getByText("$1,000.00")).toBeVisible();
  await withdrawTrigger(page).click();
  const dialog = page.getByTestId("prediction-withdraw-dialog");
  await expect(dialog.getByTestId("prediction-withdraw-amount")).toBeVisible();
  return dialog;
}

/** 把一张提现表填满（地址 / 金额 / 币 / 链）——多条用例的共同前置。 */
async function fillWithdrawForm(
  page: Page,
  dialog: Locator,
  amount = "2",
  chain = /Polygon/,
): Promise<void> {
  await dialog.getByTestId("prediction-withdraw-recipient").fill(CONNECTED_ADDRESS);
  await dialog.getByTestId("prediction-withdraw-amount").fill(amount);
  await dialog.getByTestId("prediction-withdraw-token-picker").click();
  await page.getByRole("option", { name: /^USDC$/ }).click();
  await dialog.getByTestId("prediction-withdraw-chain-picker").click();
  await page.getByRole("option", { name: chain }).click();
}

test.describe("prediction 提现弹窗（容器）", () => {
  test("mine 页点 Withdraw 就地开窗；Esc 关掉后回到原处", async ({ page }) => {
    const dialog = await openWithdrawDialog(page);
    await expect(dialog).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/prediction\/mine/);
    await expect(page.getByRole("tab", { name: "Positions" })).toBeVisible();
  });

  /**
   * 🔴 **反回归线**（ADR-0082 决策 6）：申请提现地址是有副作用的写请求，且官方明令
   * "Do not pre-generate withdrawal addresses. Only generate them when you are ready to execute."
   * ⇒ **开窗、填表、改目的地都不许发**，只有点 CTA 那一刻才发。
   *
   * 与充值那条「不开窗不发申请」**同型但更严**：那边开窗即发是正确行为，这边开窗发就是违规。
   */
  test("🔴 填完整张表也不发申请——只有点 CTA 那一刻才发", async ({ page }) => {
    const withdrawRequests: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("bridge.polymarket.com/withdraw")) {
        withdrawRequests.push(req.url());
      }
    });

    const dialog = await openWithdrawDialog(page);
    expect(withdrawRequests).toHaveLength(0);

    // 🔴 地址、金额、币、链**全部填完**（含改了一次目的地）——仍然一个都没发。
    await fillWithdrawForm(page, dialog);
    await expect(dialog.getByTestId("prediction-withdraw-submit")).toBeEnabled();
    expect(withdrawRequests).toHaveLength(0);

    await dialog.getByTestId("prediction-withdraw-submit").click();
    await expect.poll(() => withdrawRequests.length).toBeGreaterThan(0);
  });
});

test.describe("prediction 提现表单", () => {
  test("「Use connected」填入的就是当前登录地址；Max 填入的就是余额全额", async ({ page }) => {
    const dialog = await openWithdrawDialog(page);

    await dialog.getByRole("button", { name: "Use connected" }).click();
    await expect(dialog.getByTestId("prediction-withdraw-recipient")).toHaveValue(
      CONNECTED_ADDRESS,
    );

    await dialog.getByRole("button", { name: "Max", exact: true }).click();
    // 夹具余额 = 1000 pUSD ⇒ **全额**（gasless 无需留 gas），一位不省。
    await expect(dialog.getByTestId("prediction-withdraw-amount")).toHaveValue("1000");
  });

  test("CTA 文案阶梯：填地址 → 地址非法 → 填金额 → 余额不足 → 未选币 → 未选链 → 可提交", async ({
    page,
  }) => {
    const dialog = await openWithdrawDialog(page);
    const cta = dialog.getByTestId("prediction-withdraw-submit");
    const recipient = dialog.getByTestId("prediction-withdraw-recipient");
    const amount = dialog.getByTestId("prediction-withdraw-amount");

    await expect(cta).toContainText("Enter recipient address");

    // 非法地址**立刻**反馈——不等到签完名才发现。
    await recipient.fill("0xnope");
    await expect(cta).toContainText("Enter a valid address");
    await expect(dialog.getByText(/valid EVM address/)).toBeVisible();

    await recipient.fill(CONNECTED_ADDRESS);
    await expect(cta).toContainText("Enter an amount");

    await amount.fill("1000.01");
    await expect(cta).toContainText("Insufficient balance");
    await expect(cta).toBeDisabled();

    await amount.fill("2");
    // 🔴 币与链**初始都是未选态**——钱的去向必须是用户主动决定的，不是被默认值替他决定的。
    await expect(cta).toContainText("Select receive token");

    await dialog.getByTestId("prediction-withdraw-token-picker").click();
    await page.getByRole("option", { name: /^USDC$/ }).click();
    await expect(cta).toContainText("Select receive chain");

    await dialog.getByTestId("prediction-withdraw-chain-picker").click();
    await page.getByRole("option", { name: /Polygon/ }).click();
    await expect(cta).toContainText("Withdraw 2 pUSD");
    await expect(cta).toBeEnabled();
  });

  test("金额输入只收数字与小数点、且不超过 pUSD 的 6 位精度", async ({ page }) => {
    const dialog = await openWithdrawDialog(page);
    const amount = dialog.getByTestId("prediction-withdraw-amount");

    await amount.fill("1a.2b3");
    await expect(amount).toHaveValue("1.23");
    await amount.fill("1.1234567");
    await expect(amount).toHaveValue("1.123456");
  });

  test("提现给自己的 Polymarket 账户 → 软警告，但不拦（白花一次签名把钱转给自己）", async ({
    page,
  }) => {
    const dialog = await openWithdrawDialog(page);

    await fillWithdrawForm(page, dialog);
    await dialog.getByTestId("prediction-withdraw-recipient").fill(PREDICTION_ACTIVE_WALLET);

    await expect(dialog.getByText(/your own Polymarket account/)).toBeVisible();
    // 它不是错误 ⇒ 仍可提交。
    await expect(dialog.getByTestId("prediction-withdraw-submit")).toBeEnabled();
  });
});

test.describe("prediction 提现提交", () => {
  test("🔴 申请提现地址的 body 与屏幕上的目的地逐字一致", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("bridge.polymarket.com/withdraw")) {
        bodies.push(req.postDataJSON() as Record<string, unknown>);
      }
    });

    const dialog = await openWithdrawDialog(page);
    await fillWithdrawForm(page, dialog);
    await dialog.getByTestId("prediction-withdraw-submit").click();

    await expect.poll(() => bodies.length).toBe(1);
    const body = bodies[0] as Record<string, string>;
    // 出金账户 = active（不是 owner EOA、不是别的候选账户）。
    // ⚠️ 大小写不敏感：链上派生出来的是 checksum 形态、夹具常量是全小写，**同一个地址**。
    expect(body["address"]?.toLowerCase()).toBe(PREDICTION_ACTIVE_WALLET.toLowerCase());
    // 屏幕上选的是 USDC on Polygon，**代币地址来自 `/supported-assets` 现查**，不是写死的。
    expect(body["toChainId"]).toBe("137");
    expect(body["toTokenAddress"]).toBeTruthy();
    // 收款地址逐字就是屏幕上那个（这一栏填错 = 钱不可逆地没了）。
    expect(body["recipientAddr"]).toBe(CONNECTED_ADDRESS);
  });

  /**
   * 签名/relayer 在确定性层必然失败 ⇒ 正好用来验失败态：**不残留任何看起来能用的地址**，
   * 且必须写明「什么都没发生」——否则用户会以为那笔钱已经出去了。
   */
  test("提交失败 → 明确失败态 + 可原地重试，且页面上不残留提现地址", async ({ page }) => {
    const dialog = await openWithdrawDialog(page);
    await fillWithdrawForm(page, dialog);
    await dialog.getByTestId("prediction-withdraw-submit").click();

    // 先等**正向的失败信号**再断言缺席（否则 toHaveCount(0) 会在渲染前就满足 = 假绿）。
    await expect(dialog.getByText("Withdrawal failed")).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText(/Nothing was sent/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();

    // 🔴 那个提现地址只为上一次的目的地配置——显示出来会诱使用户手动往一个作废地址转钱。
    await expect(dialog.getByText(/0x9F5b3c1d7aE04432D9a1cCbA8F27a1e0Fd6C4b71/i)).toHaveCount(0);
  });
});

test.describe("prediction 提现目的地（币 / 链）", () => {
  /**
   * 🔴 **非 EVM 链不出现在提现的链列表里**（ADR-0082 决策 7）：收款地址是用户手填的、填错不可逆，
   * 而只有 EVM 有 `isAddress` + EIP-55 能在提交前拦住手滑；「Use connected」那道防手滑主闸在
   * Solana / Tron / Bitcoin 上也不成立（用户连的钱包根本不是那些链的地址）。
   * **不列、不画灰项**——画成灰项等于承诺「以后会有」。
   *
   * ⚠️ 这条断言的成立**依赖夹具里那条 Solana**：一张全 EVM 的资产表下，它无论实现对错都恒绿。
   */
  test("🔴 非 EVM 链（Solana）不出现在链列表里", async ({ page }) => {
    const dialog = await openWithdrawDialog(page);

    await dialog.getByTestId("prediction-withdraw-chain-picker").click();
    // 正向信号先到：EVM 链确实列出来了。
    await expect(page.getByRole("option", { name: /Ethereum/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /Solana/ })).toHaveCount(0);
    // ⚠️ **充值侧不过这个筛子**（同一张资产表，Solana 照列——那边地址是我们给的，四个族都安全）。
    // 那条对照断言在上面「切到 Solana → 地址换成另一个族的地址」里，不在这里重复。
  });

  test("选一条不支持当前币的链 → 币被自动换掉（走的是同一条领域规则，不是第二份）", async ({
    page,
  }) => {
    const dialog = await openWithdrawDialog(page);
    const tokenPicker = dialog.getByTestId("prediction-withdraw-token-picker");
    const chainPicker = dialog.getByTestId("prediction-withdraw-chain-picker");

    await tokenPicker.click();
    await page.getByRole("option", { name: /^USDT$/ }).click();
    await expect(tokenPicker).toContainText("USDT");

    // 夹具里 Polygon 只收 USDC ⇒ 选它，币被换成 USDC。
    // 屏幕上永远不出现「往 Polygon 提 USDT」这个收不到的组合。
    await chainPicker.click();
    await page.getByRole("option", { name: /Polygon/ }).click();
    await expect(chainPicker).toContainText("Polygon");
    await expect(tokenPicker).toContainText("USDC");
  });

  test("链档**不显示最小额**（`minCheckoutUsd` 的语义是充值下限，用在提现侧无凭据）", async ({
    page,
  }) => {
    const dialog = await openWithdrawDialog(page);
    await dialog.getByTestId("prediction-withdraw-chain-picker").click();

    await expect(page.getByRole("option", { name: /Ethereum/ })).toBeVisible();
    // 充值侧那个 `$5.00` 附注在这里一个都不许有。
    await expect(page.getByRole("listbox").getByText(/^\$\d/)).toHaveCount(0);
  });

  /**
   * 🔴 **改了目的地再提交 → 重新申请一次地址，且 body 是新目的地**。
   * 这是「地址不进状态」在真浏览器里第一次被真正考验：若地址被缓存在组件状态里，
   * 第二次提交会拿着为 Ethereum 配置的地址去走 Polygon 的目的地——钱按旧地址走。
   */
  test("🔴 改了链再提交 → 又申请了一次地址，且 body 是新目的地", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("bridge.polymarket.com/withdraw")) {
        bodies.push(req.postDataJSON() as Record<string, unknown>);
      }
    });

    const dialog = await openWithdrawDialog(page);
    await fillWithdrawForm(page, dialog, "2", /Ethereum/);
    await dialog.getByTestId("prediction-withdraw-submit").click();
    await expect.poll(() => bodies.length).toBe(1);
    expect((bodies[0] as Record<string, string>)["toChainId"]).toBe("1");

    // 失败态 → 回表单 → 改链 → 再提交。
    await expect(dialog.getByText("Withdrawal failed")).toBeVisible({ timeout: 15_000 });
    await dialog.getByRole("button", { name: "Try again" }).click();
    await dialog.getByTestId("prediction-withdraw-chain-picker").click();
    await page.getByRole("option", { name: /Polygon/ }).click();
    await dialog.getByTestId("prediction-withdraw-submit").click();

    await expect.poll(() => bodies.length).toBe(2);
    // 第二次是**新申请**、且指向新目的地——绝不复用第一次那个为 Ethereum 配置的地址。
    expect((bodies[1] as Record<string, string>)["toChainId"]).toBe("137");
  });
});

test.describe("prediction 提现报价", () => {
  test("报价渲出预计到账额、到账时间与费用明细（全部来自真实报价，一个不编）", async ({ page }) => {
    const dialog = await openWithdrawDialog(page);
    await fillWithdrawForm(page, dialog);

    // 夹具报价：1980000 基础单位 / USDC 6 位 ⇒ 1.98 USDC。
    await expect(dialog.getByText(/1\.980000 USDC/)).toBeVisible();
    await expect(dialog.getByText(/~25s/)).toBeVisible();
    await expect(dialog.getByText("Transaction breakdown")).toBeVisible();
    await expect(dialog.getByText("Swap impact")).toBeVisible();

    /**
     * 🔴 稿子那两处编造元素不许出现：
     * - `You will receive = {金额} {目标币}` 的 1:1 假算式（真实到账是 1.98 不是 2）；
     * - 「Network fee paid by Sigla」——Sigla 没付任何东西。
     */
    await expect(dialog.getByText(/2\.000000 USDC/)).toHaveCount(0);
    await expect(dialog.getByText(/paid by Sigla/i)).toHaveCount(0);
  });

  test.describe("报价服务挂了", () => {
    test.use({ predictionMock: { account: { failQuote: true } } });

    /**
     * 🔴 **报价失败不阻断提现**（ADR-0082 决策 8）：`POST /withdraw` 不吃 `quoteId` ⇒ 报价纯展示、
     * 也无处设滑点。拿它当闸 = 拿供应商故障惩罚用户——用户取不到自己的钱，只因为我们的供应商挂了。
     */
    test("报价 500 → 两行置「—」+ 一句说明，但 CTA 照常可点", async ({ page }) => {
      const dialog = await openWithdrawDialog(page);
      await fillWithdrawForm(page, dialog);

      await expect(dialog.getByText(/couldn't fetch an estimate/i)).toBeVisible();
      await expect(dialog.getByTestId("prediction-withdraw-submit")).toBeEnabled();
      await expect(dialog.getByTestId("prediction-withdraw-submit")).toContainText(
        "Withdraw 2 pUSD",
      );
    });
  });
});

/**
 * ── 在途进度（ADR-0082 决策 11）──────────────────────────────────────────────
 *
 * ⚠️ **这一组从「已经有一笔在途」的状态起跑**（直接种下持久化的在途记录），**不经过签名**：
 * 签名 + relayer 在确定性层跑不了（夹具让 relayer 恒 503）。这不是绕过——「提交动作怎么写出这条
 * 记录」由 integration 层（注入 fake session）钉死，这里验的是**另一半**：记录在手时屏幕说什么、
 * 关窗重开还在不在、完成态给不给交易哈希。两层各管一段，不重叠。
 */
const IN_FLIGHT_TX = "0xabc123def4567890abc123def4567890abc123def4567890abc123def4567890";

/** 种一条在途提现记录（形状 = `WithdrawalRecord`，key = 出金账户地址小写）。 */
async function seedWithdrawalRecord(page: Page, confirmed: boolean): Promise<void> {
  await page.addInitScript(
    ([account, address, txHash, isConfirmed]) => {
      window.localStorage.setItem(
        "prediction-withdrawal-tracker",
        JSON.stringify({
          state: {
            records: {
              [(account as string).toLowerCase()]: {
                address,
                chainId: "137",
                tokenAddress: "0x2791...",
                symbol: "USDC",
                recipient: account,
                amountPusd: "2",
                txHash,
                confirmedAtMs: isConfirmed ? 1_700_000_000_000 : null,
                startedAtMs: 1_700_000_000_000,
              },
            },
          },
          version: 0,
        }),
      );
    },
    [PREDICTION_ACTIVE_WALLET, PREDICTION_WITHDRAWAL_ADDRESS, IN_FLIGHT_TX, confirmed] as const,
  );
}

test.describe("prediction 提现在途进度", () => {
  test.describe("桥还在搬", () => {
    test.use({
      predictionMock: {
        account: {
          withdrawalLegs: [
            { status: "PROCESSING", createdTimeMs: 1_700_000_000_000, txHash: "0xleg" },
          ],
        },
      },
    });

    /**
     * 🔴 **回执到了不是完成**：钱确实离开了账户，但还没到用户填的目的地。这一屏必须说「在路上」，
     * 不能报成功——报早了用户会以为钱到了，去目标链上找不到就以为丢了。
     */
    test("回执已到、桥未完 → 跨链中；关掉弹窗再打开，进度还在", async ({ page }) => {
      await seedWithdrawalRecord(page, true);
      const dialog = await openWithdrawDialogWithProgress(page);

      await expect(dialog.getByText("Bridging to your chain")).toBeVisible();
      await expect(dialog.getByText("Withdrawal sent")).toHaveCount(0);
      // 交易哈希恒在——用户随时能去区块浏览器自己核对。
      await expect(dialog.getByTestId("prediction-withdraw-tx")).toContainText(IN_FLIGHT_TX);

      // 🔴 关窗重开：一笔不可逆的资金移动**不许**因为手滑关了个窗就失联。
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await withdrawTrigger(page).click();
      await expect(
        page.getByTestId("prediction-withdraw-dialog").getByTestId("prediction-withdraw-progress"),
      ).toBeVisible();
      await expect(page.getByText("Bridging to your chain")).toBeVisible();
    });
  });

  test.describe("桥走完了", () => {
    test.use({
      predictionMock: {
        account: {
          withdrawalLegs: [
            { status: "COMPLETED", createdTimeMs: 1_700_000_000_000, txHash: "0xleg" },
          ],
        },
      },
    });

    /** 🔴 完成判据 = 桥的 `/status`（**提现侧它可信**——终点就是用户填的目的地）。 */
    test("腿全 COMPLETED → 成功态 + 交易哈希；Dismiss 之后不复活", async ({ page }) => {
      await seedWithdrawalRecord(page, true);
      const dialog = await openWithdrawDialogWithProgress(page);

      await expect(dialog.getByText("Withdrawal sent")).toBeVisible();
      await expect(dialog.getByTestId("prediction-withdraw-tx")).toContainText(IN_FLIGHT_TX);

      // 完成态**可以手动关掉**——它不该永远占着弹窗。
      await dialog.getByRole("button", { name: "Dismiss" }).click();
      await expect(dialog.getByTestId("prediction-withdraw-progress")).toHaveCount(0);
      // 回到表单，且**不复活**（关窗重开也不该把它请回来）。
      await expect(dialog.getByTestId("prediction-withdraw-amount")).toBeVisible();
      await page.keyboard.press("Escape");
      await withdrawTrigger(page).click();
      await expect(
        page.getByTestId("prediction-withdraw-dialog").getByTestId("prediction-withdraw-progress"),
      ).toHaveCount(0);
    });
  });

  test.describe("桥报了失败", () => {
    test.use({
      predictionMock: {
        account: {
          withdrawalLegs: [{ status: "FAILED", createdTimeMs: 1_700_000_000_000, txHash: "0xleg" }],
        },
      },
    });

    /**
     * 🔴 **钱已经出去了的失败 ≠ 签名前的失败**：这时说「什么都没发生」是撒谎，且会诱使用户
     * 重复提现。屏幕上必须是 txHash + 去核对的出路。
     */
    test("桥 FAILED → 说清钱已离开账户，**不说**「什么都没发生」", async ({ page }) => {
      await seedWithdrawalRecord(page, true);
      const dialog = await openWithdrawDialogWithProgress(page);

      await expect(dialog.getByText("Withdrawal failed")).toBeVisible();
      await expect(dialog.getByText(/funds left your Polymarket account/)).toBeVisible();
      await expect(dialog.getByText(/Nothing was sent/)).toHaveCount(0);
      await expect(dialog.getByTestId("prediction-withdraw-tx")).toContainText(IN_FLIGHT_TX);
    });
  });
});

/** 开窗并等**进度卡**（而不是表单）——在途态下表单是不渲的。 */
async function openWithdrawDialogWithProgress(page: Page): Promise<Locator> {
  await page.goto(MINE_URL);
  await expect(page.getByText("$1,000.00")).toBeVisible();
  await withdrawTrigger(page).click();
  const dialog = page.getByTestId("prediction-withdraw-dialog");
  await expect(dialog.getByTestId("prediction-withdraw-progress")).toBeVisible();
  return dialog;
}
