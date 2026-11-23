---
status: accepted
date: 2026-08-05
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# prediction 详情页 Comments——只读镜像 Polymarket 评论流

## Status

accepted（2026-08-04，`.scratch/prediction-comments/` wayfinder map 九票全闭 + PRD 定案）。**决策先行、实现随后**：本 ADR 是决策票 09 的产出，实现票 `10`~`14` 在本 ADR 之后逐票落地。

**被 [ADR-0065](./0065-prediction-polymarket-context-integration.md) Addendum 20 扩展（2026-08-05，Top Holders）——扩展不是 supersede，本 ADR 全部决策仍有效**。两处扩展、一处**明确不可类比**：
- D5 末段的「换掉 `Coming soon` 即可接实现」在 holders 上**只对结构成立**：`DiscussionBlock` 要多收 `HoldersColumnsRef` + `settlement` 两个 prop，两个详情页调用点各改一处（壳结构零重构 ≠ 零改动）。
- `CommentAuthor` 的展示名判别式**搬家并扩规则**：提成 `domain/profileDisplayName.ts` 的 `ProfileDisplayName`，comments 与 holders 共用。原因是两个面**各观测到一半占位形态**（本 ADR 只见过 `dUP=false` 那半；holders 实测 `dUP=true` 里也有 `0x<40hex>-<13位ts>` 机器串）。`CommentDisplayName` 这个已导出的类型名随之改名 = 破 published language，同批改壳消费点。**另**：本 ADR 为评论气泡定的名字格 `break-all` **不适用于 holders**（定高表格行走单行 `truncate`）。
- 🔴 **D3「读路进 BFF」的理由是体积（142.6 KB 换 6 条），射程只到体积**——holders 单 market 3.4 KB gzip，Addendum 20 判**直连 data-api**。**别把 D3 当「Polymarket 读路一律进 BFF」的通例引。**

承 [ADR-0065](./0065-prediction-polymarket-context-integration.md)（Polymarket context 总纲 + 非-HL 判官例外）、
[ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md)（`/api/*` 只读聚合 charter）、
[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md)（`apps/server` 独立单元 + 「永不成为金融状态权威源」）、
[ADR-0085](./0085-prediction-browse-wire-format-and-trending-into-bff.md)（线格式 + 编译期 WireGate 范式 · D2「不服务端预投影」）、
[ADR-0080](./0080-user-data-d1-foundation-and-worker-runtime.md)（用户数据 D1 底座——本 ADR 判**不用**它，理由见「自建为什么出局」）、
[ADR-0061](./0061-mockup-restoration-contract-tokens-over-pixels.md)（照稿契约：真或省略、不上假数据——本 ADR 有一处正面辨析）、
[ADR-0051](./0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)（测试选层）。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）**加上**下面每条附的实测。
🔴 **本 ADR 的协议事实几乎一条都不是从文档读来的**：评论写端点的鉴权方式、评论 WS 的存在、`reactions[]` 关不掉、
`parent_entity_type` 的真实 enum、赞数的真实口径——文档要么没写、要么写错（文档 enum 里的 `market` 实测 422）。

证据基础（取证日期均为 **2026-08-04**，findings 在 `.scratch/prediction-comments/findings/`）：

| 文件 | 内容 |
|---|---|
| `01-comments-read-api.md` | 读路端点能力边界：字段全表 · 分页 · 排序 · `holders_only` / `get_positions` · `reactions[]` 体积 · 未成文 WS |
| `02-comments-write-auth.md` | 写路鉴权四层拆解（含带全套 CLOB L2 头的反证）+ ToS 条款命中 |
| `03-comment-attachment.md` | 归属实体：`Event` vs `Series` 的判据与 updown 的后果 |
| `04-selfhost-foundation.md` | 自建方向的仓内地基盘点 + 代价清单 |
| `06-reaction-count-dedup-gap.md` | 赞数两种口径的差额量化（宽样本 + 单条最坏 + 首屏顺序影响） |
| `S1b-holder-badge-coverage.md` | 持仓徽章在 series 流上的实际覆盖率 |
| `S2-deleted-comments.md` | 被删评论的读侧表现（无 tombstone / 无孤儿 / `commentCount` 双向漂移） |
| `S3-comment-permalink.md` | 官网评论永链的真实形态与稳定性 |

---

## 背景

详情页要补 Discussion 块（稿 `docs/design-system/mockups/Sigla/pc/prediction-discuss.jsx`），
其中 Comments tab 是主体。立项时有三条路：**只读镜像 Polymarket** / **自建评论系统（D1）** / **混合**（镜像读 + 我们代发写）。

### 🔴 立项直觉「镜像读 + 代发写」是最先死的那条

`02` 把它四层封死：

1. 写端点（`POST /comments` · `DELETE /comments/{id}` · `POST|DELETE /reactions` · `POST /reports`）全在 gamma、
   **全 `withCredentials`、零 `Authorization`**，只认 Polymarket 自家会话 cookie。
2. 签发那个 cookie 的 `/login` 只吃 **Magic DID token**（无从铸造）或 `domain` 硬编码 `"polymarket.com"` 的 SIWE 签名。
3. **带全套 CLOB L2 头打 `POST /comments`，错误一字不变** ⇒ 我们唯一的用户级凭证根本不在被检查集合里。
4. CORS 是**白名单不是反射**（我们的 origin 拿到 `ACAO:*` 且无 `allow-credentials`）⇒ 浏览器直发在拿到凭证前就死。

外加 ToS §4.2 三条命中（开发者豁免只覆盖 on-chain + builder program），服务端中继另撞 ADR-0068/0072/0080/0083 四条。

### 自建为什么也出局

`04` 证实**地基是够的**（`apps/server` 已有三套 D1 + migration 幂等探针 + 受鉴权写端点完整先例 + 真 CF Rate Limiting binding），
但代价清单压过收益：

- ADR-0080 选 D1 的三条前提评论**全不满足**；D4 禁自增 ID / `rowid` / FTS ⇒ ID 与 Load-more 游标要重设计。
- 服务端可验证的身份**只有 Privy DID**（无地址、无邮箱）⇒ 作者标识本身变成一个选型点。
- 义务链：导出/删除模块（runbook「无实现不得上线」，且自助删除是**物理**删除，与稿里的软删冲突）· 审核与举报处置通道（全仓 ADR 零覆盖）·
  **隐私政策 / 用户协议页面**（仓内零 legal 路由——这是收 UGC 前的**非工程**缺口）。
- 冷启动 0 条，且与官网同实体的 95K 条评论流**永久割裂**。
- 🔴 **持仓徽章（稿里的 `2,370 Down`）自建下今天做不出**：无「他人 DID → 地址」路径、零 holders 批量查询、`proxyWallet` 已被 mapper 丢弃。

**混合严格劣于自建**——它继承自建的全部义务，另加两套身份、两套排序、两套去重。不是折中，是两边的坏处相加。

### 三选项的最大分差在一个反直觉的地方

不是「能不能发帖」，而是**持仓徽章 + `Holders only`**：这两样自建做不出，而**上游白送**
（`get_positions=true` 内联 `profile.positions`、`holders_only=true` 是一等参数）。选镜像即免费拿到。

---

## 决策

### D1 · 数据源 = **只读镜像**，单一源 = gamma `GET /comments`，**零写路**

发 / 回 / 赞 / 删 / 举报 / mute **全不做**。

🔴 **这是有意的死角，不是遗漏**：用户在我们这里**看得见别人说话、自己发不了**。
按 ADR-0061 的「省略」分支落地——**composer、`…` 菜单、赞按钮、回复入口整体不渲染，也不外链官网**。
**禁用控件 = 假控件**，比不渲染更坏：它宣称「这里本该能用」。

评论**不设登录门**（全可读），不与 ADR-0067 的 `Enable Trading` 门耦合——没有写路就没有引导要落。

### D2 · 归属实体是**纯结构判据**：`event.series[0]` 有则挂 `Series`，没有就挂 `Event`

与 binary / multi / updown / game / weather 形态**无关**。

- **无 market 级评论流**：运行时只认 `Event` / `Series` / `PerpsAsset`（文档 enum 里的 `market` 是错的，实测 422）。
- 🔴 **两层都有评论时官网只读 series 层、event 层的丢掉不展示**（netanyahu：event 29 条 vs series 2,227 条，页面印 2,227）。
  照本规则镜像会一起丢，**这是后果不是 bug**。判据始终是「有没有 series」而非「哪层多」
  （fed-rate-hike 的 series 只 95 条也照走 Series）。
- 🔴 **updown 切窗评论列表不变**（同一 series parent）。挂错成 event 级的失败形态是
  「updown 评论区**永远空且看起来像正常空态**」——**没有任何红灯**，故实现票必须带这条闸。
- `series[]` 是数组（实测 100 条里 `{1:66, 0:34}`，无 >1）——**别把「至多一个」写成不变量**。

### D3 · 读路进 `apps/server` BFF，**理由是体积不是 CORS**

我们的 origin 从 gamma 拿到 `access-control-allow-origin: *`，**直连本来可行**。进 BFF 的唯一理由是
`reactions[]` **全量内联且关不掉**（6 个猜测参数全被上游静默吞）：
updown Series 的 `Most liked` 首屏实测 **145,980 B gzip 换 6 条评论**（同一实体 Newest 只要 1.6 KB，**90 倍**）。

符合 ADR-0072 的只读聚合 charter 与 ADR-0083 的边界——**评论不是金融状态**，
且我们**不存储任何评论**（D1 零迁移、零表）。

### D4 · 赞数：**显示数与排序序刻意不同源**

- **显示的数 = BFF 按 `proxyWallet` 去重后的 `likeCount`**（只认 `reactionType === "HEART"`），与官网印的数字**逐条一致**。
- **排序仍取服务端 `reactionCount` 序**，候选集**不按去重数重排**。

**要记的 trade-off 是「两者不同源」这一条**，不是「与官网有差」——
数字与官网一致，但 `Most liked` 的**顺序**仍可能与官网不同。这是拿「分页稳定」换来的：
官网那套「每次 Show more 把已加载全部重排」在 offset 分页下顺序不稳定。

去重是**零边际成本**（BFF 为裁体积本就已把全量 `reactions[]` 吃进内存，三种口径的上游流量一个字节不差）。
差额是产品级的（`findings/06`）：宽样本 1132 行 `Σ reactionCount` 比 `Σ 去重` 高 **13.2%**、单条最坏 **25 → 1**、
6 个实体里 4 个首屏顺序变 ⇒ **印 `reactionCount` 会换掉置顶评论**。

⚠️ 两条实测约束：`reactionCount` **可为负**（线上真见 `-1`）且**会小于 `reactions.length`**（1781 行里 20 例）
⇒ 展示数钳 ≥0，**禁写「`reactionCount ≥ 去重数`」这条不变量**。

### D5 · 三 tab 全渲 + `Coming soon`——**对 ADR-0061 的正面辨析，不是违反**

稿里 Discussion 是三 tab（Comments / Top Holders / Activity），后两个的数据源本轮不做。
定案：**三 tab 全渲，后两个点开出一句 `Coming soon`**。

与 D1 砍掉 composer 的差别是判据本身：

| | composer | `Top Holders` / `Activity` tab |
|---|---|---|
| 渲出来后按下去会发生什么 | 看起来该发出去、却发不出去 | 得到一句「还没做」 |
| 性质 | **功能性欺骗** | **信息** |
| 定案 | 省略 | 渲 |

⇒ ADR-0061 的「真或省略、不上假数据」管的是**假数据与假控件**；真控件通向诚实声明不在其射程内。

🔴 **稿里 `Activity` tab 上那颗 live 绿点不渲**——它宣称「这里有实时数据在流」而那个 tab 是空的，
**那一颗才是真的假数据**。

### D6 · 实时接 WS，**独立 socket**

`wss://ws-live-data.polymarket.com`，`topic:"comments"` + `filters:{parentEntityID,parentEntityType}`，匿名可用、
官网靠它完全不轮询（停 3 分钟只发 1 次）。新建 `CommentTransport`。

- 🔴 **不并进 `PolymarketTransport`**（host 与协议全不同）。ADR-0008「唯一 WS 连接」措辞限定 HL，
  本仓已按 ADR-0065 为 Polymarket 开过同型例外。
- 🔴 **也不与 `CryptoPriceTransport` 共 socket**——两者**同 host**，但 ADR-0065 A-9.3 实测的
  「后订替换先订 / 一个 action 两条 subscription 只第一条生效」是**同 topic 两 symbol** 测出来的，**跨 topic 未验**。
  赌错的形态是「**生产静默半瘫、测试全绿**」。省一条连接不值这个赌注；要复用得先补跨 topic 实测，另开票。
- WS 是**文档未成文**端点 ⇒ 恒 120s 轮询作降级、**不接 transport 健康信号**
  （接它要给 transport 加状态出口 + hook 加分支，换来的只是每 2 分钟省一发**必然命中我们 60s 缓存**的请求）。

### D7 · 两个产品常量

- **`COMMENTS_PAGE_LIMIT = 6`**——页大小是**产品常量不是调用方旋钮**，端点**不认 `limit` 参数**（少一维缓存键）。
- **`COMMENTS_CACHE_SECONDS = 60`**（L2 `edgeCache` 60s + SWR 120，L1 `gammaClient` 同 60s）。
  🔴 **L2 TTL 不准小于 L1**：小了不会更新鲜——那一发 subrequest 命中的还是 L1 里同一份副本，只多花 Worker CPU。
  上游自己还有 `max-age=90` 的 CF 边缘缓存 ⇒ **新鲜度地板本就不在我们手里，新评论的时效由 D6 的 WS 兜、不由缩 TTL 兜**。

---

## 有能力做、但选择不做（不写下来就会被将来的人当成遗漏补回来）

### N1 · 评论永链

`S3` 实测官网 `?commentId=<id>` 是**真永链**：换渲染形态成单线程聚焦视图（走 `/comments/{id}` 按 id 直取），
**深 offset 完全免疫**（16 个月前、offset≈4000 的老评论秒出）、回复也有自己的永链、规范长链**零追踪参数**。
我们**已握全部原料**，一行字符串拼接即可，零新增请求。

**仍然不做**，理由是外链口径不是技术不能：它指向 polymarket.com，与 D1 的「不外链官网」冲突；
而自建版永链我们**做不出**（只握 offset 分页的首屏若干条，深处定位不到 = 那才是真假功能）。
`…` 菜单已整个省略，为唯一一项 Copy link 复活一套浮层不划算。

### N2 · updown 面的持仓徽章与 `Holders only`

`S1b` 实测：updown 5m series 流 454 行里带仓 5 条（1.1%）、**命中当前 live 窗 0 条（0.0%）**；
对照 netanyahu series 11.7%。⇒ **updown 上这两样实际恒空**。

**仍然全面一致接线、不按面分档**：① 官网同款作用域 ⇒ 行为平价；
② 按面分档要新增一条「哪些面有徽章」的规则，而它的判据是**会随上游流量漂移的实测值**，写死当天就在过期路上；
③ 体积代价实测可忽略。

⚠️ 顺带订正一条二手结论：上游 `positions` **已按 parent entity 子树收窄**
（netanyahu 20 条带仓评论的 token 去重后全属同一 event）⇒「映射只覆盖当前 event」在**数据侧不构成损失**；
updown 徽章不出的真因是**5m 窗上几乎没人边持仓边说话**。

---

## 复议触发条件（本 ADR 不是永久否决）

**自建 / 混合**在**四条同时成立**时复议：

1. 产品要**自有社区**（不再满足于镜像别人的对话）；
2. 有 **legal 页**（隐私政策 + 用户协议）；
3. 有**用户数据导出 / 删除模块**；
4. 服务端**能验证到地址**（今天只验得到 Privy DID）。

届时**另立 wayfinder map**，不是本 map 的续——因为随自建一起回来的还有内容审核、举报处置、管理员边界、
新 rate-limit binding、作者标识选型，那是一个新的问题空间。

---

## 已知代价（必须写下来，否则将来只看到好处）

1. **看得见、发不了**（D1）——本 ADR 最大的一条，且**无法靠 UI 缓解**。
2. **`Most liked` 顺序可能与官网不同**（D4）；`commentCount` 徽章与列表条数**双向漂移**
   （`S2` 14 抽样：6 正 6 负 2 零；极端例 `count=127` 而一条都拉不到）——官网自己也照印，行为平价。
3. **updown 上徽章与 `Holders only` 恒空**（N2）。
4. **展示名与官网可见不一致**：我们的兜底链走 `pseudonym`（`Beneficial-Act`），官网跳过它直接截地址
   （`Saucewalker22 - 10714`）。按上游字段语义用、不按形态猜。
5. **offset 分页的漏项不可修**：上游无游标、无 `created_before`（6 个猜测参数全被静默吞）⇒
   翻页期间上游插入新评论必然挤掉边界项。按 id 去重能消掉**重复**，**消不掉漏项**——别装作解决了。
6. **WS 是文档未成文端点**，随时可断（D6 的轮询降级是为它准备的）。

## 后果

- `contexts/prediction`：加评论读模型 + 两个投影 + `CommentTransport` + hook；`GammaEventDto.series[]` 补 `{id, commentCount}`
  一路到 `PredictionEvent` **并进两个详情投影**（Discussion 挂在只吃投影的 body 内，见 PRD R4）。
- `apps/server`：加一个只读端点，复用 `publicRead` 守卫链。**零 D1 迁移、零表**。
- `apps/web`：详情页加 Discussion 块（三 tab 壳 + Comments 内容）。
- `apps/mobile`：**零**——该壳目前没有任何 prediction 面。
- **Top Holders / Activity 两 tab 的实现**另立票；本 ADR 只保证壳结构能容它们（换掉 D5 的占位面即可，零重构）。
