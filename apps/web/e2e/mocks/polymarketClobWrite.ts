import type { Page } from "@playwright/test";

/**
 * polymarketClobWrite —— CLOB **签名写路径**的 mock：L2 creds 派生 + 下单 + 挂单读 + 撤单。
 *
 * 这些 endpoint 由 `@polymarket/clob-client-v2` SDK 内部发出，**不是**我们自己的 ky client ⇒
 * 路径不能靠读我们的代码推断。本清单是**实测得来**：装上 `networkGuard` 后触发一次提交，出逃
 * 报告当场点名（2026-07-21）。响应形状则读 SDK `dist/client.js` 源码，**不读 d.ts**——本仓被
 * `AssetType` 幽灵导出坑过（d.ts 承诺、js 摇掉），d.ts 不是真相源。
 *
 * 🔴 **前提**：写路径要走到这里，DEV 本地 provider 必须支持链协商（`eth_chainId` /
 * `wallet_switchEthereumChain`）。否则 `ensureViemChain` 第一句 `getChainId()` 就抛，
 * 连 HTTP 都发不出——见 `contexts/account/src/infrastructure/localWalletSource.ts` 文件头。
 *
 * app 侧跑真实代码：真 EIP-712 L1 签名、真 HMAC L2 header 构造、真 order struct 组装（含
 * builderCode），只有应答是伪造的——与 hlMock 对 `/exchange` 的做法同构。
 */

const CLOB_VERSION = /clob\.polymarket\.com\/version/;
const CLOB_CREATE_API_KEY = /clob\.polymarket\.com\/auth\/api-key/;
const CLOB_DERIVE_API_KEY = /clob\.polymarket\.com\/auth\/derive-api-key/;
const CLOB_NEG_RISK = /clob\.polymarket\.com\/neg-risk/;
const CLOB_OPEN_ORDERS = /clob\.polymarket\.com\/data\/orders/;
/**
 * SDK 下单后会顺手刷一次余额/授权缓存（`asset_type=COLLATERAL&signature_type=3`）。
 * 我们的代码从不调它 ⇒ 只有实测才知道它存在（同样由出逃报告点名）。
 */
const CLOB_BALANCE_ALLOWANCE = /clob\.polymarket\.com\/balance-allowance/;
/** `POST /order` 下单 与 `DELETE /order` 撤单**同址异动词**——处理器内按 method 分派。 */
const CLOB_ORDER = /clob\.polymarket\.com\/order$/;

/**
 * L2 creds 夹具。`secret` **必须是合法 base64**——SDK 要拿它做 HMAC 构造 L2 header，
 * 乱填会在签名阶段就抛，测出来的将是「假的失败」。
 */
const CREDS = {
  apiKey: "e2e-api-key-0000-0000-0000-000000000000",
  secret: "ZTJlLXNlY3JldC1rZXktZm9yLXRlc3Rpbmctb25seS0wMDAwMDA=",
  passphrase: "e2e-passphrase",
} as const;

/** 下单成功回执——形状照 SDK `client.js` 的成功面（`{success, orderID, status, errorMsg}`）。 */
const ORDER_ACCEPTED = {
  success: true,
  orderID: "0xe2e0000000000000000000000000000000000000000000000000000000000001",
  status: "matched",
  errorMsg: "",
  takingAmount: "10",
  makingAmount: "6.2",
} as const;

export interface PolymarketClobWriteOverrides {
  /**
   * 让下单被拒。
   *
   * 🔴 **拒单走的是 SDK 的「第二副面孔」**：非 2xx 时 SDK **不抛异常**，而是回
   * `{ error, status }`——且详情在 **`error`** 字段、不是 `errorMsg`（d.ts 只承认成功那副面孔）。
   * 本仓的拒单文案分支曾因此**从上线起就是死代码**。故此处照真实端回 400 + `{error}`。
   */
  readonly rejectOrder?: string;
  /** 让 creds 派生失败（401）——验「签名了但拿不到 creds」的兜底。 */
  readonly failCreds?: boolean;
  /** `/data/orders` 返回的挂单行（默认空）。 */
  readonly openOrders?: readonly Record<string, unknown>[];
}

export async function installPolymarketClobWriteMock(
  page: Page,
  overrides: PolymarketClobWriteOverrides = {},
): Promise<void> {
  await page.route(CLOB_VERSION, async (route) => {
    await route.fulfill({ json: { version: 2 } }); // 实测真值
  });

  // ⚠️ derive 必须先注册？——不必：两条正则互不匹配（`/auth/api-key` 不匹配 `/auth/derive-api-key`
  // 的完整路径），但 `/auth/api-key` 的正则会命中 `/auth/api-keys`；本路径集里没有它，故安全。
  const credsHandler = async (route: import("@playwright/test").Route): Promise<void> => {
    if (overrides.failCreds) {
      await route.fulfill({ status: 401, json: { error: "unauthorized" } });
      return;
    }
    await route.fulfill({ json: CREDS });
  };
  await page.route(CLOB_DERIVE_API_KEY, credsHandler);
  await page.route(CLOB_CREATE_API_KEY, credsHandler);

  await page.route(CLOB_NEG_RISK, async (route) => {
    await route.fulfill({ json: { neg_risk: false } });
  });

  await page.route(CLOB_BALANCE_ALLOWANCE, async (route) => {
    await route.fulfill({ json: { balance: "1000000000", allowance: "1000000000" } });
  });

  /**
   * `/data/orders` 是**游标分页**的：SDK 会 `while (next_cursor !== END_CURSOR)` 一直翻页，
   * 且直接 `...response.data` 展开 ⇒ 回裸数组会让它展开 `undefined` 而抛，页面落「取数失败」。
   * 必须回信封 + 终止哨兵 `"LTE="`（SDK `constants.js` 的 `END_CURSOR`），否则死循环或炸。
   */
  await page.route(CLOB_OPEN_ORDERS, async (route) => {
    await route.fulfill({ json: { data: overrides.openOrders ?? [], next_cursor: "LTE=" } });
  });

  await page.route(CLOB_ORDER, async (route) => {
    const method = route.request().method();

    if (method === "DELETE") {
      await route.fulfill({ json: { canceled: ["e2e-order"], not_canceled: {} } });
      return;
    }

    if (overrides.rejectOrder !== undefined) {
      // 真实端的拒单面：**400 + `error` 字段**（SDK 不抛，把它当正常返回值交回来）。
      await route.fulfill({ status: 400, json: { error: overrides.rejectOrder, status: 400 } });
      return;
    }
    await route.fulfill({ json: ORDER_ACCEPTED });
  });
}

/** 供 spec 断言用的成功回执 id。 */
export const CLOB_ACCEPTED_ORDER_ID = ORDER_ACCEPTED.orderID;
