---
status: accepted
date: 2026-10-04
supersedes: []
amends:
  - 0029-outcome-slug-url-and-active-store
superseded_by: []
amended_by: []
codified_in: []
---

# OutcomeSlug 与官方客户端逐字一致（取代 ADR-0029 的 slug 格式）

Status: accepted（2026-10-04，SIGLA-977）。取代 [ADR-0029](./0029-outcome-slug-url-and-active-store.md) 的 §1（URL 格式）、§2 的识别与解析部分；ADR-0029 §3「active store 以 slug 为 key」照旧。

## 背景

ADR-0029 声称「与 HL 官方 UI 一致」，实际是 Sigla 自有格式 `{question}-{slot}-yes`，后来又为 side 1 和 standalone 加了 `-side-1` / `-{outcomeId}-side-{0|1}` 后缀。官方 slug 形如 `btc-above-84888-yes-oct-05-0600`、`out:federal-reserves-...-rate-decision-no-change-yes`，两边链接互贴都打不开。

HL 文档不定义 slug（它是前端路由，不是协议）。SIGLA-970 spike 把官方前端 bundle（2026-10-04，`config-DWzED1yW.js`）的 slug 算法逐行移植，并在 mainnet 上逐个打开「模板 × venue × side」各一例共 62 例验证原样落地：`.scratch/outcomes-hl-parity/FINDINGS.md` §1。

## 决策

1. **生成规则逐字照搬官方**（FINDINGS §1.1–1.2）：
   ```
   body = `${outcomeSlug}-${sideSlug}`
     question 的 named outcome → `${questionSlug}-${body}`
     standalone Recurring priceBinary → `${body}-${mon-dd-hhmm}`
   slug = venue ? `${norm(venue)}:${norm(body)}` : norm(body)
   norm = 小写 → 删除 [^a-z0-9\s-] → 空白成 - → 合并 - → 去首尾 -
   ```
   带 venue 的模板市场按模板 `name` / `sideNames` 代入 keyword（dateTime 恒 UTC + 字面 ` UTC`）；Recurring 用 `{underlying} above {targetPrice}` / `{underlying} price range {mon-dd-hhmm}`；其余用 wire 原名与 `sideSpecs[].name`。
2. **slug 在 ACL 生成、随读模型发布**：`OutcomeInfoRepository` 手里同时有 wire 原文、question 归属与 `outcomeTemplates`，按 `domain/outcomeSlug.ts` 的纯函数算出每个 slot 两侧的 slug，挂在 `OutcomeSlot.sideSlugs`（下标 = binary side）。卡片、选择器、解析都只读这个字段，不再从展示名拼。wire 不足以建 slug（Recurring 字段不全）时缺省，该 side 不可经 URL 进入。
3. **数字不按 locale 分组**：官方用 viewer locale 的 `Intl.NumberFormat`，fr-FR 下千分位窄空格被归一成 `-`，同一市场的 slug 随浏览器语言变化（官方缺陷，FINDINGS §1.4）。Sigla 固定为去分组符的纯数字，等价于 en-US 结果。
4. **识别**（`isOutcomeSlug`，同步派发用）：不含 `/`、不以 `#` / `+` / `@` 开头、归一后 body（`:` 之后）含 `-`。perp 与 HIP-3 coin 不含 `-`，不误判。
5. **解析**：输入先按官方 `aO` 归一（`:` 前后各 `norm` 一次），在全部 side（含多档 question 的 side 1）里精确匹配。撞名时与官方同策略：outcome id 大者胜。命中后若 URL 不是规范 slug，web 壳 replace 成规范 slug。
6. **解析不到回列表**：已下架、旧格式、fallback outcome 等 slug 在 universe 就绪后 replace 到 `/outcomes`（官方是回默认市场 HYPE；Sigla 取产品要求，回 Outcomes 列表）。
7. **不留兼容别名**：旧格式 `...-yes` / `...-side-1` 一律按「解析不到」处理。

## 考虑过的替代

- **保留自有格式，另加官方格式别名**：两套规则长期并存，生成侧仍与官方不同，Sigla 链接贴不回官方。否决。
- **slug 在 domain 从展示读模型现拼**：展示名已按本地时区和千分位渲染、模板名已人类化，信息丢失，拼不回官方原文。否决，改为 ACL 用 wire 原文生成。
- **照抄官方的 locale 分组**：让同一链接因浏览器语言不同而失效。否决。
- **定义冲突消解（如附 outcome id）**：会偏离官方原文，违背互贴目标。改为与官方同一「id 大者胜」策略；2026-10-04 夹具可交易 side 零冲突。

## 后果

- 2026-10-04 mainnet 夹具全部可交易 side 的 slug 与官方算法移植逐条一致；官方实测落地的 50 个非 fallback slug 都能精确还原 coin（`OutcomeInfoRepository.slug.test.ts`）。
- question 的 fallback outcome 在官方也只能靠 raw coin 进入（同 venue 共用 `<venue>:template-fallback-yes|no`），Sigla 不把 fallback 列为可交易 side，这类链接回列表。
- **这是对官方客户端行为的观察，不是协议不变量。** 官方改版时以 bundle 复核（FINDINGS 记有 bundle 文件名），只改 `domain/outcomeSlug.ts` 一处。
- `outcomeSlug` / `outcomeSideFromSlug` / `useOutcomeCoinFromSlug` 删除；模板读模型的 `sideNames` 改为 `role`（解析 `questionOutcome.parent` 需要）。
