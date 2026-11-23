---
name: sigla-pages
description: 把本地单文件 HTML（验证 / dogfood / parity 报告、test-evidence 页、spike 结论页、对比图等）发布到 Sigla Pages（pages.sigla.pro）拿分享链接；也能给已发布的页更新版本、列出、删除。当大佬要「发个链接」「分享这个 html」「把报告挂出去」「贴到 Multica 票里给人看」，或给出 `pages.sigla.pro/p/...` 链接要更新 / 删除时用。
---

# Sigla Pages

把本地 `.html` 发成一个 **Page**，拿到公开的 **Share Link**：**任何拿到链接的人免登录可看**。往已有 Page 再发一次 = 新增一个 **Version**，Share Link 不变、永远显示最新版，旧版可从页面上的版本选择器回看。

- API base：`https://pages.sigla.pro/api`
- Token（故意硬编码，只拦发布，不护读）：`db649fcea7bb8d31ce3b15b931c9e0858f0bceaa9d96fbb1`
- Body 是原始 HTML 文件，**上限 10MB**，**只认单文件**：图片 / CSS / JS 要么内联，要么走绝对 URL。
- 页面跑在 sandbox 的 opaque origin 里：`localStorage` / `sessionStorage` / IndexedDB / cookie **全不可用**。HTML 依赖这些时先跟大佬说。

## 🔴 发布前三查（Sigla 专属）

**1. 敏感信息 —— 链接即公开。** 仓库是 private，但 Page 不是。发之前扫一遍内容，命中任一项就停下问大佬：

- `.env` 内容、Builder secret、API key、Privy / 钱包 token、私钥 / 助记词
- 带登录态的截图里露出的钱包地址、余额、仓位（testnet 一般无所谓，**mainnet 必问**）
- 未公开的产品规划、PRD 原文（`.scratch/` 下的东西默认算内部资料）

```bash
grep -n -i -E 'secret|api[_-]?key|private[_-]?key|mnemonic|bearer |0x[0-9a-f]{64}' "$FILE" | head
```

**2. 相对路径会全挂。** Sigla 的报告习惯引用本地文件，发布后只剩一个 HTML：

- `verify` / `dogfood` / `sigla-browser` 截图落在 scratchpad 绝对路径 —— `<img src="/private/tmp/...">` 发出去是裂图。**截图转 base64 data URI 内联**再发（注意体积，PNG 多了很快过 10MB；可先转 JPEG/WebP 压一下）。
- `.test-evidence/<suite>/index.html` 的「Allure details」链接指向同目录的 `allure-report/index.html#...` —— 发布后点不开。要么告诉大佬这些链接失效，要么把 Allure 报告单独发一个 Page。

**3. 体积。** 实测 `.test-evidence/mobile/allure-report/index.html` ≈ 16MB，**超限发不了**；`.test-evidence/kernel/index.html` ≈ 7.9MB，能发但贴边。先 `wc -c "$FILE"`，超 10MB 直接告诉大佬，别硬发等 413。

## 发布新 Page

```bash
curl -sS -X POST "https://pages.sigla.pro/api/pages?filename=$(basename "$FILE")" \
  -H "Authorization: Bearer db649fcea7bb8d31ce3b15b931c9e0858f0bceaa9d96fbb1" \
  -H "Content-Type: text/html" \
  --data-binary @"$FILE"
```

返回 `{"id","slug","title","version","url","rawUrl"}`。给大佬 `url`（Share Link），**本会话内记住 `id`**。

标题取 HTML 的 `<title>`，没有则取文件名。`index.html` 这种文件名没区分度——test-evidence 页之类请显式带 `&title=<url 编码的标题>`（如 `Kernel evidence 2026-10-24 @<短 sha>`）。

## 给已有 Page 发新 Version

以下情况走这条，**不要新建 Page**：

- 本会话已经发过同一个文件（复用拿到的 `id`）；
- 大佬给了 Share Link（`https://pages.sigla.pro/p/<id>/...`）要求更新。

拿不准是更新还是新建，问。

```bash
curl -sS -X POST "https://pages.sigla.pro/api/pages/$ID/versions?filename=$(basename "$FILE")" \
  -H "Authorization: Bearer db649fcea7bb8d31ce3b15b931c9e0858f0bceaa9d96fbb1" \
  -H "Content-Type: text/html" \
  --data-binary @"$FILE"
```

Share Link 末段（slug）只是装饰，只有 `id` 有意义。

## 列出 Page

```bash
curl -sS "https://pages.sigla.pro/api/pages" \
  -H "Authorization: Bearer db649fcea7bb8d31ce3b15b931c9e0858f0bceaa9d96fbb1"
```

## 删除 Page

删 Page 连带所有 Version，Share Link 立刻失效，**不可恢复**：先跟大佬确认，报出页面标题；若链接已贴进 Multica 票（或 Linear 冻结存档的旧票），提醒那边会变死链。

```bash
curl -sS -X DELETE "https://pages.sigla.pro/api/pages/$ID" \
  -H "Authorization: Bearer db649fcea7bb8d31ce3b15b931c9e0858f0bceaa9d96fbb1" \
  -w '%{http_code}\n'
```

`204` = 已删，`404` = 无此 Page。

## 贴进 Multica 票

报告给票做证据时，Share Link 写进 comment 即可（`multica issue comment add SIG-<n> --content-file <path>`，见 [`issue-tracker.md`](../../../docs/agents/issue-tracker.md)「常用操作」）。同一张票迭代验证就**发新 Version 而不是新 Page**，票里的链接不用改。
