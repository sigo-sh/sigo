import { type Page, type Response } from "@playwright/test";
import BigNumber from "bignumber.js";
import { privateKeyToAccount } from "viem/accounts";

import { expect, test } from "../../fixtures/testnetWrite";

const INFO_URL = "https://api.hyperliquid-testnet.xyz/info";

/**
 * 质押写路径的**权威读**与证据采集(ADR-0107「安全门」)。
 *
 * 三段证据一一对应本模块的三组工具：
 *  1. 提交参数 —— `captureExchange` 从 `/exchange` request body 取 `action`(**不取 signature**);
 *  2. `/exchange` 回包 —— 同一个 `captureExchange` 的 response JSON;
 *  3. 数值变化 —— `readDelegatorSummary` / `readDelegations` / `readDelegatorHistory` 直读 HL `/info`。
 *
 * Node 侧直读 `/info` 而不复用页面请求：页面读走 React Query 缓存与轮询,拿它当"权威前后值"
 * 会把**缓存时序**混进金融断言;`/info` 是 HL 官方权威源(docs: for-developers/api/info-endpoint)。
 */

/** 本套件的专用测试钱包地址(与 playwright.testnet-write.config.ts 的守卫同一把 key)。 */
export function testWalletAddress(): string {
  const privateKey = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"];
  if (!privateKey) {
    throw new Error("TESTNET_WRITE_GUARD: 缺少 E2E_TESTNET_WALLET_PRIVATE_KEY");
  }
  return privateKeyToAccount(privateKey as `0x${string}`).address.toLowerCase();
}

export interface DelegatorSummary {
  readonly delegated: string;
  readonly undelegated: string;
  readonly totalPendingWithdrawal: string;
  readonly nPendingWithdrawals: number;
}

export interface DelegationEntry {
  readonly validator: string;
  readonly amount: string;
  readonly lockedUntilTimestamp: number;
}

export interface DelegatorHistoryEntry {
  readonly time: number;
  readonly hash: string;
  readonly delta: Readonly<Record<string, unknown>>;
}

async function infoRequest<T>(body: Readonly<Record<string, unknown>>): Promise<T> {
  const response = await fetch(INFO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(
      `TESTNET_WRITE_PRECONDITION: /info ${String(body["type"])} 返回 ${response.status}`,
    );
  }
  return (await response.json()) as T;
}

export function readDelegatorSummary(user: string): Promise<DelegatorSummary> {
  return infoRequest<DelegatorSummary>({ type: "delegatorSummary", user });
}

export function readDelegations(user: string): Promise<readonly DelegationEntry[]> {
  return infoRequest<readonly DelegationEntry[]>({ type: "delegations", user });
}

export function readDelegatorHistory(user: string): Promise<readonly DelegatorHistoryEntry[]> {
  return infoRequest<readonly DelegatorHistoryEntry[]>({ type: "delegatorHistory", user });
}

/** 该 validator 上的委托量;无委托记 0。金额比较全程 BigNumber。 */
export function delegatedTo(delegations: readonly DelegationEntry[], validator: string): BigNumber {
  const entry = delegations.find(
    (item) => item.validator.toLowerCase() === validator.toLowerCase(),
  );
  return new BigNumber(entry?.amount ?? "0");
}

export interface ExchangeEvidence {
  /** `/exchange` request body 的 `action` 字段(不含 signature / nonce 之外的任何凭证)。 */
  readonly action: Readonly<Record<string, unknown>>;
  /** `/exchange` 回包 JSON。 */
  readonly payload: unknown;
}

function requestAction(response: Response): Readonly<Record<string, unknown>> | undefined {
  if (!new URL(response.url()).pathname.endsWith("/exchange")) return undefined;
  const body: unknown = response.request().postDataJSON();
  if (body === null || typeof body !== "object") return undefined;
  const action = (body as Record<string, unknown>)["action"];
  return action !== null && typeof action === "object"
    ? (action as Readonly<Record<string, unknown>>)
    : undefined;
}

/**
 * 等一条指定 `action.type` 的 `/exchange` 往返,把提交参数与回包一起取回。
 *
 * **必须在触发点击之前调用**(返回 Promise 后再点),否则回包可能早于监听建立。
 */
export function waitForExchange(page: Page, type: string): Promise<ExchangeEvidence> {
  return page
    .waitForResponse((response) => requestAction(response)?.["type"] === type, { timeout: 60_000 })
    .then(async (response) => {
      const action = requestAction(response);
      if (action === undefined) {
        throw new Error(`TESTNET_WRITE_RESULT: ${type} 回包缺少 action`);
      }
      return { action, payload: (await response.json()) as unknown };
    });
}

/**
 * 等弹窗里那行可用额真正加载出来（≥ 本次要提交的量）再动手。
 *
 * 🔴 必须等：spot 余额与 staking overview 是两条独立查询，未落地时可用额是 `0`，
 * 而 `validateStakingAmount` 会把「还没加载」判成 `exceeds-maximum` —— 提交按钮点下去
 * **一次网络请求都不发**。不等这一步，整条写路径会以「60s 等不到 /exchange」的形态假失败。
 */
export async function waitForAvailable(
  page: Page,
  dialogTestId: string,
  label: string,
  minimum: string,
): Promise<void> {
  const dialog = page.getByTestId(dialogTestId);
  const floor = new BigNumber(minimum);
  await expect
    .poll(
      async () => {
        const text = await dialog.innerText();
        const match = new RegExp(`${label}\\s*\\n\\s*([\\d,.]+)\\s*HYPE`).exec(text);
        if (!match?.[1]) return false;
        return new BigNumber(match[1].replaceAll(",", "")).gte(floor);
      },
      {
        timeout: 60_000,
        message: `TESTNET_WRITE_PRECONDITION: 「${label}」未在超时内加载到 ≥ ${minimum} HYPE`,
      },
    )
    .toBe(true);
}

/**
 * 点提交并取回该次 `/exchange` 往返。
 *
 * 与错误 toast 赛跑：签名 / 余额 / 参数被产品挡在发请求之前时,单等 `/exchange` 只会以
 * 「60s 超时」结束,报告里看不出**为什么**;这里让先到的一方决定结果 —— 错误 toast 一出现
 * 就把产品文案原样抛出,不必等满超时。
 */
export async function submitAndCapture(
  page: Page,
  submitTestId: string,
  type: string,
): Promise<ExchangeEvidence> {
  const exchange = waitForExchange(page, type);
  // 超时分支若无人消费会成为 unhandled rejection;错误 toast 先到时由这里吞掉。
  exchange.catch(() => undefined);
  const errorToast = page.locator('[data-sonner-toast][data-type="error"]').first();
  const failed = errorToast.waitFor({ state: "visible", timeout: 60_000 }).then(async () => {
    throw new Error(
      `TESTNET_WRITE_RESULT: ${type} 未发出提交,产品错误 toast：${await errorToast.innerText()}`,
    );
  });
  failed.catch(() => undefined);

  await page.getByTestId(submitTestId).click();
  return Promise.race([exchange, failed]);
}

/** 回包必须是 `status: "ok"`;HL 把业务拒绝也放在 200 里,只看 HTTP 码会假绿。 */
export function expectExchangeOk(evidence: ExchangeEvidence, label: string): void {
  const payload = evidence.payload as { status?: string; response?: unknown } | null;
  expect(payload?.status, `${label} /exchange 回包应为 ok：${JSON.stringify(payload)}`).toBe("ok");
}

/** 把三段证据落进 Playwright 报告附件(只含 action + 回包,不含签名)。 */
export async function attachEvidence(name: string, value: unknown): Promise<void> {
  await test.info().attach(name, {
    body: JSON.stringify(value, null, 2),
    contentType: "application/json",
  });
}

/**
 * 打开 `/staking` 并等到 master 钱包在场（必要时先连钱包）。
 *
 * 判据取 `staking-open-stake` 由 disabled 变 enabled —— 该按钮的 `disabled` 就是页面的
 * `canWrite`(master 钱包在场)。质押面**只**要 master 钱包，不走「Enable Trading」授权门
 * (ADR-0107 D2)，故这里不复用 order-lifecycle 的 `connectAndEnableTrading`。
 *
 * 浏览器内只剩 DEV_AUTO_AUTH 本地签名器能自助登录；部署环境（production build，`DEV_AUTO_AUTH`
 * 被 `import.meta.env.DEV` 编译期关掉）只有扫码配对，此处看到登录入口即判前提不满足，
 * 而不是让四条路径一起卡在「按钮永远不 enable」。
 */
export async function openStakingPage(page: Page): Promise<void> {
  await page.goto("/en-US/staking");
  const stake = page.getByTestId("staking-open-stake");
  const connect = page.getByTestId("account-popover-connect");

  // 用 `count()` 先探在不在：元素未挂载时 `isEnabled()` 会一路等到 actionTimeout 再抛，
  // 那样 poll 的预算根本用不上（部署环境首屏还停在 Boot Fallback 就已经出局）。
  const isReady = async () => (await stake.count()) > 0 && (await stake.isEnabled());
  await expect
    .poll(
      async () => {
        if (await isReady()) return "ready";
        if ((await connect.count()) > 0 && (await connect.isVisible())) return "connect";
        return "resolving";
      },
      {
        timeout: 120_000,
        message: "TESTNET_WRITE_PRECONDITION: /staking 既没进可写态、也没给出连接入口",
      },
    )
    .not.toBe("resolving");
  if (await isReady()) return;
  throw new Error(
    "TESTNET_WRITE_PRECONDITION: 页面未登录；本套件需指向 DEV_AUTO_AUTH=1 的本地 dev server（DEV_WALLET_PK = 专用钱包）",
  );
}

/**
 * 弹窗内的 validator 下拉:按序号选中。
 *
 * 🔴 必须限定在 cmdk 列表内：验证人表那侧的统计窗口是原生 `<select>`，它的
 * `<option>` 同样是 ARIA `option` 角色、且在 DOM 里排在（portal 到 body 末尾的）
 * popover **之前**。裸 `getByRole("option")` 会先命中「24h」。
 */
export async function selectValidatorByIndex(page: Page, index: number): Promise<void> {
  await page.getByTestId("staking-validator-select").click();
  const items = page.locator('[data-slot="command-list"] [data-slot="command-item"]');
  const option = items.nth(index);
  await expect(option).toBeVisible({ timeout: 30_000 });
  await option.click();
  await expect(items.first()).toBeHidden({ timeout: 15_000 });
}

/** 写落地的成功反馈：必须是 success tone —— 匹配任意 toast 会把 loading / error 也算过。 */
export function expectSuccessToast(page: Page, timeout = 30_000): Promise<void> {
  return expect(page.locator('[data-sonner-toast][data-type="success"]').first()).toBeVisible({
    timeout,
  });
}
