import { LOCALE_RULES } from "./i18n-target-quality-locale-rules.mjs";

/**
 * 渲染即原样、**任何 locale 都不译**的 msgid（SIGLA-531）。
 *
 * 判据是「这条文案本身不含可译的自然语言」——纯 ICU 占位符、纯排版符号、协议标准名。
 * 这类条目的 `msgstr` 允许留空（lingui 回退英文源 = 正确渲染），闸因此不把它们计为
 * `missing translation`；反过来，**一旦某个 locale 给它填了不等于源串的值就报红**，
 * 免得后来者把「留英文」误读成漏译顺手「补上」（SIGLA-526 的成因）。
 *
 * 收录门槛很高：能按 locale 语域译出名字的（`Layer 1` / `TradFi` / `FX` / `Pre-IPO`）不进本表。
 */
export const DO_NOT_TRANSLATE_MSGIDS = new Set([
  // `apps/web` 订单基准输入框把用户输入的数值原样回显，整条 msgid 就是一个占位符。
  "{0}",
  // 预测搜索结果行的「无数据」占位破折号。
  "—",
  // Hyperliquid 协议标准名（HIP = Hyperliquid Improvement Proposal），同 `HIP-1` / `HIP-2`。
  "HIP-3",
]);

/** landing 源码前缀（源 catalog 的引用相对仓库根）；`#:` 引用**全部**落在这里的 entry 才算 landing 专属。 */
export const LANDING_SOURCE_PREFIX = "apps/web/src/pages/landing/";

/**
 * 品牌、协议与代币名：**所有** locale 一律原样，且大小写也是规范的一部分
 * （`usdc` / `hype` 在金额旁边读起来就不是代币代号了）。
 * 产品面词（Spot / Perps / Long / Cross…）不在这里，它们按 locale 登记在
 * 各自规则模块的 `neverTranslate`，且大小写不敏感——理由见 locale-rules 顶部。
 */
export const GLOBAL_NEVER_TRANSLATE = [
  "Sigla",
  "Hyperliquid",
  "Polymarket",
  "pUSD",
  "USDC",
  "HYPE",
];

export { LOCALE_RULES };
