/**
 * fetchCryptoWindow — 上游 `crypto-price` 的防腐取数（**只在服务端调**：第一方 `/api/*` 代理内）。
 * ADR-0065 Addendum 9 / PRD D13–15。
 *
 * 🔴 **浏览器不能直连**：该端点**零 CORS 头**（实测 `TypeError: Failed to fetch`）⇒ 必须经我方代理。
 * 别把这个模块引进壳里。
 *
 * ⚠️ **这是一条未文档化依赖**：官方文档未收录，是官网前端的私有 BFF，随时可能改形状或消失。
 * 真正的危险不是它挂掉（挂掉我们会知道），而是**悄悄换语义**——返回一个形状合法、数值不同的价格
 * （比如换成 BTCUSDT 源），schema 没变、契约测试抓不到，而用户会照着一条错的参考线做交易判断。
 * ⇒ 风险三层记账（PRD D-E）：① 契约测试抓形状漂移 ② WS 金丝雀抓语义漂移 ③ 降级是一等公民。
 */
import ky from "ky";

/**
 * 上游 base URL——**硬编码具名常量**（PRD D16/D17）。
 *
 * 这是 **Polymarket 官网的 origin**，不是我们自己的 API 面，故不走 ADR-0083 D8 的 `ApiConfig`
 * seam（那条 seam 管的是「我们的 `/api/*` 打哪个 origin」）。判例 = 既有链上 reader 也是硬编码。
 * ⇒ 具名常量即「这里是上游耦合点」的路标。
 */
export const POLYMARKET_WEB_BFF_BASE_URL = "https://polymarket.com/";

const bffClient = ky.create({ baseUrl: POLYMARKET_WEB_BFF_BASE_URL, timeout: 10_000 });

/** 上游响应 DTO——**照实测字段**（`timestamp` / `cached` 是上游自带的，我们不消费）。 */
export interface CryptoWindowDto {
  readonly openPrice: number | null;
  readonly closePrice: number | null;
  readonly completed: boolean;
  readonly incomplete: boolean;
}

export interface FetchCryptoWindowParams {
  /** 标的 ticker（`BTC`）——调用方须已按白名单校验。 */
  readonly symbol: string;
  /** 窗口 variant（`fiveminute` / `fifteen` / `hourly` / `daily`）——调用方须已按白名单校验。 */
  readonly variant: string;
  /** 窗口起点 ISO。 */
  readonly eventStartTime: string;
  /** 窗口终点 ISO。 */
  readonly endDate: string;
}

/**
 * 取一个窗口的起始/终局价 + 完成态。
 *
 * ⚠️ **参数校验不在这里**（这层只搬运）——白名单在代理入口做，见 `apps/server/src/routes/prediction/predictionRoutes.ts`。
 * 上游对未知 `variant` **返回 200 而非 400**，且给的是另一组数 ⇒ 校验必须在放行**之前**发生。
 */
export async function fetchCryptoWindow(params: FetchCryptoWindowParams): Promise<CryptoWindowDto> {
  const dto = await bffClient
    .get("api/crypto/crypto-price", {
      searchParams: {
        symbol: params.symbol,
        variant: params.variant,
        eventStartTime: params.eventStartTime,
        endDate: params.endDate,
      },
    })
    .json<Partial<CryptoWindowDto>>();

  return {
    openPrice: numberOrNull(dto.openPrice),
    closePrice: numberOrNull(dto.closePrice),
    completed: dto.completed === true,
    incomplete: dto.incomplete === true,
  };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
