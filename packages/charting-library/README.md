# @sigla/charting-library

Sigla 的 TradingView Charting Library vendor 适配层。把 TradingView 的 shell + bundles 当作**封闭的 vendor drop**整体托管，并向 Web / Mobile 发布稳定的 widget 与 candle datafeed interface。

> 上游 vendor 是 TradingView 商业 Charting Library，私有渠道获取。**不要修改 `vendor/` 内任何文件**——升级 = 整目录替换。

## 当前状态

| 槽位          | 版本                    | 作用                                                    |
| ------------- | ----------------------- | ------------------------------------------------------- |
| `vendor/v27/` | CL v27.004 (2024-04-17) | **生效**——`src/index.ts` 与 CopyPlugin 模式均指向此版本 |

历史版本变更见 [`CHANGELOG.md`](./CHANGELOG.md)。

## 公共 API

```ts
import { CHARTING_LIBRARY_PATH, widget } from "@sigla/charting-library";

new widget({
  library_path: CHARTING_LIBRARY_PATH, // "/chart_library/"，同源静态目录
  // ... 其他 widget 选项
});
```

类型从 vendor 自带 `charting_library.d.ts` 透传，应用侧可直接 `import type { ChartingLibraryWidgetOptions } from "@sigla/charting-library"`。

React-free candle adapter 走独立子门；壳注入自己的 `CandleFeed` 与 symbol metadata：

```ts
import { createCandleDatafeed } from "@sigla/charting-library/datafeed";
```

## 静态资源拷贝（应用侧 build 配置）

应用 `rsbuild.config.js` 通过 `output.copy` 接入：

```js
const { STATIC_COPY_PATTERNS } = require("@sigla/charting-library/runtime-assets");

output: {
  copy: STATIC_COPY_PATTERNS,
},
```

`STATIC_COPY_PATTERNS` 会把当前生效的 `vendor/<version>/` 拷贝到 `dist/chart_library/`，与 `CHARTING_LIBRARY_PATH` 对齐。

## Integrity 校验

```bash
pnpm -F @sigla/charting-library run verify
```

`scripts/verify-integrity.mjs` 校验：

1. shell `charting_library.esm.js` 引用的每个 `bundles/<hash>.js|css` 都存在于 `vendor/<version>/bundles/`
2. `vendor/<version>/package.json` 的 `description` 字段 ≡ 已知 vendor build 字符串

任一失败即非零退出。**`apps/web` 的 `prebuild` 钩子已接入此命令**，CI 同样跑一次作硬 gate。

## 升级流程（vendor 跨大版本时）

1. 从 TradingView 私有渠道拉取新版本 zip。
2. 整目录覆盖到 `vendor/vNN/`（保留所有文件，**包括 vendor 自带的 `package.json`**——`verify-integrity.mjs` 校验它）。
3. 更新 `scripts/verify-integrity.mjs` 的 `EXPECTED_DESCRIPTIONS` 加入新 build 字符串。
4. 跑 `pnpm -F @sigla/charting-library run verify` 通过。
5. 改 `src/index.ts` re-export 指向新版本。
6. 改 `src/runtime-assets.ts` 的 `from` 指向新版本目录。
7. 改本包 `package.json.version` 做 major bump。
8. 改 `apps/web/src/modules/perpetuals/components/tradingview/config/index.ts` 的 `tradingViewVersion` 数字。
9. 删除上一版 `vendor/vNN/` 目录。
10. 写 `CHANGELOG.md` 追加升级记录。

## ADR

详见 [`docs/adr/0001-tradingview-vendor-as-workspace-package.md`](../../docs/adr/0001-tradingview-vendor-as-workspace-package.md) 与 [`docs/adr/0112-cross-platform-tradingview-candle-datafeed-module.md`](../../docs/adr/0112-cross-platform-tradingview-candle-datafeed-module.md)。
