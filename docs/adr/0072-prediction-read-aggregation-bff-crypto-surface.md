---
status: accepted
date: 2026-07-18
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0084-prediction-facet-surface-server-side-narrow-query-and-counting
codified_in: []
---

# `/api/*` charter 扩张：read-aggregation BFF（crypto surface 聚合端点）

## Status

accepted（2026-07-18，prediction-home-polish 票 03）。在 [ADR-0070](./0070-web-server-runtime-dev-prod-parity-shared-handler.md)（`/api/*` dev/prod 平价薄 server 面 = 纯函数 `handleApiRequest`）与 [ADR-0068](./0068-prediction-first-party-builder-signing-endpoint.md)（第一方 CF Worker 签名端点）之上，**扩张** `/api/*` 面的 charter：从「只托管一把不能进浏览器的密钥」扩到「**吸收上游别扭形状 + 边缘缓存的公开数据只读聚合**」。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 对实况裸 gamma 的 recon 实测（`.scratch/prediction-home-polish/findings/01`、`/02`）。

## 背景

crypto bespoke surface（PRD `prediction-crypto-bespoke-surface`）要还原官网 `/crypto` 的左侧 facet 侧栏（cadence / coin / board，每档带**全库计数**）+ 密集网格。数据源是 Polymarket **Gamma** 公开 API，但 recon 坐实它有三个**决定性痛点**（findings/01）：

1. **`/events` 单次硬顶 100 条**（`limit=500` 仍回 100）——填不满「拉全活跃 crypto 工作集分桶」。
2. **单次不能 AND 两个 tag**（重复 `tag_slug` = OR 并集，实测坐实）——「crypto ∩ daily」这类交集做不到。
3. **无全库 count 端点**——侧栏 21 档计数无处一次性取。

> ⚠️ **痛点 2、3 已被 [ADR-0084](./0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) 部分 supersede**（2026-07-25，curl 实测）：**2 是双重错**——`tag_slug` × `tag_id` **就是 AND**（`tag_slug=daily&tag_id=21` → 22 = 真值），而重复 `tag_slug` **既不是 OR 也不是 AND、只有一个值生效**（多传的被静默吞掉）；真正的 OR 是重复 `tag_id`。**3 也错**——`/events/pagination` 返 `{data, pagination:{hasMore, totalResults}}`，`totalResults` 是真全库计数。**痛点 1 继续成立且被强化**（`/events/keyset` 同样顶 100，文档写 `maximum: 500` 与实况不符）。

官网自己靠第一方 same-origin BFF（`/api/crypto/counts` + `/api/crypto/markets?_c=subtag:crypto,X`）在服务端 fan-out + 交集 + 计数聚合；那个 BFF **非 CORS 开放，Sigla 跨域调不到**。我们只有 gamma 是 CORS 开放的已知源。

**纯客户端分桶的代价**：每个浏览器各自 fan-out 3–5 次翻页猛敲公开 gamma、无共享缓存、冷启动慢、且把 3 个痛点全压在客户端逐个绕。

## 与 ADR-0068/0070 「别长出第二个后端」措辞的辨析

`apps/web/worker/index.ts` 的 docblock 与 ADR-0070 都写了「**别在此长出第二个后端能力（YAGNI）**」。本 ADR 需要正面辨析、而非无视这句：

- 那句限定的是「**无价值的第二后端**」——把本可静态/客户端完成的事挪到服务端徒增运维面。判据是「服务端有没有**只有服务端能提供的真实价值**」。
- 本路由**有**这个价值，且恰是 BFF 模式的教科书定义：**吸收上游给不了的形状**（100-cap / 不能 AND / 无 count 是 gamma 的结构性缺陷，客户端只能低效绕、服务端能一次吸收）+ **边缘缓存 + 限流隔离**（共享缓存把 N 个浏览器的 fan-out 收敛成每 TTL 一次上游拉取）。官网自己就是这么做的。
- 它**不**破坏壳定位：**只读、公开数据、零密钥、零资产托管、零写路径**——不像签名端点那样保管密钥，比它更轻。壳仍是「静态 SPA + 一层薄 server 面」（ADR-0064/0068/0070 全部继续成立）。

∴ 这是 charter 的**受控扩张**（read-aggregation），不是「第二个后端」的滑坡。charter 现表述为：**`/api/*` = ①保管不能进浏览器的密钥并签名（0068）；②吸收上游别扭形状 + 边缘缓存的公开数据只读聚合（本 ADR）。** 写路径 / 密钥 / 资产托管仍在线外。

> ⚠️ **charter 已第三次扩张**（2026-07-26，[ADR-0085](./0085-prediction-browse-wire-format-and-trending-into-bff.md)）：**③定义线格式，原始上游 DTO 不上公网线。** 0085 同批把 Trending 收进 BFF——它**不占**本 ADR 列的三痛点中的任何一条（单发、无交集、无计数），故 0085 里对本 ADR 的判据做了正面辨析，给出两条新理由（共享边缘缓存收敛并发用户数 + 线格式收口只有服务端做得到）。

## 决策

在 `handleApiRequest`（ADR-0070 的单一纯 dispatcher）新增一条只读路由 `GET /api/prediction/crypto`，dev（vite 中间件）与 prod（CF Worker）**同构共用**。

- **D1 · 数据核在内核、worker 只做 I/O 壳**：聚合逻辑 = `@sigla/prediction` 的 `fetchCryptoSurface`（infrastructure/gamma），经**published `.` 门**导出，worker 跨包只走 `.` 门（铁律）。它并行翻页越过 100-cap（offset 0/100/…/400）拉 crypto 根 tag 工作集 → `mapGammaEvent` → domain `projectCryptoSurface` 分桶计数 + facet×type 交集过滤 → 按 offset/limit 翻页 → 裁线格式子集返回。**纯 I/O + domain 投影，零 React**——worker 只 tree-shake 到这一支（实测 bundle 148 KiB、无 react-dom / react-query）。

- **D2 · 契约**：
  ```
  GET /api/prediction/crypto?facet=<slug>&type=<slug>&offset=<n>
  → { facets: { all: n, [facetSlug]: n, ... },   // 侧栏全档计数，联动当前 type
      events: [ ...线格式子集 ... ],               // 当前 facet×type 过滤 + volume 降序 + 翻页后的网格页
      total, hasMore }
  ```
  counts 与 grid **一次返回**（比官网两次调用少一趟）。`events` 是 gamma 线格式子集（客户端再经 `mapGammaEvent` 复原领域派生），非服务端预投影卡片——保留客户端渲染的灵活性、避免 BigNumber 过线。

- **D3 · 工作集口径 = top-N 高成交活跃 crypto**（N = 5×100 = 500 分页 cap）。裸 `tag_slug=crypto&active` 实测 >1300 条，全量翻页对边缘不友好，且官网 `all: 333` 是其私有 BFF 的额外收窄口径、公开 gamma 无法精确复刻。∴ 计数口径 = 「工作集内精确计数」（浏览过滤口径，PRD §9 明确「活跃集准确计数即可，全周期对齐可选」）。侧栏空档显 0 常驻可切走（诚实，不编造）。

  > ⚠️ **D3 已被 [ADR-0074](./0074-prediction-crypto-live-window-counting-model.md) supersede**（2026-07-19，票 09–11）。收尾实测证伪本决策两点：① 采样 cap 让快 cadence **过量**（5M 显 165 vs 官网 7，含僵尸窗口 + 未 collapse）同时粗 cadence **欠算**（尾部被截）；② 官网收窄口径**可**从 gamma 复刻（`end_date_min=now` + 滚动系列按 endDate collapse）。新口径 = 拉完整 live 全集 + domain `selectLiveMarkets` collapse，count/grid 同源自洽。D1/D2/D4 与 charter 扩张不变。

- **D4 · 守卫 + 缓存**（对齐 ADR-0068 决策 3 现有守卫）：
  - **跨源**：GET 读端用 `isCrossOriginRead`——**只在能确证跨源时拒**（`Origin` 存在且不等本站，或 `Sec-Fetch-Site: cross-site/same-site`）。**不**用 POST 版 `isSameOrigin`（要求 `Origin` 严格相等）：浏览器对同源 GET 常省略 `Origin` 头，拿它卡会误杀自家 SPA。curl（无这些头）放行 → `curl` 可验。
  - **限流**：复用 best-effort per-isolate 滑窗（真限流仍需 DO/KV，launch 前硬化项）。
  - **边缘缓存**：`Cache-Control: public, max-age=45, s-maxage=45, stale-while-revalidate=30`——TTL 内命中共享缓存，把 N 浏览器的 fan-out 收敛成每 TTL 一次上游拉取（**是本 charter 扩张的决定性理由**）。count 有 TTL 级滞后，对浏览无碍。

    > 🔴 **这条「决定性理由」已被 [ADR-0084](./0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) D5 证伪并接管**（2026-07-25）：生产 `api.sigla.pro/api/prediction/*` **从来没有过 `cf-cache-status`**（同 apex 域静态资源对照组有 `HIT`）⇒ 这层边缘缓存**一天都没生效过**。根因 = JSON 不在 CF 默认可缓存扩展名内，未显式 `cf:{cacheEverything}` 就是不缓存；且同一行的 `s-maxage` 按 RFC 9111 会废掉 `stale-while-revalidate`。0084 D5 把它真正建起来，并附带一条前置条件：跨源之后 ACAO 必须钉 `*`，否则 mobile（不带 `Origin`）的响应会毒掉浏览器的缓存条目。
  - **上游挂**：Gamma 失败 → 502（我们是代理方，不是调用方的锅）。

## 后果

- crypto surface 侧栏计数 + 交集过滤在服务端一次吸收 gamma 三痛点，客户端只映射 facet 状态 → 请求参数 + 渲染。边缘缓存隔离上游压力。
- `/api/*` 面新增第二类端点（只读聚合），charter 明确记档，未来同类只读聚合（其他分类 bespoke surface）有先例可循，无需再逐个立 ADR。
- worker bundle 因 tree-shaking 只纳入纯聚合支（+bignumber/ky），不拖 React 进 workerd（守 ADR-0070 「不把重 web3 SPA 塞进 workerd」的精神）。
- **未决 / 硬化项**：per-isolate 限流非真限流（需 DO/KV）；工作集口径与官网全库 333 有偏差（浏览无碍，全周期对齐列为可选）；边缘缓存新鲜度 30–60s。
