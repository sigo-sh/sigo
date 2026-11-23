# Sigla localization

Sigla 是面向交易、资产与预测市场的金融产品。译文首要目标是准确表达用户将执行的动作、资产身份、权限边界和资金风险；简短不能以牺牲语义为代价。

## 单一事实源

- 支持 locale：`packages/i18n-locales/src/index.ts`
- 文案（两壳唯一翻译源，ADR-0332）：`packages/i18n-catalog/locales/{locale}/messages.po`。翻译、回填、审校、质量闸、landing pack 只读写这一份。
- 两壳运行时 catalog 是生成物，**不手改**：`apps/web/src/locales/lingui/…`、`apps/mobile/src/platform/i18n/locales/…` 由 `pnpm i18n:split` 按 `#:` 引用行拆出（`apps/web/**` 进 web、`apps/mobile/**` 进 mobile、`contexts/**` / `packages/**` 两边都进）。改源码或译文后跑 `pnpm i18n:extract`（extract + split），`pnpm i18n:check` 卡漂移与手改。
- 跨语言术语：`glossary.csv`
- 语言风格：`style-guides.md`
- 审校状态：`review-status.json`
- 故意留英文 / 故意留空的条目与各批译文来源：`untranslated.md`

语言 endonym 永不翻译。Token ticker、链名、协议名、钱包地址、交易对和用户生成内容默认保持原值。

## 文案规则

1. 使用 sentence case；保留正式缩写 `PnL`、`TP/SL`、`TWAP`、`APR`、`TVL`。
2. 按真实动作写 CTA：`Market close`、`Approve tokens for trading`。不得用实现说明、假交互或“安全”“保证到账”等绝对承诺。
3. `pUSD` 与 `USDC` 是不同资产，永不互换。Prediction resolution 使用“可赎回”，不得暗示自动付款。
4. Builder fee 按 eligible fills / filled notional 描述；API wallet 权限不得缩写成“只能下单”。
5. `Close`、`Market`、`Size` 等同形异义词依赖 `msgctxt`，译者不得跨 context 机械复用。两壳共用一份源，同一英文在不同语义下必须在调用点带语义 context（`order-status`、`dialog-action`……，不取壳名）；两壳不同功能面共用的短 msgid（≤ 2 词）缺 context 由 `scripts/i18n-po-duplicates.mjs` 拦（存量 baseline）。
6. 变量、ICU plural/select、单位与标点必须原样保全；不要在译文中拼接无法变序的句子碎片。

## 选词判据：留英文还是照译

新填一条译文（尤其是技术 / 金融指标名）时，先判「这个词在**该语言自己的语域**里怎么说」，**不要套全局一刀切**——既没有「一律本地化」也没有「技术词一律留英文」。同一个 msgid 在不同 locale 上得出不同结论是正常结果，不是不一致。

**三种合法读数**，按证据方向落：

| 读数 | 触发条件 | 做法 |
| --- | --- | --- |
| **留英文（正面证据）** | 该语言的规范 / 惯例**明确要求**保留英文技术词，且 catalog 已成规模地这么做 | 填英文原词，把规范原文与 catalog 统计写进票 |
| **照译（有实证）** | 该语言自己的 IT / SLA / 金融语域里，目标词**确实被用作**这个概念的名字（最好带上量纲，如「按 % 计」） | 填该词，引证来源 |
| **退回英文（证据不足）** | 词义对、语法通，但找不到该语言把它用作这个概念名字的实证 | **不硬填**，留英文原词或留空并写进票，注明缺的是哪一类证据 |

判据落在**证据**上，不在语感上：语法通顺 + 词义接近 ≠ 有据。造词的代价由用户承担，且事后没人能从 catalog 里看出那是猜的。

### 两条易踩空的前提

1. **邻近语言的旁证不算数。** id-ID 的材料证明不了 ms-MY，pt-BR 证明不了 pt-PT，es-ES 证明不了 es-LA。要的是**目标 locale 自己**语域里的用法。
2. **`reviews/<locale>.md` 的术语基线表是「有行即约束」，不是完备术语表。** 表里有那一行就照它填（那是硬约束）；**表里没有 ≠ 可以自由发挥**——它只说明这条没被登记过，不构成对你所选词的任何支持。同理 `glossary.csv` 只登记跨语言不可译项，`style-guides.md` 只管语气与标点。这三处都查不到时，证据要去该语言的官方 / 权威来源找（国家语言机构术语库、该语言维基的对应条目、该语言写的 SLA / 行业文档、成熟产品的本地化 style guide），**而不是降低标准就地填一个**。

### 本轮样本：`Uptime`（SIGLA-536）

同一个 msgid、同一个语义（验证人在线率，列值是 `99.87%` 这种百分比），17 个 locale 得出三种结论：

| locale | 结论 | 证据 |
| --- | --- | --- |
| `fil-PH` | 留英文 `Uptime` | 正面证据：`reviews/fil-PH.md` 术语基线逐条钉英文原词并写明 "reject forced or obscure Tagalog translations"；catalog 17.6 % 已译条目与英文逐字相同且集中在技术指标名；Mozilla tl style guide 逐字 "DO NOT translate technical terms" |
| `de-DE` `es-LA` `pt-PT` `ru-RU` `id-ID` | 照译（`Verfügbarkeit` / `Disponibilidad` / `Disponibilidade` / `Доступность` / `Ketersediaan`） | 该语言 IT·SLA 语域直接实证：de.wikipedia 定义 Verfügbarkeit 为「Dauer der Uptime pro Zeiteinheit」并按 % 计；pt 有逐字百分比公式；ru 权威材料写明「доступность, она же аптайм… выражается в процентах」；id 写作「tingkat ketersediaan layanan (uptime)」 |
| `ms-MY` | 退回英文 `Uptime` | 证据不足：DBP 术语库的 `availability`→`ketersediaan` 只在**物理**领域、无 IT 条目；政府 ICT 文件里的 `ketersediaan` 是 CIA 三性的可用性义而非百分比指标名；能找到的「ketersediaan + uptime %」材料多为**印尼语**来源（踩前提 1） |

注意 `ms-MY` 退回英文**不是**因为马来语不译通用指标名——同一份 catalog 里 `Fee`→`Yuran`、`Size`→`Saiz`、`Performance`→`Prestasi` 都照译。差别只在缺马来语自己的 IT 语域证据。**写票时要把这一点讲明**，否则后来者会把它读成漏译并「顺手补上」。

同批各 locale 的逐条判定与来源见 SIGLA-536 的收尾 comment；这些结论均为仓库级判断，**不等于母语签字**（`review-status.json` 仍是各自的既有状态）。

## 译文质量闸（`pnpm i18n:target-quality`）

闸覆盖**全部 17 个 locale**，不是抽查（SIGLA-532）。CI 那一步**刻意不传 locale 参数**：清单由闸
自己从 `packages/i18n-locales/src/index.ts` 的 `LOCALES` 派生。

> 🔴 别把 workflow 改回手写 locale 列表。改回去就等于把没列上的语言重新放生：SIGLA-532 之前
> 这行写死 `zh-CN zh-TW`，`FORBIDDEN_TERMS_BY_LOCALE['id-ID']` 里逐字写着的 `pesanan` 被 id-ID
> catalog 违反了 6 条而闸从没报过；SIGLA-526 一票在 12 个 locale 里修出的 141 条错译，根因就是
> 这一行参数。

`en-US` 也在覆盖内。它是源 catalog，没有目标语言术语规则，但同样要过 ICU 语法、占位符与富文本
标签比对、品牌词保全和 SEO 文案穷尽——这些约束对源串一样成立。

### 过渡期：CI 跑的是棘轮（SIG-164）

全量闸当前有约 10 万项存量欠账（各 locale 缺译为主），还没接回 CI。补齐之前 CI 跑
`pnpm i18n:target-quality:ratchet`：红项按 (locale, 类别) 计数，与入库的
`scripts/i18n-target-quality-baseline.json` 比，**任一格变多即红**——欠账只许降不许升。

- 新加 / 改动英文文案时，同一提交里给全部 target locale 补上译文（AI 初稿 + glossary，状态仍是
  `draft`）；否则该 locale 的 `missing-translation` 格变多，棘轮红。
- 补译让计数下降后，跑 `pnpm i18n:target-quality:update-baseline` 收紧 baseline 一并提交。它只降不升，
  不要手改 baseline 抬高上限。
- 欠账清零后，全量闸挪进 CI、棘轮与 baseline 删除（SIG-164）。

### 加一门语言时要做的事

1. 按 ADR-0094 只改 `packages/i18n-locales/src/index.ts`（唯一支持清单）。
2. 建 `scripts/i18n-target-quality-<locale 小写>-rules.mjs`，导出 `RULES`，并登记进
   `scripts/i18n-target-quality-locale-rules.mjs`。规则形状与各字段语义写在那个文件顶部。
3. 在 `docs/localization/reviews/<locale>.md` 写 terminology baseline —— 规则模块里的每条禁词
   / 术语配对都要能追溯到那张表。

第 2 步**忘不掉**：清单里出现没有规则模块的 locale 时，`pnpm i18n:target-quality` 与
`pnpm i18n:target-quality:fixtures` 都会直接报「没有规则模块」，不会安静放行。

### 闸自己的红绿环

`pnpm i18n:target-quality:fixtures` 在临时目录搭坏样本树跑闸（`SIGLA_I18N_QUALITY_ROOT` 换根，
不碰真 catalog），逐条证明它**会**红：

- 三类豁免（landing 专属文案 / `DO_NOT_TRANSLATE_MSGIDS` / 规则级 `exceptSources`）各有坏样本；
- **逐 locale 的捕获率环**：每个 target locale 都拿它自己的 `ambiguousCopy` 与禁词表造一条违规
  译文，断言闸对**那个** locale 报红，同时用填对值的干净样本做对照。没有这一环，「CI 参数写对
  没有」只能靠人读 YAML——闸对某个 locale 静默失效与该 locale 合规，退出码都是 0。

自检在 workflow 里**排在内容闸之前**：GitHub Actions 首个失败 step 就中止 job，排后面的话内容闸
一红，「闸本身还灵不灵」就再没人回答。

## 仓库内流程

1. 修订并验证英文源，运行两壳 extract。
2. 根据 glossary/style guide 生成 AI 初稿，状态仍为 `draft`。
3. AI 必须逐条对照英文源复核语义，并重点审查交易动作、资产、权限、费用、资金移动和风险文案；完成修订、机器闸与代表性视觉复核后才可标为 `ai-reviewed`。`ai-reviewed` 只表示仓库级 AI 验收，不等于母语签字。
4. 英文源冻结先过 catalog、提取漂移、源语言和裸字面量检查；目标 locale 在标记 `release-ready` 前再运行 compile、placeholder/ICU、覆盖率、术语和 SEO 穷尽检查。
5. 在真实桌面/窄屏 Web 与 iOS simulator 检查截断、换行、RTL 风险和关键资金旅程。
6. 母语金融审校者在 `review-status.json` 留下 reviewer、commit 与日期后，才可标为 `native-reviewed`；是否 `release-ready` 是独立的发布决策。

源 msgid 改变即视为新文案；旧 msgstr 只能作为参考，不能自动继承审校状态。

`pnpm i18n:seed-zh-tw` 把尚为空白的繁中条目从简中译文转换为台湾字形与惯用词，并统一台湾交易产品术语，产物仍是 `draft`。它用于减少重复录入，不改变“英文源是唯一语义基准”的规则；金融术语、资金动作和权限文案必须再对照英文、glossary 与 style guide 审校。

## msgctxt 词汇表（两壳共用）

`msgctxt` 用来拆「同一 msgid 在同一壳内横跨两义」的条目——catalog 只能给一个 key 一条译文，不拆就必有一处渲染成错的文案（SIGLA-530）。三条约定：

1. **只拆真撞的**：动手前先枚举该裸 entry 的全部 `#:` 引用并逐个读源码确认语义；只有一种语义就别挂 `msgctxt`。
2. **两壳同一语义用同一个 `msgctxt` 字符串**：例如订单类型两壳都用 `order-type`，不得一边 `order-type` 一边 `order-price`。反过来，某个 msgid 只在一个壳里撞，就只在那个壳挂——下表按壳分行列出各自实际登记了哪些 msgid。
3. **补 `msgctxt` = 换 catalog key**（key 是 `(msgctxt, msgid)` 二元组），旧 key 的译文不会自动迁移。新拆的 key 必须在同一次改动里把 17 个 locale 的译文补齐：语义对的那一侧直接搬旧值，语义错的那一侧按该 locale 的 `reviews/<locale>.md` 与 `glossary.csv` 重填，**不允许留空**。

下表是当前实际登记的 context（`msgctxt` 一律 kebab-case；带空格的两条是历史遗留，新增不要仿照）。表内条目只是「已在用」，不都是规则 1 的样板——例如 web `order-type/Limit` 与裸 `Limit` 在 17 个 locale 逐字相同（同义、并未真撞），web `order-type/Chase` 还有 14 个 locale 空串未译（归「补空串」票）；新拆一律按上面三条走。

| msgctxt | 壳 | msgid |
| --- | --- | --- |
| `bottom-navigation` | mobile | `Earn`, `Portfolio` |
| `brand-initial` | web | `B` |
| `dialog-action` | web | `Close` |
| `leaderboard-window` | web | `24h`, `30D`, `7D`, `All-time` |
| `order-book` | mobile | `Average price`, `Done`, `Order book`, `Price`, `Size`, `Size unit`, `Total size` |
| `order-confirmation-type` | web | `Stop Limit @ {0}`, `Stop Market` |
| `order-price` | mobile | `Best` |
| `order-quantity` | web | `Size` |
| `order-type` | web | `Chase`, `Limit`, `Market` |
| `order-type` | mobile | `Market` |
| `position-current-value` | web | `Value` |
| `prediction-market-column` | web | `Market` |
| `prediction-market-filter` | web | `Market` |
| `prediction-pusd-balance` | web | `Balance` |
| `risk-scale` | mobile | `Lower` |
| `sports moneyline outcome` | web | `Draw` |
| `sports odds column` | web | `Moneyline`, `Spread`, `Total` |
| `trading-pair-column` | web | `Market` |
| `validator-uptime` | web | `Uptime` |
| `vault-account-value` | web | `Value` |
| `vault-deposit-capacity` | web | `Closed`, `Open` |
| `vault-depositor-position` | web | `Position` |

裸 `Market`（无 `msgctxt`）在两壳都固定是**市场 / 交易对**语义；订单类型一律走 `order-type`。
