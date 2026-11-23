/**
 * bridgeClient — Polymarket Bridge API（充值面）的 `ky` 实例（非-HL REST，ADR-0011 + ADR-0066）。
 *
 * 与既有 `gammaClient` / `clobClient` / `dataApiClient` 同构。禁 axios、不走 HL SDK、不碰
 * `@polymarket/client`（决策 2：不引 SDK——其公开路径 `createSecureClient` 会强制签名 + 自动部署
 * 钱包，与本期零签名目标冲突）。ky 默认 2 次重试 + 10s 超时——不手写重试。
 * base URL 判官 = [docs.polymarket.com](https://docs.polymarket.com)（实测 201 / 400 契约见 ADR-0066）。
 *
 * React-free（infrastructure 层铁律）。
 */
import ky from "ky";

// 尾随 `/` 让相对 input（`"deposit"`）extend 而非替换末段（ky 2.x baseUrl 建议）。
export const BRIDGE_BASE_URL = "https://bridge.polymarket.com/";

/**
 * Sigla 的 Polymarket builder code（bytes32）。**空 = 还没申请**（取值处 =
 * https://polymarket.com/settings?tab=builder ）。
 *
 * ⚠️ **它是可追溯性，不是收入**：让 bridge 供应商把流量归因到 Sigla，**卡单/延迟时可追溯并优先
 * 处理**（[builders/overview](https://docs.polymarket.com/builders/overview.md) 原文）。**入金侧不
 * 分成**——builder fee 只在**下单**侧（taker ≤100bps / maker ≤50bps），且那边的挂法**完全不同**：
 * 是**签名 order struct 的 bytes32 字段**，不是 HTTP header。**别混**——设计期已有人误判过一次为
 * 收入来源（findings §4.5），故在此显式钉死。
 *
 * ⚠️ **为什么是常量不是 env**（与票 04 原文「env 可配」的**有意偏离**，见 ADR-0066）：
 * ① context 包是**平台中立内核**，两壳共用——`import.meta.env` 是 Vite 专属，会炸 mobile（metro）；
 *    实测全 `contexts/**` **零** `import.meta.env` 用法，这条纯净度是刻意的。
 * ② 仓库对**同一类东西**（builder 归因标识）的既有做法就是常量：HL 侧的
 *    `BUILDER_CONFIG.address`（`packages/shared-kernel/src/network/NetworkConfig.ts`）即是。
 * ③ 它不是秘密（公开归因标签），也不随环境变（testnet 无 Polymarket，findings §6）⇒ env 无收益。
 * 若将来真需要按环境切，正确做法是挂进 `PredictionRuntimeDeps`（既有 seam），而不是把 Vite 的
 * env 语义渗进内核。
 */
// ⚠️ 显式标 `: string`（不是让它推断成字面量 `""`）——否则 TS 把下面的判空窄化成恒真，
// 挂 header 那条分支变成**永远走不到的死代码**，等真拿到 code 填进来时才发现它从没生效过。
//
// 🔴 **当前为空 = Sigla 还没申请 builder code**（取值处 https://polymarket.com/settings?tab=builder ）。
// ⇒ **PRD user story 27（每笔充值带上 builder code）当前未兑现，且它是一件运维事而不是代码事**——
// 没有值可填，任何代码都送不出这个 header。填上这一行即生效，无需改其它任何地方。
const BUILDER_CODE: string = "";

/**
 * 不挂也能用——实测只多一条 `missing_builder_code` warning，请求照常 201 ⇒ **不是硬依赖**，
 * 绝不因此把充值功能整个关掉（那是拿用户的功能去惩罚我们自己的运维疏漏）。
 * 缺失时的开发期提示见 `warnMissingBuilderCode`（user story 28）。
 */
function builderCodeHeaders(): Record<string, string> {
  if (BUILDER_CODE === "") return {};
  return { "X-Builder-Code": BUILDER_CODE };
}

export const bridgeClient = ky.create({
  baseUrl: BRIDGE_BASE_URL,
  timeout: 10_000,
  headers: builderCodeHeaders(),
});
