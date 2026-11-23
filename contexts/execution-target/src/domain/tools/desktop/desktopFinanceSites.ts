// H1：资金类网站只读（规格 `docs/bot/desktop-node.md` §5.1，ADR-0274 §6，SIGLA-2250）：纯函数、零依赖——
// 执行器与 Chrome 扩展各判一次，扩展打包同一份（经 `@sigla/execution-target/extension` 门，不走深路径）。
//
// - 名单 = 随包底线 ∪ KV `BOT_CONFIG.desktop.financeSites`（只能追加）；KV 读不到 / 形状不对 → 只用底线；
// - 按 host 后缀匹配（`binance.com` 覆盖 `www.binance.com`，不覆盖 `evilbinance.com`）；
// - `chrome:` / `chrome-extension:` / `devtools:` = 浏览器内部页，一律不能写；
// - 每条同时列 host 后缀与 App 标识：H1 取 host，H3（GUI，ADR-0276 §5）取 App。KV 不改形状（只追加 host 串）。

/** 资金类名单的一条：host 后缀 + 同一实体的 App 标识（GUI 规格复用，浏览器侧不用）。 */
export interface DesktopFinanceSite {
  readonly host: string;
  readonly app: string | null;
}

/**
 * 随包底线（只增不减）：中心化交易所与券商 · 银行与支付 · Web 钱包与 DeFi 前端 · Hyperliquid 与 Sigla 自家域名。
 * 子域由后缀匹配覆盖，不逐条列。
 */
export const DESKTOP_FINANCE_BASELINE: readonly DesktopFinanceSite[] = [
  // 中心化交易所与券商
  { host: "binance.com", app: null },
  { host: "binance.us", app: null },
  { host: "coinbase.com", app: null },
  { host: "kraken.com", app: null },
  { host: "bybit.com", app: null },
  { host: "okx.com", app: null },
  { host: "kucoin.com", app: null },
  { host: "bitfinex.com", app: null },
  { host: "bitstamp.net", app: null },
  { host: "gate.io", app: null },
  { host: "gate.com", app: null },
  { host: "htx.com", app: null },
  { host: "huobi.com", app: null },
  { host: "mexc.com", app: null },
  { host: "bitget.com", app: null },
  { host: "crypto.com", app: null },
  { host: "gemini.com", app: null },
  { host: "upbit.com", app: null },
  { host: "bithumb.com", app: null },
  { host: "bitmex.com", app: null },
  { host: "deribit.com", app: null },
  { host: "phemex.com", app: null },
  { host: "coinex.com", app: null },
  { host: "lbank.com", app: null },
  { host: "poloniex.com", app: null },
  { host: "bingx.com", app: null },
  { host: "robinhood.com", app: null },
  { host: "etrade.com", app: null },
  { host: "schwab.com", app: null },
  { host: "fidelity.com", app: null },
  { host: "tdameritrade.com", app: null },
  { host: "interactivebrokers.com", app: null },
  { host: "ibkr.com", app: null },
  { host: "webull.com", app: null },
  { host: "moomoo.com", app: null },
  { host: "futuhk.com", app: null },
  { host: "tigerbrokers.com", app: null },
  { host: "tastytrade.com", app: null },
  { host: "tradestation.com", app: null },
  { host: "ig.com", app: null },
  { host: "plus500.com", app: null },
  { host: "xtb.com", app: null },
  { host: "avatrade.com", app: null },
  { host: "oanda.com", app: null },
  // 银行与支付
  { host: "chase.com", app: null },
  { host: "bankofamerica.com", app: null },
  { host: "wellsfargo.com", app: null },
  { host: "citibank.com", app: null },
  { host: "citi.com", app: null },
  { host: "hsbc.com", app: null },
  { host: "barclays.co.uk", app: null },
  { host: "lloydsbank.com", app: null },
  { host: "natwest.com", app: null },
  { host: "santander.com", app: null },
  { host: "bbva.com", app: null },
  { host: "ing.com", app: null },
  { host: "deutsche-bank.de", app: null },
  { host: "bnpparibas.com", app: null },
  { host: "ubs.com", app: null },
  { host: "icbc.com.cn", app: null },
  { host: "ccb.com", app: null },
  { host: "abchina.com", app: null },
  { host: "boc.cn", app: null },
  { host: "cmbchina.com", app: null },
  { host: "alipay.com", app: null },
  { host: "paypal.com", app: null },
  { host: "stripe.com", app: null },
  { host: "wise.com", app: null },
  { host: "revolut.com", app: null },
  { host: "monzo.com", app: null },
  { host: "n26.com", app: null },
  { host: "venmo.com", app: null },
  { host: "cash.app", app: null },
  { host: "squareup.com", app: null },
  { host: "klarna.com", app: null },
  { host: "affirm.com", app: null },
  { host: "mercury.com", app: null },
  { host: "brex.com", app: null },
  { host: "ramp.com", app: null },
  { host: "rbc.com", app: null },
  { host: "scotiabank.com", app: null },
  { host: "bmo.com", app: null },
  { host: "cibc.com", app: null },
  { host: "anz.com.au", app: null },
  { host: "commbank.com.au", app: null },
  { host: "westpac.com.au", app: null },
  { host: "nab.com.au", app: null },
  { host: "mizuhobank.co.jp", app: null },
  { host: "smbc.co.jp", app: null },
  { host: "rakuten-bank.co.jp", app: null },
  { host: "dbs.com", app: null },
  { host: "ocbc.com", app: null },
  { host: "uob.com.sg", app: null },
  // Web 钱包与 DeFi 前端
  { host: "metamask.io", app: null },
  { host: "phantom.app", app: null },
  { host: "phantom.com", app: null },
  { host: "rabby.io", app: null },
  { host: "rainbow.me", app: null },
  { host: "trustwallet.com", app: null },
  { host: "walletconnect.com", app: null },
  { host: "uniswap.org", app: null },
  { host: "1inch.io", app: null },
  { host: "curve.fi", app: null },
  { host: "aave.com", app: null },
  { host: "compound.finance", app: null },
  { host: "makerdao.com", app: null },
  { host: "sky.money", app: null },
  { host: "lido.fi", app: null },
  { host: "eigenlayer.xyz", app: null },
  { host: "pendle.finance", app: null },
  { host: "gmx.io", app: null },
  { host: "dydx.exchange", app: null },
  { host: "dydx.xyz", app: null },
  { host: "pancakeswap.finance", app: null },
  { host: "sushiswap.com", app: null },
  { host: "balancer.fi", app: null },
  { host: "yearn.finance", app: null },
  { host: "opensea.io", app: null },
  { host: "blur.io", app: null },
  { host: "rarible.com", app: null },
  { host: "magiceden.io", app: null },
  { host: "jupiter.ag", app: null },
  { host: "raydium.io", app: null },
  { host: "orca.so", app: null },
  { host: "kamino.finance", app: null },
  { host: "marginfi.com", app: null },
  { host: "drift.trade", app: null },
  { host: "portalbridge.com", app: null },
  // Hyperliquid 与 Sigla 自家域名
  { host: "hyperliquid.xyz", app: null },
  { host: "hyperfoundation.org", app: null },
  { host: "sigla.pro", app: null },
];

/** 浏览器内部页的 scheme（ADR-0274 §6）：钱包扩展弹窗与浏览器自身页面一律不能写。 */
export const DESKTOP_BROWSER_INTERNAL_SCHEMES = [
  "chrome:",
  "chrome-extension:",
  "devtools:",
] as const;

export interface DesktopFinanceBlock {
  readonly reason: "finance" | "browser_internal";
  /** 命中的 host 后缀；内部页给 scheme（如 `chrome://`）。 */
  readonly host: string;
}

/** KV `financeSites` 的上限：条目数与单条长度（运维手写，不需要更多）。 */
const MAX_EXTRA_SITES = 500;
const MAX_HOST_CHARS = 253;

/**
 * KV `financeSites` 解码：只认字符串数组，逐条规整成 host 后缀（小写、去掉前导点与 scheme / 路径）。
 * 读不到 / 形状不对 → `[]`（只用随包底线，§11「失败时」）。
 */
export function financeSitesOf(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return [];
  const sites: string[] = [];
  for (const item of raw.slice(0, MAX_EXTRA_SITES)) {
    if (typeof item !== "string") continue;
    const host = normalizeSiteHost(item);
    if (host !== null) sites.push(host);
  }
  return sites;
}

/** 单条名单规整：`HTTPS://WWW.Binance.com/path` → `binance.com`；不像 host 的返回 null。 */
export function normalizeSiteHost(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "") return null;
  let host = trimmed;
  if (host.includes("://")) {
    try {
      host = new URL(host).hostname;
    } catch {
      return null;
    }
  }
  const cut = host.search(/[/?#]/);
  if (cut !== -1) host = host.slice(0, cut);
  host = host.replace(/^\*?\.*/, "").replace(/\.+$/, "");
  // 运维手写常带 `www.`：按后缀用时它是无意义的子域，剥掉才覆盖整个站点。
  host = host.replace(/^www\./, "");
  if (host === "" || host.length > MAX_HOST_CHARS) return null;
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes(".")) return null;
  return host;
}

/**
 * H1 判定（§5.1）：`url` 是目标标签的当前顶层 URL（`navigate` 判的是导航**前**的 URL）。
 * 命中资金类名单 → `{ reason: "finance", host }`；浏览器内部页 → `{ reason: "browser_internal", host: "<scheme>//" }`；
 * 其余（含解析不了的形状）→ null。
 */
export function financeSiteMatch(
  url: string,
  extraSites: readonly string[] = [],
): DesktopFinanceBlock | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const scheme = parsed.protocol.toLowerCase();
  if ((DESKTOP_BROWSER_INTERNAL_SCHEMES as readonly string[]).includes(scheme))
    return { reason: "browser_internal", host: `${scheme}//` };
  const host = parsed.hostname.toLowerCase();
  if (host === "") return null;
  const sites = [...DESKTOP_FINANCE_BASELINE.map((site) => site.host), ...extraSites];
  for (const site of sites) {
    const suffix = normalizeSiteHost(site);
    if (suffix === null) continue;
    if (host === suffix || host.endsWith(`.${suffix}`)) return { reason: "finance", host: suffix };
  }
  return null;
}

/** 目标 URL 是否是浏览器内部页（`navigate` 的目标另判一次，§5.1）。 */
export function isBrowserInternalUrl(url: string): boolean {
  try {
    return (DESKTOP_BROWSER_INTERNAL_SCHEMES as readonly string[]).includes(
      new URL(url).protocol.toLowerCase(),
    );
  } catch {
    return false;
  }
}
