import type { Page } from "@playwright/test";

/**
 * polymarketAccount —— 账户面的外部依赖 mock：Data API（持仓 / 活动）+ bridge（充值 / 提现）。
 *
 * 服务 `/prediction/mine` 路由面 + 从它拉起的充值弹窗（ADR-0081）与提现弹窗（ADR-0082）。与
 * `predictionMock`（发现 / 盘口 / 概率图）、`polymarketChain`（链上事实）按**外部边界**分文件，互不重叠。
 *
 * 🔴 **两个写请求，触发时机刻意不同**：
 * - `POST /deposit`（申请充值地址）**开窗即发**——地址幂等、要长期展示；
 * - `POST /withdraw`（申请提现地址）**点 CTA 才发**——官方明令不许预生成，且地址与目的地一一绑定。
 *   两者的时机差是 spec 里两条反回归线的由来，别把它们理解成同一件事。
 *
 * 密闭网上线前它们裸奔打真实 bridge。真实端的 deposit 幂等（同账户恒返同地址），但 e2e 没有任何
 * 理由去碰它——尤其 withdraw 会在真实端**为一个真实目的地**分配地址。
 *
 * 默认基线 = **干净账户**（无持仓、无活动、无在途充值腿），与 HL 侧「空持仓/空挂单基线」一致；
 * 有数据的场景经 override 注入。
 */

const DATA_API_POSITIONS = /data-api\.polymarket\.com\/positions/;
const DATA_API_ACTIVITY = /data-api\.polymarket\.com\/activity/;
const BRIDGE_SUPPORTED_ASSETS = /bridge\.polymarket\.com\/supported-assets/;
const BRIDGE_DEPOSIT = /bridge\.polymarket\.com\/deposit/;
const BRIDGE_WITHDRAW = /bridge\.polymarket\.com\/withdraw/;
const BRIDGE_QUOTE = /bridge\.polymarket\.com\/quote/;
const BRIDGE_STATUS = /bridge\.polymarket\.com\/status\//;

/**
 * 提现中转地址（`POST /withdraw` 的产物）。**刻意与充值地址取不同的值**——两者混用是本 context
 * 的头号资金风险，夹具若给同一个常量，「用错了那一个」在断言上完全看不出来。
 */
const WITHDRAWAL_ADDRESS = "0x9F5b3c1d7aE04432D9a1cCbA8F27a1e0Fd6C4b71";

/** 充值地址（四链一套）——`mapDepositAddresses` 要求至少 evm 非空。 */
const DEPOSIT_ADDRESSES = {
  evm: "0xEd0F7d4368b2B0661118FEd6bB98881848CC2F2e",
  svm: "5xot9PVkphiX2adznghwrAuxGs2zeWisNSxMW6hU6Hkj",
  tron: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
  btc: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
} as const;

/**
 * `supported-assets` 夹具——**逐字照真实端的形状**（实测 `chainId` 是**字符串**、`minCheckoutUsd`
 * 是数字）。只取五条：够驱动选择器联动 + 地址族切换，不必搬 220 条进仓。
 *
 * 🔴 **Solana 那条是必需的、不是凑数**：`POST /deposit` 一次返回四个地址族，而**所有 EVM 链共用同一个
 * EVM 地址** ⇒ 一张全 EVM 的资产表**验不出「切链换地址」这条本功能风险最高的行为**（切错族 = 钱进虚空）。
 * 三行全 EVM 的旧夹具下，那条断言无论实现对错都恒绿。
 *
 * SOL 同时是**单链币**（只存在于 Solana），用来驱动「选币把链筛窄 / 自动跳链」那条联动。
 */
const SUPPORTED_ASSETS = [
  {
    chainId: "1",
    chainName: "Ethereum",
    token: { name: "USD Coin", symbol: "USDC", address: "0xA0b8...", decimals: 6 },
    minCheckoutUsd: 5,
  },
  {
    chainId: "1",
    chainName: "Ethereum",
    token: { name: "Tether USD", symbol: "USDT", address: "0xdAC1...", decimals: 6 },
    minCheckoutUsd: 5,
  },
  {
    chainId: "137",
    chainName: "Polygon",
    token: { name: "USD Coin", symbol: "USDC", address: "0x2791...", decimals: 6 },
    minCheckoutUsd: 5,
  },
  // —— 非-EVM：地址族切换的唯一验证材料（chainId 照实测取那个巨大的伪 id，**字符串**）——
  {
    chainId: "1151111081099710",
    chainName: "Solana",
    token: { name: "Solana", symbol: "SOL", address: "0xEeee...", decimals: 9 },
    minCheckoutUsd: 2,
  },
  {
    chainId: "1151111081099710",
    chainName: "Solana",
    token: { name: "USD Coin", symbol: "USDC", address: "EPjFW...", decimals: 6 },
    minCheckoutUsd: 2,
  },
] as const;

export interface PolymarketAccountOverrides {
  /** Data API `/positions` 行（默认空）。形状 = `DataApiPositionDto`。 */
  readonly positions?: readonly Record<string, unknown>[];
  /** Data API `/activity` 行（默认空）。形状 = `DataApiActivityDto`。 */
  readonly activity?: readonly Record<string, unknown>[];
  /** bridge `/status/<充值地址>` 的腿（默认空 = 无在途充值）。形状 = `DepositLegDto`。 */
  readonly depositLegs?: readonly Record<string, unknown>[];
  /**
   * bridge `/status/<提现地址>` 的腿（默认空 = 桥还没看到这笔）。形状同上。
   * 🔴 **提现侧它是完成判据**——与充值侧「刻意不信 `/status`」的结论正好相反。
   */
  readonly withdrawalLegs?: readonly Record<string, unknown>[];
  /**
   * 整表替换 `supported-assets`（默认 = 上面那五条）。形状 = `SupportedAssetDto`。
   *
   * 存在的唯一理由：验**下拉列表本身能滚**。默认五条撑不满列表的 `max-h`，没有滚动条 ⇒
   * 那条断言无论实现对错都恒绿。真实端 137 个 symbol，这条 override 用来把长度还原回去。
   */
  readonly supportedAssets?: readonly Record<string, unknown>[];
  /** 让 `/positions` 全线 500——验持仓取数失败态。 */
  readonly failPositions?: boolean;
  /** 让 bridge `POST /deposit` 回 400（真实端对非法地址的响应）——验充值地址取不到的兜底。 */
  readonly failDepositAddress?: boolean;
  /**
   * 让 bridge `POST /withdraw` 回 400——验「申请提现地址失败」这一支：**失败态下页面上不许残留
   * 任何看起来能用的地址**（钱一分没动，用户不该以为已经发出去了）。
   */
  readonly failWithdrawAddress?: boolean;
  /**
   * 让 bridge `POST /quote` 回 500——验**报价失败不阻断提现**（决策 8）：两行置「—」+ 一句说明，
   * **CTA 照常可点**。拿供应商故障当闸 = 拿它惩罚用户。
   */
  readonly failQuote?: boolean;
}

export async function installPolymarketAccountMock(
  page: Page,
  overrides: PolymarketAccountOverrides = {},
): Promise<void> {
  // ── Data API /positions ──
  await page.route(DATA_API_POSITIONS, async (route) => {
    if (overrides.failPositions) {
      await route.fulfill({ status: 500, json: { error: "boom" } });
      return;
    }
    await route.fulfill({ json: overrides.positions ?? [] });
  });

  // ── Data API /activity ──
  await page.route(DATA_API_ACTIVITY, async (route) => {
    await route.fulfill({ json: overrides.activity ?? [] });
  });

  // ── bridge /supported-assets ──
  await page.route(BRIDGE_SUPPORTED_ASSETS, async (route) => {
    await route.fulfill({
      json: { supportedAssets: overrides.supportedAssets ?? SUPPORTED_ASSETS },
    });
  });

  // ── bridge POST /deposit：申请充值地址（真实端幂等，故夹具回常量即可）──
  await page.route(BRIDGE_DEPOSIT, async (route) => {
    if (overrides.failDepositAddress) {
      await route.fulfill({ status: 400, json: { error: "invalid address" } });
      return;
    }
    await route.fulfill({ status: 201, json: { address: DEPOSIT_ADDRESSES } });
  });

  /**
   * ── bridge POST /withdraw：为**一个特定目的地**申请提现中转地址 ──
   *
   * 🔴 与 `/deposit` **不同形**（尽管响应长得一样）：官方明令不许预生成 ⇒ 它只该在用户点了 CTA
   * 那一刻被打到。spec 里有一条反回归线专门断言「点 CTA 之前一个都没发」。
   *
   * ⚠️ 路由注册顺序：`/withdraw` 必须在 `/deposit` **之后**注册也无妨（两条正则互不匹配），
   * 但**别把 `/deposit` 的正则放宽**——放宽后它会把提现请求一并吞掉，而症状是提现拿到一个
   * 充值地址（钱转过去有去无回）。
   */
  await page.route(BRIDGE_WITHDRAW, async (route) => {
    if (overrides.failWithdrawAddress) {
      await route.fulfill({ status: 400, json: { error: "invalid address" } });
      return;
    }
    await route.fulfill({ status: 201, json: { address: { evm: WITHDRAWAL_ADDRESS } } });
  });

  /**
   * ── bridge POST /quote：提现报价（**纯展示、不参与执行**）──
   *
   * 数字照官方 api-reference 示例的形状：`estToTokenBaseUnit` 是**目标币**的最小单位
   * （USDC = 6 位 ⇒ `1980000` = 1.98 USDC）。
   */
  await page.route(BRIDGE_QUOTE, async (route) => {
    if (overrides.failQuote) {
      await route.fulfill({ status: 500, json: { error: "quote engine down" } });
      return;
    }
    await route.fulfill({
      json: {
        estToTokenBaseUnit: "1980000",
        estInputUsd: 2,
        estOutputUsd: 1.98,
        estCheckoutTimeMs: 25_000,
        estFeeBreakdown: {
          gasUsd: 0.01,
          appFeeUsd: 0.005,
          swapImpactUsd: 0.005,
          totalImpactUsd: 0.02,
        },
      },
    });
  });

  /**
   * ── gasless relayer 兜底：**确定性层跑不了真签名 + relayer 执行** ──
   *
   * 提现的第二步（把 pUSD 转出账户合约）走 beta SDK → 用户签名 → relayer。这条在确定性层无法跑真的
   * ⇒ 让它**明确失败**，而不是让 SDK 的请求撞上密闭网、变成一条与提现无关的 teardown 报错。
   *
   * ⚠️ 这么做**不削弱任何断言**：本层要验的是「点 CTA 之前一个地址申请都没发」「发出去的 body 与屏幕
   * 一致」「失败态不残留地址」——三条全在签名**之前/之后**，与 relayer 能否跑无关。签名那一步的正确性
   * 由 integration 层（注入 fake session）与真钱冒烟负责。
   *
   * ⚠️ 注册顺序：Playwright 的 handler **按注册倒序匹配**，而 `predictionMock` 在本函数**之后**注册
   * `/deployed` 的专用路由 ⇒ 那条仍然生效，这里只兜住它没认领的 relayer 路径。
   */
  await page.route(/relayer-v2\.polymarket\.com\//, async (route) => {
    await route.fulfill({ status: 503, json: { error: "relayer unavailable in e2e" } });
  });

  /**
   * ── bridge /status/<addr>：桥的腿 ──
   *
   * ⚠️ **同一个 endpoint 服务充值与提现两条路径，但结论正好相反**：充值侧刻意**不信**它
   * （腿的终点是 USDC.e，还差包装成 pUSD 那步）；提现侧它是**完成判据**（终点就是用户填的目的地）。
   * 夹具按地址分流：提现地址上的腿由 `withdrawalLegs` 给，其余（充值地址）走 `depositLegs`。
   */
  await page.route(BRIDGE_STATUS, async (route) => {
    const isWithdrawal = route
      .request()
      .url()
      .toLowerCase()
      .includes(WITHDRAWAL_ADDRESS.toLowerCase());
    const legs = isWithdrawal ? (overrides.withdrawalLegs ?? []) : (overrides.depositLegs ?? []);
    await route.fulfill({ json: { transactions: legs } });
  });
}

/** 供 spec 复用的常量（断言充值地址、构造持仓夹具时用）。 */
export const PREDICTION_DEPOSIT_ADDRESS = DEPOSIT_ADDRESSES.evm;
/** 提现中转地址——「转账目标是刚申请来的那个」这条断言的对照物。 */
export const PREDICTION_WITHDRAWAL_ADDRESS = WITHDRAWAL_ADDRESS;
/** 非-EVM 族地址——「切到 Solana 后地址真的换族」那条断言的对照物。 */
export const PREDICTION_DEPOSIT_ADDRESS_SVM = DEPOSIT_ADDRESSES.svm;
