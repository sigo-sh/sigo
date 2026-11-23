---
status: accepted
date: 2026-10-08
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# React Query 缓存放 wire DTO，实体是按 DTO 引用记忆化的投影；queryKey 只放原语

Status: accepted（2026-10-08，SIGLA-749 实现落盘）；细化 [ADR-0107](./0107-perps-universe-spans-perp-dex-multiverse.md) Addendum 的「单一取数入口」——入口不变，缓存单元从实体换成 DTO

## 背景

SIGLA-715 给 mobile 接上了 React Query 选择性持久化（`PersistQueryClientProvider` + KV persister + allowlist），但 universe / meta 这批最想落盘的读一条都进不了白名单，冷启 Markets 列表仍是空骨架。两条独立硬阻塞：

1. **缓存里放的是领域实体。** `usePerpDexMultiverse` 的 `data` 含 `PerpMarket` class 实例、`ReadonlyMap`，margin tier 下限是 `BigNumber`；`useSpotMarkets` 是 `SpotMarket` class；`useOutcomeUniverse` 满是 `BigNumber`。持久化走 `JSON.stringify`，读回来是纯对象，原型和方法全丢。
2. **queryKey 第三位是 repository 实例**（`["perps","multiverse", info]` 等 5 处）。React Query 的 `hashKey` 对纯对象排序键、对 class 实例原样序列化，落盘再读回来的 key 哈希对不上，恢复了也命不中。这条与持久化无关也是缺陷：按前缀失效不可预期、devtools 不可读。

## 决策

1. **缓存单元 = infrastructure 解码后的 wire DTO**（纯 JSON：string / number / boolean / null / 数组 / 纯对象）。repository 的取数方法返回 DTO（`getPerpDexMultiverseDto` / `getPerpCategories` / `getPerpAnnotations` / `getSpotMetadataDto` / `getOutcomeUniverseDto`）。网络相关的派生（spot `isStrict` / `isHyperEvmNative`）在解码时就落成纯字段，所以投影与网络无关。
2. **实体投影和 DTO 同住 infrastructure**（`perpDexMultiverseDto.ts` / `perpCatalogDto.ts` / `spotMetadataDto.ts` / `outcomeUniverseDto.ts`）。投影做的是原先 repository 里那半段 wire → entity 转换，本来就是 ACL 的活；domain 不需要知道 DTO 的存在。repository 保留 `getPerpDexMultiverse()` / `getOutcomeBrowseMarkets()` 这种「取 DTO 再投影」的组合方法给脚本和集成测试用。它走的是同一个投影函数，算不上第二条实体构造路径。
3. **记忆化靠模块级 `WeakMap<Dto, Entity>`，`select` 只负责把结果递给 hook。** hook 写 `select: projectXxx`（模块级稳定引用）：
   - React Query 的 structural sharing 在 refetch 内容不变时保住 DTO 引用，所以每次**实际数据变化**全局只投影一次，所有 observer 和 render 共享同一个实体引用；
   - observer 自己也按 `(data, select)` 记忆 select 结果，WeakMap 命中只是一次 O(1) 查表；
   - DTO 被 GC 时 WeakMap 条目跟着回收，不用手动失效。
   单用 `select`（不加 WeakMap）不够：每个 observer 各建一份实体，引用互不相等。SIGLA-749 票面否决的正是这种用法。
4. **queryKey 只放原语，身份维度用 `network`**：`["perps","multiverse", network]` / `["perps","perpCategories", network]` / `["perps","perpAnnotations", network]` / `["spot","markets", network]` / `["outcome","universe", network]`。runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，所以不进 key（带理由 disable `@tanstack/query/exhaustive-deps`，与 `usePredictionAccount` 同口径）。不用 `["staking","validators"]` 那种无维度 key：网络切换时必须分键。`SpotRuntime` 为此补上 `network` 字段，perps / outcome runtime 原本就有。
5. **hook 对外形状不变**：`usePerpDexMultiverse` 仍是 `UseQueryResult<PerpDexMultiverse>`，`usePerpCategories` 仍是 `UseQueryResult<ReadonlyMap>`，其余 hook 的返回结构逐字不变。Published Language 不动。

## 实测（本仓，SIGLA-749）

- **构造次数**（`usePerpDexMultiverse.memo.test.tsx`，916 个市场、8 个 observer、20 次 rerender、1 次同内容 refetch）：`new PerpMarket` 共 **916** 次。拿掉 WeakMap 做反证，同一场景是 **7328** 次（8 × 916），observer 之间引用也不再相等。
- **testnet 真载荷**（268 个 DEX / 703 个可发布市场，1330 个 spot pair / 1667 个 token）：perps 首次投影 **2.4–2.7ms**，命中 **< 0.1µs/次**；spot 首次投影 **0.84ms**。
- **落盘体积**：multiverse DTO 起初是 **598KB**，其中 margin table 占 475KB：每个 HIP-3 meta 都带一整份 `marginTables`，1701 张里只有 84 张被引用。解码时只留被 universe 引用的表，降到 **133KB**，投影结果不变（有单测）。spot DTO **546KB**，分类 1.4KB，注解 3.9KB。

## 持久化白名单

mobile `PERSISTED_QUERY_KEY_PREFIXES` 加 `perps/multiverse`、`perps/perpCategories`、`perps/perpAnnotations`、`spot/markets`，schema 版本 1 → 2。逐条核对过三关（公共 / 慢变 / JSON 往返安全），见 `queryPersistPolicy.ts`。

`outcome` 的浏览 universe 按变化频率拆成两条读（SIGLA-1153，原 `["outcome","universe", network]` 退役，schema 版本 4 → 5）：

- `["outcome","meta", network]` **进白名单**：`OutcomeMetaDto` = `outcomeMeta` wire + 解码后的 `outcomeTemplates` + `perpCategories` tuple 表。三关逐条核对见 `queryPersistPolicy.ts`；有「JSON 往返后投影等价」单测。
- `["outcome","marketData", network]` **不进白名单**：`OutcomeMarketDataDto` = outcome coin 的 `allMids` 子集 + spot asset ctx（Yes 概率、24h 量、OI 输入），是价格不是 meta，过不了「慢变」。冷启首帧概率 / 量 / OI 是加载占位，不是旧值。

投影分两级记忆化：静态部分（标题 / 分类 / slug / 结算说明）按 meta DTO 引用，实时叠加按（meta, live）引用对；live 缺席时 `volume24h` / `noVolume24h` / `openInterest` / `yesChance` 是 `undefined`（未知），live 已到而 coin 缺席才归 0。`useOutcomeUniverse` 的两个就绪位语义分开：`isReady`（meta）与 `isMarketDataReady`（live）——只读标题 / 分类 / 搜索的消费方等前者，估值类消费方（`useOutcomePositions`、portfolio 账户模式摘要）必须等后者。实时部分仍是 30s REST 轮询；改走 WS 另开票（SIGLA-1360）。

## 考虑过的替代

- **在 persister 里写 `serialize` / `deserialize`，复活 `BigNumber` / `Map` / `PerpMarket`**：等于在壳里开第二条实体构造路径、绕过各 context 的 ACL。否决（SIGLA-749 票面）。
- **不加 WeakMap、只用 `select`**：逐 observer 求值，见决策 3 的反证数字。否决。
- **投影放 domain，DTO 类型也搬进 domain**：spot 的 `SpotTokenMetadata` 等 DTO 形状本来住在 infrastructure，搬进 domain 只是为了让 domain 认识 wire 形状，收益为零。否决。
- **在 hook 里用 `useMemo` 投影**：仍然是逐组件实例各算一份，跨 observer 不共享。否决。

## 后果

- 原先缓存的是 class 实例，`replaceEqualDeep` 对它不做结构共享，每次 60s 轮询都会换出一套新实体、触发全部消费方重渲。现在 DTO 是纯对象，内容没变时引用稳定，实体引用也稳定，这批重渲随之消失。
- `useSpotMarkets().tokenWeiDecimals` 原来每次 render 都 `new Map`，现在并进记忆化投影，引用稳定。
- 白名单载荷从几 KB 涨到约 760KB（设备实测落盘记录）。上游每次 cache 变化都回调 persist，白名单外的行情读每秒在动，原先的 1s 尾沿节流仍会每秒整份序列化并写一次 SQLite。为此 mobile persister 按「buster + 白名单 query 的 `queryHash@dataUpdatedAt`」做指纹，指纹不变就跳过写；落盘频率因此降到白名单读自己 refetch 的节奏（60s–5min）。
- 新增读要进持久化白名单时，照本 ADR 先把缓存单元改成 DTO、key 改成原语，`queryPersistPolicy.ts` 的原语 key 闸会拦住漏改的情况。
