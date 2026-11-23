// React Query 缓存持久化的**策略层**（SIGLA-715）——只回答三个问题：哪些 query 准落盘、
// 落盘的那份什么时候整体作废、多旧算过期。不碰存储介质（那归 `mobileQueryPersister.ts`），
// 也不碰接线（那归 `queryPersistence.ts`）。
//
// 🔒 分界（本票最要紧的一条，见 SIGLA-715 票面 + 根 `CLAUDE.md` 权威源表）：
// HL 是订单 / 仓位 / 成交 / 资产 / 保证金的**唯一权威源**，客户端直连。给用户看一份落盘的旧余额
// 就是在造第二个真相源。故账户金融态**一律不持久**，没有「加个时间戳标注就行」的折中——那是
// SIGLA-672 的题。本文件只放行「昨天的值今天仍然对」的公共慢变读。
//
// 🔴 **allowlist 不是 denylist**：denylist 的失败模式是「新加一个账户读忘了排除 ⇒ 静默把余额
// 落盘」，这种错不能靠 review 拦。下面这张表是白名单**全集**，加一条要在这里显式写。
import type { Query } from "@tanstack/react-query";

import type { Network } from "@sigla/shared-kernel";

/**
 * 落盘那一条 KV 记录的 key。
 *
 * `persistQueryClient` 把整份 dehydrated client 写成**一条**记录（不是 per-query 分键），
 * 故这里只需要一个常量。`sigla:` 前缀与本仓其它 KV 面同族。
 *
 * 🔒 **key 里刻意不带版本号**：版本作废归下面的 `buster` 一处管（不匹配即 `removeClient()` 把
 * 这条记录删掉）。key 里再挂一个 `:v1`，就成了两个版本源——照注释「改白名单时 schema +1」做
 * 一遍，key 仍停在 `v1`，两者立刻不同步，还会留下永不回收的孤儿记录。
 */
export const QUERY_PERSIST_STORAGE_KEY = "sigla:query-cache";

/**
 * 落盘那份缓存的最大存活时间（24h）。
 *
 * 🔒 **与 `staleTime` 是两根轴，别合并着想**：`maxAge` 只决定「这份落盘的还值不值得当首帧显示」，
 * 新鲜度仍由 React Query 的重取保证——恢复后 `staleTime: 0` 的档必然立刻发起 background refetch
 * （见 `queryDefaults.ts`）。把 `maxAge` 抬到几天不会让数据变新，只会让「首帧那一瞬的旧值」更旧。
 */
export const QUERY_PERSIST_MAX_AGE_MS = 24 * 60 * 60_000;

/**
 * 落盘格式的 schema 版本，随 buster 一起走。
 *
 * app version 在开发期长期钉死在 `1.0.0`（`app.json`），只靠它作废不了「白名单改了 / 落盘结构
 * 改了」这一类变更。改本文件的白名单或 `mobileQueryPersister` 的编解码时**手动 +1**。
 */
const QUERY_PERSIST_SCHEMA_VERSION = 5;

/**
 * 🔒 准落盘的 queryKey 前缀**全集**（allowlist）。
 *
 * 每一条都同时过三关，缺一不可：
 *   1. **公共**——不带地址维度，登出也能取到同一份；
 *   2. **慢变**——昨天的值今天仍然对（universe / meta / manifest 这类），不是价格 / 持仓；
 *   3. 🔴 **JSON 往返安全**——`persistQueryClient` 落盘走 `JSON.stringify`，读回来是**纯对象**。
 *      本仓大量读的 `data` 是领域实体（`PerpMarket` 是 class / `PerpDexMultiverse.collateralTokens`
 *      是 `Map` / 金融值是 `BigNumber`），往返后方法与原型全丢，消费点当场炸。这一关**不是理论
 *      风险**，是本票逐条查过的硬筛子，加白名单前必须核对被缓存的 `data` 类型。
 *
 * 当前全集（逐条核对记录）：
 *   - `["asset-logo-manifest", 1]` —— `AssetLogoManifest` 是纯 DTO（`schemaVersion` / `generatedAt`
 *     + 两张 `Record<string, …>`，见 `packages/asset-branding/src/manifest.ts`），零 class / 零 Map /
 *     零 BigNumber。它也是 `RootLayout` 启动即 prefetch 的那一条，冷启币种 logo 的首帧全靠它。
 *   - `["staking", "validators"]` —— `Validator[]` 全字段是 string / number / boolean /
 *     `Record<string, ValidatorStats>`（见 `contexts/staking/src/domain/Staking.ts`，金融值刻意全
 *     留 string），且 queryKey 无地址维度、登出可用。
 *   - `["perps","multiverse", network]` / `["perps","perpCategories", network]` /
 *     `["perps","perpAnnotations", network]` / `["spot","markets", network]`（SIGLA-749 / ADR-0169）
 *     —— ① 公共：key 只有 `network` 维度，无地址；② 慢变：perp-dex 名单 + universe meta / builder
 *     分类 / 注解 / spot token 与 pair 表，HL 侧是上市 / 下架级别的变化（各自 staleTime 60s–5min
 *     只为及时发现新市场，不是因为值会跳）；③ JSON 往返安全：缓存值是各 context 的 wire DTO
 *     （`PerpDexMultiverseDto` / `PerpCategoriesDto` / `PerpAnnotationsDto` / `SpotMetadataDto`），
 *     全字段 string / number / boolean / null / 数组 / 纯对象；`PerpMarket` / `SpotMarket` /
 *     `ReadonlyMap` / `BigNumber`（margin tier 下限）都是 `select` 里按 DTO 引用记忆化的投影，
 *     不进缓存。各 context 均有「DTO 经 `JSON.parse(JSON.stringify())` 后投影等价」的单测。
 *     这四条就是冷启 Markets 列表首帧有内容的全部输入（行情价走 WS，不落盘）。
 *   - `["outcome","meta", network]`（SIGLA-1153）—— ① 公共：key 只有 `network` 维度；② 慢变：
 *     `outcomeMeta`（市场名单 / 描述 / sideSpecs）+ `outcomeTemplates`（标题 / 分类模板）+
 *     `perpCategories`，是上市 / 下架 / 滚动换期级别的变化（30s 轮询只为及时发现新一期 Recurring，
 *     不是值会跳）；价格 / 24h 量 / OI 输入已拆到 `["outcome","marketData", network]`，不在此 DTO 里；
 *     ③ JSON 往返安全：缓存值是 `OutcomeMetaDto`（`outcomeMeta` wire 原样 + 解码后的模板数组 +
 *     `[coin, category]` tuple 表），全字段 string / number / boolean / 数组 / 纯对象，零 class /
 *     `Map` / `BigNumber`；含 `BigNumber` 的 `OutcomeBrowseMarket` 是 `projectOutcomeBrowseMarkets`
 *     按 DTO 引用记忆化的投影，不进缓存。有「meta DTO 经 `JSON.parse(JSON.stringify())` 后投影等价」
 *     的单测。冷启首帧 = 有标题 / 分类的 outcome 行，概率 / 24h 量 / OI 为加载占位（live 未到）。
 *
 * 🔴 **明确查过但不放行**（写下来是为了别人不必再查一遍，也别当成「漏了」）：
 *   - `["outcome","marketData", network]`（SIGLA-1153）—— DTO 是纯 JSON、无地址维度（一、三关
 *     过），但**第二关不过**：`allMids` 子集 + 资产 ctx（Yes 概率 / 24h 成交量 / OI 输入）是价格不是
 *     meta，落盘就是冷启拿昨天的概率画首帧。故 live 部分**不放行**：冷启首帧概率 / 量 / OI 是加载
 *     占位，等首个 live 响应到达才有值。慢变的那半（`["outcome","meta", network]`）已放行，见上。
 *   - `["prediction","tickSize", tokenId]` / `["funding-vendor-quotes", url]` ——
 *     `data` 是 `BigNumber` / 含 `BigNumber`，JSON 往返后 `.times()` 不存在。
 *   - `["vaults","userEquities", user]` / `["spot","lending-supply-metadata", …]` ——
 *     票面归在「公共慢变」，实际带 user / account 维度，按账户金融态处理，不放行。
 *     （SIGLA-1299 把 vaults 列表拆成 `["vaults","stats"]`（身份无关）与本条两条 query 后，
 *     `stats` 那一半已过第二关「公共」；**仍未放行**——加白名单是独立的产品决策，未经评估。）
 */
export const PERSISTED_QUERY_KEY_PREFIXES: readonly (readonly (string | number)[])[] = [
  ["asset-logo-manifest"],
  ["staking", "validators"],
  ["perps", "multiverse"],
  ["perps", "perpCategories"],
  ["perps", "perpAnnotations"],
  ["spot", "markets"],
  ["outcome", "meta"],
];

/**
 * queryKey 的每一位都必须是**原语**（string / number / boolean / null）。
 *
 * 🔴 这是与 allowlist 并列的第二道机器闸，专治「key 里塞 repository 实例」那一类：SIGLA-749 之前
 * 多条读的 key 形如 `["perps","multiverse", info]`，`info` 是 repository 对象。落盘 `JSON.stringify`
 * 把它压成纯对象，读回来 `hashKey` 走的是「纯对象排序键」分支、而活着的那个实例走「原样序列化」
 * 分支 ⇒ 两边哈希不等，恢复的条目永远命不中，白占空间还查不出来。
 *
 * 白名单当前全集都是纯原语 key，这道闸对它们是恒真；留着是为了**将来加白名单时兜底**。
 */
function hasPrimitiveKeyOnly(queryKey: readonly unknown[]): boolean {
  return queryKey.every(
    (part) =>
      part === null ||
      typeof part === "string" ||
      typeof part === "number" ||
      typeof part === "boolean",
  );
}

/** queryKey 是否以某条白名单前缀开头（逐位 `===`，白名单全是原语故无需深比较）。 */
function matchesPersistAllowlist(
  queryKey: readonly unknown[],
  prefixes: readonly (readonly (string | number)[])[],
): boolean {
  return prefixes.some(
    (prefix) =>
      queryKey.length >= prefix.length && prefix.every((part, index) => queryKey[index] === part),
  );
}

/**
 * 按给定白名单造一个 `shouldDehydrateQuery`。
 *
 * 🔴 **参数化出来不是为了配置，是为了给测试留反证口**：AC 要求证明「白名单断言真的量得到」。
 * 没有这个口，「账户读没落盘」这条断言在白名单写错时**也照样绿**（比如断言其实是被成功态或
 * 原语闸挡下的）。测试喂一条把账户读放进去的白名单、断言它**确实会**落盘，才证明这道闸的
 * 输入端真的接在白名单上。生产只准用下面那个绑死 `PERSISTED_QUERY_KEY_PREFIXES` 的实例。
 */
export function createShouldDehydrateQuery(
  prefixes: readonly (readonly (string | number)[])[],
): (query: Query) => boolean {
  return (query) => {
    if (query.state.status !== "success") return false;
    if (query.state.data === undefined) return false;
    if (!hasPrimitiveKeyOnly(query.queryKey)) return false;
    return matchesPersistAllowlist(query.queryKey, prefixes);
  };
}

/**
 * `dehydrateOptions.shouldDehydrateQuery`——**唯一**决定「这条 query 准不准落盘」的地方。
 *
 * 四个条件与关系：成功态 · 有数据 · key 全原语 · 命中 allowlist。前两条不能省：
 * React Query 的默认实现只放行 `status === "success"`，我们整个替换掉了它，得自己补回来
 * ——落一条 `error` / `pending` 的空壳进去，恢复时就是拿一个假的「已失败」盖住真实重取。
 */
export const shouldDehydrateQuery = createShouldDehydrateQuery(PERSISTED_QUERY_KEY_PREFIXES);

/**
 * 🔴 mutation **一条都不落盘**（React Query 默认会持久化 `paused` 的 mutation 并在恢复后补发）。
 *
 * 本壳的 mutation 是下单 / 撤单 / 改杠杆 / 转账这类 HL `/exchange` 写动作。「昨天在隧道里点的
 * 买入，今天冷启自动成交」是事故。这与 `queryDefaults.ts` 里 `mutations.networkMode: "always"`
 * 是同一条纪律的两半——那边挡住「联网自动补发」，这边挡住「跨进程重启补发」。
 */
export function shouldDehydrateMutation(): boolean {
  return false;
}

/**
 * 整库作废键（buster）。三段任一变化 ⇒ `persistQueryClient` 直接 `removeClient()` 丢掉旧库。
 *
 * - `schema`：本文件的白名单 / 落盘结构改了就手动 +1（app version 在开发期不动，指望不上）。
 * - `app`：`nativeApplicationVersion` + `nativeBuildVersion`，装了新包即换。
 * - `network`：🔒 mainnet / testnet 的缓存**不得互串**（SIGLA-712）——两网的 universe、
 *   validator 集合完全不同，串了就是拿 testnet 的表画 mainnet 的屏。
 */
export function buildQueryPersistBuster(input: {
  readonly appVersion: string | null;
  readonly buildVersion: string | null;
  readonly network: Network;
}): string {
  const app = `${input.appVersion ?? "unknown"}+${input.buildVersion ?? "unknown"}`;
  return `schema${QUERY_PERSIST_SCHEMA_VERSION}|app${app}|net${input.network}`;
}
