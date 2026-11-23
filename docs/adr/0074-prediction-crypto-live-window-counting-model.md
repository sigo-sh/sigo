---
status: accepted
date: 2026-07-19
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# prediction crypto surface 计数模型：完整 live 全集 + 窗口 collapse

## Status

accepted（2026-07-19，prediction-home-polish 票 09–11）。**supersede [ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md) 决策 D3**（「top-N 高成交采样工作集 + 接受与官网偏差 + 认定 gamma 无法复刻收窄口径」）。0072 的 charter 扩张（read-aggregation BFF）与 D1/D2/D4 全部继续成立——本 ADR 只换 **D3 的工作集 / 计数口径**。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 对实况官网 BFF（agent-browser attach 9222 same-origin）与裸 gamma 的 recon 实测（`.scratch/prediction-home-polish/findings/03-crypto-live-window-semantics.md`）。

## 背景：D3 被证伪

ADR-0072 D3 把工作集定为「top-N 高成交活跃 crypto（5×100=500 采样 cap）」，并写下「官网 `all:333` 是其私有 BFF 的额外收窄口径、公开 gamma 无法精确复刻」。收尾实测推翻了这两点：

- **`5M` facet 我们显 165、官网显 7**（15M 58/7、1H 40/9 同病）。同刻三源对齐（findings/03）：官网 `/api/crypto/counts` = `fiveM:7`、`/api/crypto/markets?_c=5M&_sts=active` = 7 条同一当前窗口；裸 gamma `?tag_slug=5M&active&closed=false&end_date_min=<now>&order=endDate&asc` 最早结束的那组 = **正好 7**。
- **两个方向相反的病根**：① 快 cadence **过量**——没有 liveness 过滤，把滚动系列所有未来窗口 + gamma 里 `active:true/closed:false` 但 endDate 早已过的**僵尸窗口**全塞进来；② 粗 cadence **欠算**——500 采样 cap 把尾部截掉（daily 9<11）。**165 和 9 是同一个采样假象的两面**，采样 cap 不可能同时治两头。
- **官网口径可复刻**：官网 `isLive` 是 BFF 富化（gamma list 里为 null），但等价于「`end_date_min=now` 后 endDate 最早的窗口组」——gamma 完全可复刻，无隐藏字段（当前 live 窗口 vs 下一窗口**唯一**差异是 `endDate`，`active/closed/acceptingOrders` 全相同）。

## 决策

**工作集口径从「top-N 采样」换成「完整 live 全集 + 窗口 collapse」**：count / grid / LIVE 徽三者同源于一个 live 集 → 天然自洽。

- **D3′-1 · 拉完整 live 全集**：gamma 查询加 `end_date_min=now`（剔僵尸），分页从「5 页封顶」改「批量并行**翻到底**」（某页 <100 即到底；`MAX_PAGES=20`=2000 防爆，撞顶 `console.warn` 不静默截断）。live 全集实测 ~800–1000（含各滚动系列未来预建窗口，collapse 前），edge 并行分页 + 短 TTL 吸收。

- **D3′-2 · domain liveness 规则 `selectLiveMarkets(events, now)`**（`contexts/prediction/domain/cryptoSurface.ts`，纯函数）：
  - **Tradeable predicate**：剔 `endDate <= now`（僵尸 + 已结束）；无 endDate 保留（保守）。
  - **滚动系列 collapse**：cadence ∈ `ROLLING_CADENCE_SLUGS`（5M/15M/1H/4h）按 `seriesSlug` 分组，每组只留 endDate 最早一条（= 当前 live 实例）。粗 cadence（daily+）不 collapse。
  - 喂 `projectCryptoSurface` 分桶计数 + facet×type 过滤——**count 与 grid 皆源于同一 live 集**。

- **D3′-3 · 质量闸 = 内部自洽，官网仅 sanity 参考**。**不**再追官网 byte 对齐：官网自己都不自洽（同刻 `/counts` 的 `daily:11` ≠ `/markets` grid `totalCount:30`，findings/03），追它 = cargo-cult。我们的闸是「**我们的 count == 我们的 grid 长度**」+「**只显真正可下单市场**」，数字量级落在官网附近即可。

- **D3′-4 · `now` 注入**：`fetchCryptoSurface` 收可选 `now`（默认 `new Date()`），gamma `end_date_min` 与 `selectLiveMarkets` **共用同一时刻**；worker `handleCryptoSurface` 传 `new Date(nowMs)`（与限流同一注入时钟）。边缘缓存 TTL 45s→**15s**：live 口径下 TTL 直接界定「显示已结束窗口」滞后上限，5M 窗口 5 分钟一轮 → 15s ≤3% 滞后。LIVE 徽客户端再由倒计时（`useCountdown` 窗口一到点即 null）兜住展示期内窗口结束（票 11）。

## 后果

- 5M/15M/1H/4h 收成每资产当前 live 实例（5M→7），粗 cadence 尾部不再被采样 cap 截；count/grid/LIVE 徽自洽。
- fetch 代价：拉 ~800–1000 条 collapse 到 ~332（弃 ~90% 未来快窗口）。edge 并行 + 15s 缓存吸收，官网也是服务端聚合。**未决 / 可选硬化项**：若上游预建窗口暴涨致 fetch 过重，可加 per-cadence `end_date_max` 上界 bound（本轮 YAGNI，撞 `MAX_PAGES` 会 `console.warn` 报，不静默）。
- `PredictionEvent` 新增 `seriesSlug`（滚动 collapse 分组键）；订正 gammaDto 里「event 不带 series[]」的过时注释（线上实测确带 `seriesSlug`）。
- 术语入 [CONTEXT.md](../../contexts/prediction/CONTEXT.md)：Tradeable predicate / Live instance / Rolling series / Zombie window。
