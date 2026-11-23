/**
 * orderRejectMessage —— HL/SDK 拒绝原文 → **结构化拒绝原因描述符**（application 层，平台中立
 * 纯函数，React-free，无本地化字符串）。ADR-0059：文案落地归壳层（web Lingui / mobile 裸中文），
 * 本层只做「原文 → 语义分类」，两壳共享同一分类、各自渲染文案。
 *
 * 三步归一化：
 * ① 剥 SDK 注入的 `<actionType> <i>: ` 前缀——`@nktkas/hyperliquid` 在 bulk 响应里把每个
 *    失败子单拼成 `${response.type} ${i}: ${error}`（如 "order 0: …"）。子单索引对单笔平仓
 *    /下单的用户毫无意义，是噪声，剥掉。
 * ② 剥 HL 注入的终端 `asset=<index>` 协议句柄。
 * ③ 剥 HL 原文里 `, bbo was <bid>@<ask>.` 的盘口尾巴——官方前端对此也剥掉（testnet bundle
 *    `config-B9nbF9py.js` 的 toast 改写函数：`e.includes(", bbo was") && (e =
 *    e.split(", bbo was")[0])`），SIGLA-1266。
 * 再做语义分类；未知 → `raw` **原文兜底（绝不吞错）**。
 *
 * ⚠️ HL reject 串是服务端英文，且本项目是下游第三方客户端——HL 可能随时改文案，故映射是
 * best-effort + 原文兜底。**只映射已实证的串**（凭印象编 HL 文案 = 违规，见 CLAUDE.md
 * 「HL 业务硬规则」）；新增条目须有 testnet 实证或官方 doc 引证。
 */

/** 结构化拒绝原因（UI 经 kind → Lingui/裸文案 渲染，守 ADR-0012/0059）。 */
export type RejectReason =
  | { readonly kind: "rateLimited" }
  | { readonly kind: "minNotional"; readonly min: string }
  /** TWAP 总名义额低于 100 USDC（perps `Min is $100.` / spot `Min is 100 USDC.` 两种写法同类）。 */
  | { readonly kind: "twapMinNotional" }
  | { readonly kind: "noImmediateMatch" }
  | { readonly kind: "insufficientMargin" }
  | { readonly kind: "invalidPriceTick" }
  | { readonly kind: "reduceOnlyWouldIncrease" }
  | { readonly kind: "apiWalletMissing"; readonly address: string }
  /** builder fee 授权已被外部撤销（页外 Revoke / 别的客户端）；壳须刷新授权会话并引导重新授权（SIGLA-1395）。 */
  | { readonly kind: "builderFeeNotApproved" }
  /** `expiresAfter` 已过（Transaction Delay Protection 拦下的延迟动作）。 */
  | { readonly kind: "actionExpired" }
  /** ALO/post-only 穿价被拒（下单或改单路径同一前缀）；壳层逐字渲染官方英文，不新增 msgid。 */
  | { readonly kind: "postOnlyWouldMatch" }
  | { readonly kind: "raw"; readonly text: string };

/** 剥 SDK 子单前缀、HL 末尾 asset index、HL 的 bbo 盘口尾巴；其他文案逐字保留。 */
export function normalizeRejectMessage(raw: string): string {
  const stripped = raw
    .trim()
    .replace(/^[a-zA-Z]+\s+\d+:\s*/, "")
    .replace(/\s+asset=\d+$/, "");
  const [withoutBbo] = stripped.split(", bbo was");
  return withoutBbo ?? stripped;
}

/** HL/SDK 拒绝原文 → 结构化原因；未知串走 `raw` 透传 HL 服务端英文原文。 */
export function classifyReject(raw: string): RejectReason {
  const msg = normalizeRejectMessage(raw);
  const lower = msg.toLowerCase();

  // 实证：HTTP 429 经 SDK/transport 拼接为空明细时返回此精确字符串（SIGLA-388）。
  if (lower === "429 too many requests - null") {
    return { kind: "rateLimited" };
  }

  // 实证（SIGLA-1131 testnet 两站同轮）：perps `TWAP order value too small. Min is $100.`、
  // spot `TWAP order value too small. Min is 100 USDC.`——须排在通用 minNotional 前。
  if (/^TWAP order value too small\./i.test(msg)) {
    return { kind: "twapMinNotional" };
  }

  // 实证：testnet 实测「Order must have minimum value of $10. asset=4」+ spot doc 引证
  // （hyperliquid-docs/.../exchange-endpoint）。取 HL 原文里的阈值，不硬编码 $10。
  const minNotional = msg.match(/minimum value of \$?([\d,]+(?:\.\d+)?)/i);
  if (minNotional?.[1] !== undefined) {
    return { kind: "minNotional", min: minNotional[1] };
  }

  // 实证：市价 IOC 零成交（见 orderFeedback 注释 + orderFeedback.test 既有用例）。
  if (lower.includes("could not immediately match")) {
    return { kind: "noImmediateMatch" };
  }

  // 实证（SIGLA-1266）：下单路径的 ALO/post-only 穿价被拒整句即以此开头，官方同一 bundle 函数
  // 把它改写成固定英文 + 句点展示。改单路径原文前多带 "Error placing new order during modify: "
  // 前缀，不落这一支（startsWith 不匹配）——官方对改单穿价只剥 bbo 尾巴，不整句改写，故改单只走
  // 上面 ③ 的 bbo 剥离，经 raw 原样透出，两条路径分叉口径均与官方一致。
  if (msg.startsWith("Post only order would have immediately matched")) {
    return { kind: "postOnlyWouldMatch" };
  }

  // HL 官方 error-responses 表的 PerpMargin / Tick / ReduceOnly 原文：
  // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses
  if (lower === "insufficient margin to place order.") {
    return { kind: "insufficientMargin" };
  }
  if (lower === "price must be divisible by tick size.") {
    return { kind: "invalidPriceTick" };
  }
  if (lower === "reduce only order would increase position.") {
    return { kind: "reduceOnlyWouldIncrease" };
  }

  // testnet 实证：已失效/被裁剪的签名钱包会返回此原文。保留地址给壳层与当前 signer 核对，
  // 只有同址才可触发本地 agent 清理，避免把主账户未激活误判成 agent 失效。
  const missingWallet = msg.match(/^User or API Wallet (0x[0-9a-fA-F]{40}) does not exist\.$/);
  if (missingWallet?.[1] !== undefined) {
    return { kind: "apiWalletMissing", address: missingWallet[1] };
  }

  // 实证（SIGLA-1395，2026-10-10 testnet 审计）：授权被页外撤销为 0 后下单，回包
  // `{"status":"ok",…,"statuses":[{"error":"Builder fee has not been approved."}]}`。
  // 授权额不足（0 < max < f）的原文暂无实证，本分支只精确匹配已实证串。
  if (lower === "builder fee has not been approved.") {
    return { kind: "builderFeeNotApproved" };
  }

  // HL 官方 FAQ「What does "Action already expired" mean?」——`expiresAfter`（官方缺省签名时刻 + 15s）
  // 已过时交易所拒掉该 action：
  // https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/trade-outcome-looks-incorrect/what-does-action-already-expired-mean
  // 原文后缀（时间戳等）未有实证，按前缀短语匹配。
  if (lower.includes("action already expired")) {
    return { kind: "actionExpired" };
  }

  return { kind: "raw", text: msg }; // 未知 reject → 原文兜底
}
