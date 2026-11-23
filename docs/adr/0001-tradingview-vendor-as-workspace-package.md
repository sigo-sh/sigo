---
status: accepted
date: 2026-05-29
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0001: TradingView Charting Library 作为 monorepo workspace 包托管

- 状态：Accepted（**部分 superseded**：本文正文对 bundles 托管的描述——`https://s3.sigla.pro/chart_library/`、`window.ENV.S3_URL`——已随 [ADR-0064](./0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md) 退役 docker/S3、CF 同源托管而失效；「TradingView 作为 workspace 包」这个核心决策不变。正文保留为当时的事实陈述，不改。）
- 日期：2026-05-29
- 决策者：perpetuals UI / frontend infra

## 背景

旧架构下长期把 TradingView Charting Library（封闭商业 vendor）的资源散布在多个位置：

- shell 的 ESM 入口在 `apps/web/src/modules/perpetuals/components/tradingview/lib/charting_library.esm.js`（**v24.004**，2023-04 build）
- 历史多版本 fallback 在 `apps/web/src/assets/js/tradingview/tv_lib/{v16,v18,v19,v20}/`（其中 v16 是 `createWidget.js` 的运行时 fallback，但实际从未被命中；v18/v19/v20 完全 dead code）
- bundles 部署到 `https://s3.sigla.pro/chart_library/`（生产）或 `/chart_library/`（dev）经 `window.ENV.S3_URL` 拼接

这套结构存在三个硬伤：

1. **shell 与 bundles 物理分离**：升级 vendor 时需要同时更新 src 中的 shell 和 S3 上的 bundles。两者各自有 vendor 自带 content hash，shell 里硬编码引用 bundles 的具体文件名，**任何不同步都会让生产 chart 404**。
2. **可审计性差**："线上跑的 TV 版本是什么"没有单一权威答案——src 的 shell 自报一个 build，S3 上的 bundles 是另一个 build，必须 cross-check。
3. **多版本垃圾代码堆积**：`tv_lib/v16-v20` 没有任何引用方但仍在仓库内，体积不小并造成升级心智负担。

触发改造：在准备 vendor 升级到 v30.2.0 时，发现 `apps/web/public/chart_library/`（v30）和 `apps/web/src/.../lib/charting_library.esm.js`（v24）同时存在于仓库，**且 hash 不自洽**——再次印证物理分离架构的不可持续。

## 决策

把 TradingView Charting Library 抽离为独立 workspace 包 `@sigla/charting-library`：

```
packages/charting-library/
├── package.json         # name: @sigla/charting-library, version: 1.0.0
├── vendor/
│   ├── v24/             # 当前生效的 vendor drop（shell + bundles + d.ts 不可分割）
│   └── v30/             # 已落仓但未引用，留给后续 vendor upgrade PR
├── src/
│   ├── index.ts         # 公共 API：export { widget } + CHARTING_LIBRARY_PATH 常量
│   └── runtime-assets   # 给 rsbuild output.copy 的拷贝模式
└── scripts/
    └── verify-integrity.mjs  # build-time 校验 shell↔bundles 自洽 + vendor description
```

应用侧：

- `apps/web` 加 `"@sigla/charting-library": "workspace:*"` 依赖
- `useTradingViewLifecycle.ts` 改为 `import { widget } from "@sigla/charting-library"`
- `config/index.ts` 的 `libraryPath` 改用包导出的 `CHARTING_LIBRARY_PATH = "/chart_library/"`（同源，不再走 `window.ENV.S3_URL`）
- `rsbuild.config.js` 通过 `output.copy: STATIC_COPY_PATTERNS` 把 vendor 目录拷到 `dist/chart_library/`
- `prebuild` 钩子调用 `pnpm -F @sigla/charting-library run verify`
- 删除 `S3_URL` env、`tv_lib/v16-v20/`、旧 `lib/charting_library.esm.js`、`createWidget.js` 内的 v16 LocalWidget fallback

vendor 升级流程标准化（详见包 README）：整目录替换 + 改 3 处常量 + 重跑 verify。

## 备选方案

下列方案均被否决，原因如下：

| 方案 | 否决理由 |
|---|---|
| A. shell 留在 src/lib，bundles 留在 public | 物理分离仍在；vendor 升级是两步操作可错配 |
| B. 整目录放 `public/` + dynamic import `webpackIgnore` | TS 类型需手写 `declare module` 拼接；import 语义靠注释魔法；bundle analyzer 看不到 vendor 体积 |
| B'. 整目录放 `src/vendor/` + CopyPlugin | 已具备直接 import 与类型自动生效，但缺乏 package boundary、版本号、CODEOWNERS 路由、跨 app 复用能力 |
| C. 用 `<script>` 标签 + `window.TradingView` | 失去 TS 类型；与 React.lazy / chunk split 整合差 |

## 后果

### 正面

- **vendor 升级原子化**：替换 `vendor/<version>/` 整目录、改 3 处常量、bump 包 version。无可错配的多步骤。
- **可审计单一真源**：`packages/charting-library/vendor/<version>/package.json.description` 是"线上跑的 TV build"的唯一权威答案，被 `verify-integrity.mjs` 钉死。
- **同源加载**：彻底脱离 `S3_URL` CDN 依赖，所有环境从 `/chart_library/` 加载 bundles，简化 CSP 策略与缓存配置。
- **抽象壁**：应用代码 `import { widget } from "@sigla/charting-library"`，对 vendor 是 TradingView 无感。未来切 vendor（不太可能但是个 option）只动包内部。
- **未来平迁到 TV 私有 NPM 包零成本**：如果拿到 TradingView 付费 NPM token，把 `vendor/` 替换为 `dependencies: { "@tradingview/charting_library": "30.2.0" }`，公共 API 不变。

### 负面

- **vendor 目录在仓库中**：~10MB 静态资源被 git tracked。已被业内主流交易所（Binance/Bybit/OKX/dYdX）证明可接受的成本。
- **过渡期 v24/v30 双 vendor 共存**：仓库临时多承担 ~10MB，由后续 vendor upgrade PR 删除 v24 后回收。
- **升级 vendor 时需手动更新 `verify-integrity.mjs` 中的 `EXPECTED_DESCRIPTIONS`**：刻意要求人为确认 vendor build 字符串，防止"错版本悄悄进仓"。

## 推进序列

本 ADR 落地需要两个独立 PR：

1. **PR-1（本 PR）**：纯结构重构。包就位、应用切引用、vendor 留在 v24。生产行为字节等价。
2. **PR-2（后续）**：vendor swap v24 → v30。无应用层代码改动，只在包内换 `from "../vendor/v24"` 到 `from "../vendor/v30"`，删 v24，bump 包到 `2.0.0`。

两个 PR 失败模式正交，事故响应可二分定位。

## 参考

- 包 README：[`packages/charting-library/README.md`](../../packages/charting-library/README.md)
