# tsconfig 工程化最佳实践重构设计

**日期**：2026-05-14
**状态**：待实现
**作者**：droid（与大佬协作头脑风暴产出）

## 背景

当前仓库 `tsconfig` 体系存在显著工程化债务：

1. **主战场 `apps/web` 完全没开 strict**（`strict: false` + `noImplicitAny: false` + `strictNullChecks: false`），2040 个 ts/tsx 文件等于裸奔。
2. **配置高度割裂**：根 `packages/typescript-config` 有 base / internal-package 两个 preset，但 `apps/web` / `apps/explorer` / `apps/prediction` 没有走 preset，各自重写；多个 package 在自己 tsconfig 里又重复声明 `strict: true` / `strictNullChecks: true`（已被 base 启用，纯冗余）。
3. **缺乏 typecheck 守门**：根 `turbo.json` 有 `check-types` task，但 `apps/web` 没有 `check-types` 脚本，GitHub / GitLab CI 也不跑——类型错误没有任何强制门槛。
4. **严格度无统一基线**：仅 `packages/typescript-sdk` 独立配置开了 `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`，其余包都未开；`trade-core` / `trade-libs` 这种金融领域包反而没用上最严配置。
5. **未使用 TS Project References**：monorepo 类型检查无法增量缓存，turbo cache 命中也不精确。

## 目标

按社区最佳实践（tsconfig/bases `strictest` + Total TypeScript + Turborepo 官方）一次性把仓库 tsconfig 工程化拉到 2026 年标准：

1. 整个仓库**统一一套最严 preset**（不分档），所有 strict 系列字段在 preset 唯一定义。
2. **`apps/web` 必开 strict**（且不得通过子开关绕过）；存量违规通过 baseline 机制冻结，**新代码 100% 合规**。
3. 引入 **TS Project References**，提升 monorepo 增量编译性能。
4. **本地 husky pre-commit** 守门 typecheck baseline（按大佬决策，不动 CI）。

## 非目标

- **不改 CI workflow**：本期仅本地 husky + 文档（大佬明确选项 4-B）。
- **不替换 Rsbuild / Rspack 产物链路**：tsc 仅做类型检查，构建仍由 Rsbuild 负责。
- **不消化所有存量违规**：apps/web 历史违规通过 baseline 冻结，分批消化属后续工作。
- **不引入 nx / changesets** 等其他 monorepo 工具：仅做 tsconfig + Project References。
- **不动 ESLint 规则**：已有金融硬规则 / 反向依赖规则保持不变。

## 设计原则

1. **真相源唯一**：所有 strict 系列字段只在共享 preset 里出现一次，下游禁止覆写关掉。
2. **严格度等级清晰，但只有一档**：分档就是技术债生产线（Matt Pocock / Anthony Fu 共识）。
3. **不为存量妥协字段**：preset 按「2026 年新项目我会开的」标准定，存量违规走 baseline 兜底。
4. **Bundler 模式优先**：`module: Preserve` + `moduleResolution: Bundler`，Rsbuild 接管 emit，tsc 仅 `noEmit`。
5. **Project References + composite**：monorepo 必备，加速 tsc 缓存和跨包错误暴露。

## 设计

整体架构分四层：

```
┌──────────────────────────────────────────────────────────┐
│ Layer 1: 共享 tsconfig presets（packages/typescript-config） │
│   - base.json     → 通用最严底线（社区 strictest 基准）       │
│   - library.json  → 内部库（emit dts + sourceMap）           │
│   - app.json      → Web 应用（DOM lib + @/* paths）           │
│   - 删除 internal-package.json（由 library.json 替代）       │
└──────────────────────────────────────────────────────────┘
                          ↓ extends
┌──────────────────────────────────────────────────────────┐
│ Layer 2: 各包/应用 tsconfig（19 份全部重写或对齐）            │
│   - 应用层（3）：apps/{web,prediction,explorer}              │
│   - 内部库（13）：packages/{trade-core,trade-libs,...}        │
│   - 删除：packages/typescript-config/internal-package.json    │
│   - 新增：根 tsconfig.json（Project References 入口）         │
└──────────────────────────────────────────────────────────┘
                          ↓
┌──────────────────────────────────────────────────────────┐
│ Layer 3: typecheck baseline 守门                            │
│   - scripts/typecheck-baseline.mjs                          │
│   - typecheck-baseline.json（错误指纹清单，入 git）          │
│   - 根 package.json 新增 typecheck / baseline 脚本           │
└──────────────────────────────────────────────────────────┘
                          ↓
┌──────────────────────────────────────────────────────────┐
│ Layer 4: husky pre-commit + 文档                            │
│   - .husky/pre-commit 加 pnpm typecheck:baseline             │
│   - docs/architecture/typecheck-baseline.md                  │
│   - AGENTS.md / CLAUDE.md 任务路由表加一行                   │
└──────────────────────────────────────────────────────────┘
```

---

## 节 1：共享 preset 定义

### 1.1 `packages/typescript-config/base.json`（最严底线）

```jsonc
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "display": "Default",
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2023"],
    "module": "Preserve",
    "moduleResolution": "Bundler",
    "moduleDetection": "force",
    "jsx": "preserve",

    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noPropertyAccessFromIndexSignature": true,
    "useUnknownInCatchVariables": true,
    "strictPropertyInitialization": true,
    "allowUnreachableCode": false,
    "allowUnusedLabels": false,

    "esModuleInterop": true,
    "allowSyntheticDefaultImports": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "forceConsistentCasingInFileNames": true,

    "skipLibCheck": true,
    "incremental": true,
    "tsBuildInfoFile": "${configDir}/.cache/tsbuildinfo.json",
    "disableSourceOfProjectReferenceRedirect": true,

    "noEmit": true,
    "declaration": false,

    "noUnusedLocals": false,
    "noUnusedParameters": false
  },
  "exclude": ["node_modules", "dist", "build", ".turbo", "**/*.js", "**/*.cjs"]
}
```

> **修订点 R1（首轮评审）**：`composite: true` 已从 base.json 移除。TS 官方明确 `composite` 与 `noEmit: true` 互斥（会报 `TS5052`），且 apps 不会被作为 reference 目标，不应 composite。`composite` 仅在 `library.json` 中开启（参见 1.2）。

**社区基准依据**：tsconfig/bases `strictest.json` + `bundler.json` 的并集；Total TypeScript Cheat Sheet 推荐配置。

**关键字段说明（对比现状 base）**：

| 字段 | 现状 | 新值 | 理由 |
|---|---|---|---|
| `target` | `ESNext` | `ES2022` | 浮动版本不稳定，`ES2022` 是稳定 baseline |
| `lib` | `["ESNext"]` | `["ES2023"]` | 同上；DOM 留给 app preset |
| `noUncheckedIndexedAccess` | false | **true** | 索引访问强制 `T \| undefined`，金融代码 `riskTierList[i]` 必须显式守卫 |
| `exactOptionalPropertyTypes` | 未设 | **true** | 禁 `{ a?: string } = { a: undefined }`，OrderDraft 这类大量可选字段实体特别受益 |
| `noPropertyAccessFromIndexSignature` | 未设 | **true** | 强制 `obj["unknown"]`，明确动态访问语义 |
| `useUnknownInCatchVariables` | **false** | **true** | TS 4.4+ 官方推荐；与金融 ESLint 硬规则呼应 |
| `strictPropertyInitialization` | **false** | **true** | 已全 hooks，无需为 React 类组件保留兼容 |
| `verbatimModuleSyntax` | 未设 | **true** | 强制 `import type`，与 trade-core 反向依赖 ESLint 规则 `allowTypeImports: true` 完美呼应 |
| `composite` | 未设 | **true** | 开启 Project References，turbo cache 才能精确命中 |

**反向砍掉的字段**：
- ❌ `allowJs: true`：base 不开启，最佳实践默认 false。下游 app/lib **个别**有 `.js`/`.jsx` 业务源码的项目（apps/web、packages/typescript-sdk）以 override + 注释方式临时妥协（参见 R6）。
- ❌ `checkJs`：base 不开启，**永久 false**。allowJs override 的项目也不开 checkJs——避免给临时妥协的 .js 文件做严格审计，ROI 极低，正确路径是把它们迁移到 .ts。
- ❌ `noUnusedLocals / noUnusedParameters`：交给 ESLint 的 `@typescript-eslint/no-unused-vars`，避免双重报错。

### 1.2 `packages/typescript-config/library.json`（内部可发布库）

```jsonc
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "display": "Library",
  "extends": "./base.json",
  "compilerOptions": {
    "composite": true,
    "noEmit": false,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "outDir": "${configDir}/dist",
    "rootDir": "${configDir}/src",
    "importHelpers": true
  },
  "include": ["${configDir}/src"],
  "exclude": [
    "${configDir}/node_modules",
    "${configDir}/dist",
    "${configDir}/**/*.test.ts",
    "${configDir}/**/*.test.tsx"
  ]
}
```

**关键点**：
- `composite: true`：仅 library 启用，使其可作为 Project Reference 目标；apps 不 composite。
- `declaration + declarationMap + sourceMap`：调试体验完整。
- `importHelpers: true` 配 `tslib` 依赖，避免每个产物 inline runtime helpers。**实施时每个 library package.json 必须加 `"tslib": "^2.6.0"` 到 dependencies**（参见实施步骤 5.a）。
- 测试文件排除：如需测试 tsconfig，各包按需新增 `tsconfig.test.json`。

### 1.3 `packages/typescript-config/app.json`（Web 应用）

```jsonc
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "display": "Web App",
  "extends": "./base.json",
  "compilerOptions": {
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "types": [],
    "baseUrl": "${configDir}",
    "paths": {
      "@/*": ["src/*"]
    }
  },
  "include": ["${configDir}/src", "${configDir}/src/**/*.d.ts"],
  "exclude": ["${configDir}/node_modules", "${configDir}/dist", "${configDir}/build"]
}
```

**关键点**：
- `types: []`：默认不自动加载 `@types/*`，防 `@types/node` 污染浏览器代码；每个 app 按需 override（如 apps/web 需要 `["node"]` 给 server.mjs 调试用）。
- `paths` 只放通用的 `@/*`，特殊别名各 app 自己 override。

### 1.4 `packages/typescript-config/package.json`（exports 现代化）

```jsonc
{
  "name": "@sigla/typescript-config",
  "private": true,
  "version": "0.1.0",
  "files": ["*.json"],
  "exports": {
    "./base.json": "./base.json",
    "./library.json": "./library.json",
    "./app.json": "./app.json"
  }
}
```

### 1.5 删除项

- ❌ `packages/typescript-config/internal-package.json` —— 由 `library.json` 替代，避免双名字混淆。

### 1.6 preset 矩阵

| 字段 | base.json | library.json | app.json |
|---|---|---|---|
| `strict` | **true** | (继承) | (继承) |
| `noUncheckedIndexedAccess` | **true** | (继承) | (继承) |
| `exactOptionalPropertyTypes` | **true** | (继承) | (继承) |
| `noImplicitOverride` | **true** | (继承) | (继承) |
| `noPropertyAccessFromIndexSignature` | **true** | (继承) | (继承) |
| `useUnknownInCatchVariables` | **true** | (继承) | (继承) |
| `strictPropertyInitialization` | **true** | (继承) | (继承) |
| `verbatimModuleSyntax` | **true** | (继承) | (继承) |
| `composite` | — | **true** | — (apps 不 composite) |
| `noEmit` | **true** | **false** | (继承 true) |
| `declaration` | false | **true** | (继承 false) |
| `lib` | `[ES2023]` | (继承) | `[ES2023, DOM, DOM.Iterable]` |
| `jsx` | `preserve` | (继承) | (继承) |
| `paths` | — | — | `@/*: src/*` |
| Project References target | — | ✅ | ❌ |
| Project References source | — | — | ✅（在自己的 tsconfig 列 references） |

---

## 节 2：各包 / 应用 tsconfig 改动清单

### 2.1 新增根 `tsconfig.json`（Project References 入口）

```jsonc
{
  "files": [],
  "references": [
    { "path": "apps/web" },
    { "path": "apps/prediction" },
    { "path": "apps/explorer" },
    // 注：apps/prediction 与 apps/explorer 虽然在 apps/ 目录下，
    // 但实质是被 apps/web 消费的库（见节 2.2 的 R3 修订点）。
    // 它们 extends library.json，因此可作为 Project Reference 目标。
    { "path": "packages/trade-core" },
    { "path": "packages/trade-libs" },
    { "path": "packages/http-client" },
    { "path": "packages/api-auth" },
    { "path": "packages/services" },
    { "path": "packages/utils" },
    { "path": "packages/types" },
    { "path": "packages/ui" },
    { "path": "packages/uikit" },
    { "path": "packages/websocket-client" },
    { "path": "packages/typescript-sdk" },
    { "path": "packages/facts-perpetuals" },
    { "path": "packages/facts-toolkit" }
  ]
}
```

### 2.2 应用层

> **修订点 R3（首轮评审）**：检视 `apps/prediction` 与 `apps/explorer` 的 `package.json` 发现两者均为库性质（被 `apps/web` 作为 `@sigla/prediction` / `@sigla/explorer` import；prediction 还有 tsup build），**只有 `apps/web` 是真正的 app**。因此本节仅 `apps/web` extends `app.json`；`apps/prediction` / `apps/explorer` 改为 extends `library.json`（见节 2.3 的 lib 列表新增条目）。

#### `apps/web/tsconfig.json` —— 完全重写

```jsonc
{
  "extends": "@sigla/typescript-config/app.json",
  "compilerOptions": {
    // R6 临时妥协：apps/web/src 下仍有 135 个 .js/.jsx 业务源码
    // （DialogTransferOut.jsx / FingerprintProvider.jsx / UserUpdater.jsx /
    //  risk-control.js / moss-init.js / useFingerprint.js 等）
    // 目标：迁移到 .ts/.tsx 后删除此 override。
    // checkJs 保持 false（preset 默认）：不对临时妥协的 .js/.jsx 做严格类型检查，
    // 正确路径是直接改文件名 .tsx，比写 JSDoc 注解高效。
    "allowJs": true,
    "paths": {
      "@/*": ["src/*"],
      "@sigla/prediction": ["../prediction/src/index"],
      "@sigla-fe/uikit": ["../../packages/uikit/src/index.ts"],
      "@sigla-fe/uikit/*": ["../../packages/uikit/src/*"]
    },
    "types": ["node"]
  },
  "include": ["src/**/*", "src/**/*.d.ts"],
  "exclude": [
    // TradingView vendor SDK：第三方 minified / esm，永远不应进 strict
    "src/assets/js/tradingview/**",
    "src/modules/**/tradingview/lib/**"
  ],
  "references": [
    { "path": "../prediction" },
    { "path": "../../packages/trade-core" },
    { "path": "../../packages/trade-libs" },
    { "path": "../../packages/http-client" },
    { "path": "../../packages/api-auth" },
    { "path": "../../packages/services" },
    { "path": "../../packages/types" },
    { "path": "../../packages/ui" },
    { "path": "../../packages/uikit" },
    { "path": "../../packages/utils" },
    { "path": "../../packages/websocket-client" },
    { "path": "../../packages/typescript-sdk" }
  ]
}
```

**删除字段**：`target / lib / module / moduleResolution / strict: false / noImplicitAny: false / strictNullChecks: false / strictFunctionTypes: false / strictBindCallApply: false / strictPropertyInitialization: false / noImplicitOverride / exactOptionalPropertyTypes / useUnknownInCatchVariables / noUnusedLocals / noUnusedParameters / skipDefaultLibCheck / forceConsistentCasingInFileNames / noFallthroughCasesInSwitch / module / moduleResolution / resolveJsonModule / isolatedModules / noEmit / jsx / baseUrl / files / `paths` 里 `../packages/uikit/...`（相对路径错的，已在新版修正）`。

**新增 `apps/web/package.json` scripts**：
```jsonc
{
  "scripts": {
    "check-types": "tsc -b"
  }
}
```

#### `apps/prediction/tsconfig.json`（按 lib 处理，见 2.3）

#### `apps/explorer/tsconfig.json`（按 lib 处理，见 2.3）

### 2.3 内部库（15 份）

全部改为 `extends "@sigla/typescript-config/library.json"`，删除被 preset 覆盖的所有重复字段。

| 包 | 改后 extends | 特殊保留 |
|---|---|---|
| `packages/trade-core` | `library.json` | `references` 指向 `@sigla/utils`, `@sigla/types` |
| `packages/trade-libs` | `library.json` | `references` 指向 `@sigla/trade-core` |
| `packages/http-client` | `library.json` | — |
| `packages/api-auth` | `library.json` | `references` 指向 `@sigla/http-client` |
| `packages/services` | `library.json` | `references` 按 workspace dep |
| `packages/utils` | `library.json` | — |
| `packages/types` | `library.json` | `rootDir: "."`（无 src 子目录） |
| `packages/ui` | `library.json` | `jsx: react-jsx` override |
| `packages/uikit` | `library.json` | `jsx: react-jsx`；`paths: { "@sigla-fe/uikit/*": ["./src/*"] }` |
| `packages/websocket-client` | `library.json` | — |
| `packages/typescript-sdk` | `library.json` | `paths: { "@/types/*": ["src/types/*"], ... }` 保留子别名；删自己那套已被 base 覆盖的字段；**R6 临时妥协 `allowJs: true`**——`src/starkex-lib/signable/*.js` 是真实业务源码（10 个签名相关 JS），目标迁移到 TS 后删 override；不开 checkJs |
| `packages/facts-perpetuals` | `library.json` | `include: ["formulas", "concepts", "flows", "test-helpers"]` override |
| `packages/facts-toolkit` | `library.json` | — |
| `apps/prediction`（实为 lib）| `library.json` | `jsx: react-jsx` override；`include: ["src/**/*"]`；`outDir: "dist"` 已与 library.json 一致；保留现有 `tsup` build 链路 |
| `apps/explorer`（实为 lib）| `library.json` | `jsx: react-jsx` override；`include: ["src"]`；删除现有 `outDir: dist`（library.json 已提供） |

**所有内部库统一删除的字段**：`strict / strictNullChecks / lib / target / module / moduleResolution / isolatedModules / esModuleInterop / declaration / declarationMap / outDir / rootDir / noEmit / skipLibCheck / composite`（composite 全部由 library.json 提供）。

**关键提醒**：本次 spec 把 prediction / explorer 归为 library 后，apps/prediction 现有的 `tsup` build 链路与 `tsc --emitDeclarationOnly` 仍兼容（library.json 的 emit 设置不会与 tsup 冲突，tsup 自己跑 transform）。仅 prediction 的 build 脚本里 `tsc --emitDeclarationOnly` 改为 `tsc -b --emitDeclarationOnly` 以走 Project References。

### 2.4 删除文件

- `packages/typescript-config/internal-package.json`

---

## 节 3：typecheck baseline 脚本设计

### 3.1 文件清单

- `scripts/typecheck-baseline.mjs` —— 主脚本（CommonJS 也可，本项目 root package.json 是默认 commonjs，用 `.mjs` 显式 ESM）
- `typecheck-baseline.json` —— 错误指纹清单（入 git）
- `docs/architecture/typecheck-baseline.md` —— 使用文档

### 3.2 错误指纹格式（关键设计）

**不带行号/列号**，仅 `{ file, code, message }` 三元组组合做 key，对同文件同类错误做次数计数：

```jsonc
{
  "version": 1,
  "generatedAt": "2026-05-14T...",
  "totalErrors": 1234,
  "errors": {
    "apps/web/src/foo.tsx": {
      "TS2532::Object is possibly 'undefined'.": 3,
      "TS2345::Argument of type 'X' is not assignable to parameter of type 'Y'.": 1
    },
    "apps/web/src/bar.tsx": {
      "TS18048::'value' is possibly 'undefined'.": 2
    }
  }
}
```

**为什么不带行号**：行号会随无关编辑漂移，造成大量假新增违规，PR 噪音大。文件 + code + message 已足以唯一标识违规类型；只要次数不增加，就视为「未新增违规」。

### 3.3 主脚本逻辑（伪代码）

```js
// scripts/typecheck-baseline.mjs
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const MODE = process.argv[2] ?? "check"; // check | update | snapshot
const BASELINE_PATH = "typecheck-baseline.json";

// 1. 跑 tsc -b 拿到所有错误（不论 exit code）
let raw = "";
try {
  execSync("pnpm exec tsc -b --pretty false", { stdio: "pipe" });
} catch (e) {
  raw = e.stdout?.toString() ?? "";
}

// 2. 解析 tsc 输出为指纹 Map
//    格式: `path/to/file.ts(line,col): error TSxxxx: message.`
const errors = parseTscOutput(raw); // -> Map<file, Map<"TScode::msg", count>>

// 3. mode 分支
if (MODE === "snapshot" || MODE === "update") {
  writeFileSync(BASELINE_PATH, JSON.stringify(serialize(errors), null, 2));
  console.log(`Baseline updated: ${totalCount(errors)} errors frozen.`);
  process.exit(0);
}

// 4. check 模式：与 baseline 对比
if (!existsSync(BASELINE_PATH)) {
  console.error(`Baseline 不存在，先跑 pnpm typecheck:baseline:snapshot`);
  process.exit(1);
}
const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
const diff = computeDiff(baseline.errors, serialize(errors));

if (diff.newErrors.length > 0) {
  console.error(`新增 ${diff.newErrors.length} 条类型错误（与 baseline 对比）：`);
  diff.newErrors.forEach((e) =>
    console.error(`  ${e.file}: [${e.code}] ${e.message} (+${e.count})`),
  );
  console.error(
    `\n修复后重试；如确认是合理新增，跑 pnpm typecheck:baseline:update 更新 baseline`,
  );
  process.exit(1);
}

if (diff.fixedErrors.length > 0) {
  console.log(
    `已修复 ${diff.fixedErrors.length} 条 baseline 错误！请跑 pnpm typecheck:baseline:update 同 commit 更新 baseline。`,
  );
  // 修复存量也算「baseline drift」，强制更新避免 baseline 越来越宽松
  process.exit(1);
}

process.exit(0);
```

**关键设计点**：
- `tsc -b`：Project References 增量构建，缓存命中后秒级反馈。
- 文件 + 错误码 + 消息为指纹，行列无关 → 抗漂移。
- check 模式：**新增违规 → exit 1**；**修复存量也 → exit 1**（强制大佬同 commit 更新 baseline，避免 baseline 长期不收敛）。
- update 模式：人工跑，刷新 baseline。
- **首次没有 baseline 时**：脚本检测 `typecheck-baseline.json` 不存在 → exit 1 并提示「请先跑 `pnpm typecheck:baseline:snapshot`」，避免误把空 baseline 当通过。
- **错误输出格式兼容**：`tsc -b` 输出格式与 `tsc` 略有差异（包含 `[project] error TSxxxx`），脚本需用正则同时匹配两种格式。
- **`tsBuildInfoFile` 并发安全**：base.json 使用 `${configDir}/.cache/tsbuildinfo.json`，TS 5.5+ 会把 `${configDir}` 替换为 extends 它的 tsconfig 所在目录 → 每个包写自己的 `.cache/tsbuildinfo.json`，**不会冲突**。仓库 TS 版本 5.8.2，已支持此占位符。

### 3.4 根 `package.json` 新增 scripts

```jsonc
{
  "scripts": {
    "typecheck": "tsc -b",
    "typecheck:baseline": "node scripts/typecheck-baseline.mjs check",
    "typecheck:baseline:update": "node scripts/typecheck-baseline.mjs update",
    "typecheck:baseline:snapshot": "node scripts/typecheck-baseline.mjs snapshot"
  }
}
```

### 3.5 turbo.json 配套

```jsonc
{
  "tasks": {
    "check-types": {
      "dependsOn": ["^check-types"],
      "inputs": [
        "src/**/*.ts",
        "src/**/*.tsx",
        "tsconfig*.json",
        "../typescript-config/*.json"
      ],
      "outputs": [".cache/tsbuildinfo.json"]
    }
  }
}
```

让 turbo cache 也能命中 typecheck 任务（依赖 preset 改动自动失效）。

---

## 节 4：husky pre-commit 集成 + 文档

### 4.1 `.husky/pre-commit` 修改

```sh
#!/usr/bin/env sh
. "$(dirname -- "$0")/_/husky.sh"

# 1. lint-staged（既有，ESLint --fix 暂存文件）
npx --no -- lint-staged

# 2. 类型检查 baseline（新）
#    tsc -b 增量构建，二次以后秒级；首次或大改可能 30s+
pnpm typecheck:baseline
```

**说明**：
- 与 `lint-staged` 互补：lint-staged 处理 ESLint，pre-commit 处理类型。
- baseline 比对失败 → exit 1 → commit 被拦截。
- 因为 `composite: true` + `incremental: true`，第二次以后只检查变更模块，可接受。

### 4.2 `docs/architecture/typecheck-baseline.md`（新增）

至少包含以下章节：
1. **背景**：为什么有 baseline（apps/web 历史违规规模）
2. **机制原理**：指纹格式 vs 行号格式的对比，为什么选指纹
3. **日常工作流**：
   - 写代码 → commit 失败 → 看新增违规 → 修复 → 再 commit
   - 修复存量违规 → commit 失败（提示更新 baseline）→ `pnpm typecheck:baseline:update` → 同 commit 入库
4. **禁止操作**：
   - 不允许直接编辑 `typecheck-baseline.json` 增加新错误（PR review 必查）
   - 不允许把 `strict` 在任何下游 tsconfig 关掉（preset 是唯一真相源）
5. **故障排查**：
   - 编辑器报错但 baseline 不报错 → 跑 `pnpm typecheck` 看看是不是 IDE 缓存
   - Project References 跨包 import 报「Cannot find module」→ 先 `pnpm typecheck` 让 tsc 生成 dts，再重启编辑器

### 4.3 `AGENTS.md` / `CLAUDE.md` 任务路由表新增

在任务路由表加一行：

| 你要做的事 | 去哪 |
|---|---|
| 类型错误 / tsconfig / baseline | `docs/architecture/typecheck-baseline.md` + `scripts/typecheck-baseline.mjs` |

---

## 实施步骤（顺序敏感）

1. **写 3 个新 preset**：`base.json`（重写）、`library.json`（新增）、`app.json`（新增）、`package.json` exports。
2. **删** `packages/typescript-config/internal-package.json`。**前置 grep 验证**：跑 `grep -l "internal-package" packages/*/tsconfig.json apps/*/tsconfig.json`，**已知 4 个引用必须先迁移**：`packages/http-client/tsconfig.json`、`packages/trade-libs/tsconfig.json`、`packages/utils/tsconfig.json`、`packages/websocket-client/tsconfig.json`。
3. **新增根 `tsconfig.json`**（Project References 入口）。
4. **改 19 个 tsconfig**：3 个 app + 13 个 package + 删除 internal-package 引用，各 lib 包加 `composite: true` 通过继承 library.json 自动获得；各 app 通过 `references` 字段引用其依赖的 lib 包。
5. **依赖更新**（importHelpers 配套）：
   - **5.a**：为所有 13 个 library 包的 `package.json` 添加 `"tslib": "^2.6.0"` 到 `dependencies`。可一次性脚本化：`for d in packages/*/; do ... done`。
   - **5.b**：跑 `pnpm install` 让 lockfile 更新。
6. **写 `scripts/typecheck-baseline.mjs`** + 根 `package.json` scripts + `turbo.json` 任务配置。
7. **首次构建依赖图**：跑 `pnpm exec tsc -b`，让所有 library 包产生 `dist/` + dts。Project References 要求被引用方先有 dts，apps 才能解析跨包类型。
8. **跑首次 baseline 快照**：`pnpm typecheck:baseline:snapshot` → 生成 `typecheck-baseline.json`。
9. **`.gitignore` 补充**：确认 `.cache/` 已被忽略（已确认），并在 `.gitignore` 加 `*.tsbuildinfo`（保险）。**`typecheck-baseline.json` 必须入 git**。
10. **入 git**：preset + 各 tsconfig + baseline.json + 脚本 + 各包 tslib 依赖 + lockfile 一次 commit。
11. **改 husky pre-commit**：加 `pnpm typecheck:baseline`。
12. **写 `docs/architecture/typecheck-baseline.md`** + 更新 `AGENTS.md` / `CLAUDE.md` 路由表。
13. **本地验证**：
    - 故意在 apps/web 写一个新违规 → commit → 应被 husky 拦截。
    - 跑两次 `pnpm typecheck`：第一次冷启动 30s+，第二次 <3s（验证 incremental 缓存生效）。
    - 验证 apps/web `strict: false` 字段彻底消失：`grep -rn '"strict"' apps/ packages/ | grep -v node_modules` 应只显示 preset 文件。

## 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| Project References + composite 启用后，跨包 dts 没生成导致编辑器红线 | 实施步骤 7 强制跑一次 `pnpm exec tsc -b` 生成所有 dts；文档写明编辑器重启步骤 | 在各 lib package tsconfig 把 `composite` 重 override 为 false（同步关掉根 tsconfig 的 references） |
| `verbatimModuleSyntax: true` 让 apps/web 海量假错（应 `import type`） | baseline 一次性冻结 | 单独在 app.json override `verbatimModuleSyntax: false`（不推荐，会失去与 ESLint allowTypeImports 的联动） |
| `exactOptionalPropertyTypes: true` 与 react-hook-form / radix-ui 等第三方库的 props 类型冲突 | baseline 冻结存量；新代码用 `as` 或解构默认值处理 | 单独在 app.json override `exactOptionalPropertyTypes: false`（次选） |
| baseline 文件冲突频繁（merge conflict） | 设计成「人工 update」+ commit 时强制带 baseline 更新，频率可控；冲突解决方案：以 base 分支 baseline 为底，重跑 update | 临时跳过：commit 加 `--no-verify`（PR review 必查） |
| 首次 pre-commit 跑得慢（首次全量 tsc -b） | 文档说明：首次 30s-1min 后续秒级 | 把 baseline 跑从 pre-commit 移到 pre-push |
| `tsBuildInfoFile` 路径 `${configDir}/.cache/tsbuildinfo.json` 在 TS 5.5 之前不支持 `${configDir}` 占位符 | 仓库 TS 版本 5.8.2（package.json `"typescript": "5.8.2"`），支持 `${configDir}`，无风险 | — |
| `composite + noEmit` 互斥（TS5052） | **R1 修订点**：composite 已下放到 library.json，base/app 不开 composite | — |
| apps 互相 reference（apps/web → apps/prediction）后，prediction 也必须 composite | apps/prediction 已是 lib 性质（被 import 为 `@sigla/prediction`），改 extends library.json 而非 app.json | — |

## 验收标准

1. `pnpm typecheck` 无 IO 错误，输出与 `typecheck-baseline.json` 一致。
2. 故意在 `apps/web/src/` 新文件写 `const x: string = 123` → `git commit` 被 pre-commit 拦截。
3. 修复某个 baseline 内的违规 → commit → 提示更新 baseline，跑 update 后能正常提交。
4. 所有包 tsconfig 都 `extends` 一个 preset，**无任何文件单独声明 strict / strictNullChecks / target / module / moduleResolution / lib（除非有不可避免的 override 且文件内有注释说明原因）**。
5. `pnpm exec tsc -b --pretty false` 在干净仓库跑两次：第一次 30s+，第二次（命中缓存）<3s。
6. apps/web `tsconfig.json` 中 `strict: false` 字段已彻底消失。

## 后续工作（不在本期范围）

- CI workflow 集成 `pnpm typecheck`（短板兜底）—— 大佬选项 4-B 暂不做，但应作为 v2 优先项
- 分模块（按 `apps/web/src/modules/*`）系统性消化 baseline 违规
- 移除 baseline 后转 `pnpm typecheck` 直接阻断（终极形态）
- `noUnusedLocals / noUnusedParameters` 在 ESLint 稳定后从 base 关掉切回 tsc（双源治理对比）
- **`.js`/`.jsx` 业务源码迁移清单**（R6 配套）—— 目标删掉 `apps/web` 与 `packages/typescript-sdk` 的 `allowJs: true` override：
  - apps/web 业务文件（高优先 / 触手可及，按模块分批）：
    - `src/modules/layout/components/{FingerprintProvider,UserUpdater}.jsx`
    - `src/modules/account/components/DialogTransferOut.jsx`
    - `src/modules/vault/components/vault-detail/trade/DialogTransferOut.jsx`
    - `src/hooks/useFingerprint.js`
    - `src/utils/moss-init.js`
    - `src/utils/__tests__/funcs.test.js`
    - `src/constants/risk-control.js`
  - apps/web 资源 / 工具 / 测试（中优先）：
    - `src/assets/js/tradingview/{config,plugins,functions,utils,types,datafeed}/*.js`（注意：与上面 `tradingview/lib/**` exclude 不同——这些是项目自定义代码，应迁移而非排除）
    - `tests/{spot-max-order-qty,bignumber}.test.js`
  - apps/web 配置文件（低优先 / 可选）：
    - `babel.config.js` / `postcss.config.js` / `rsbuild.config.js` / `scripts/*.js`（rsbuild / vite 链路在 Node 端跑的脚本，TS 化 ROI 较低，可保留）
  - packages/typescript-sdk 业务文件（独立任务）：
    - `src/starkex-lib/signable/{constants,order,oracle-price,withdrawal,conditional-transfer,index,hashes,transfer,stark-signable}.js` + `src/starkex-lib/types.js`

## 决策记录

- **DR-1**：apps/web 必须开 strict，**禁止以任何子开关关掉**（noImplicitAny/strictNullChecks 等）—— 大佬明示「apps/web 一定要开 strict」。
- **DR-2**：整个仓库**一档严格度**，不再分 strict-domain / 普通包 —— 大佬明示「按社区最佳实践，彻底不用考虑历史负担」，社区共识就是单档最严。
- **DR-3**：存量违规走 baseline 而非关 strict —— 大佬选项 2-B。
- **DR-4**：本期不动 CI，仅 husky + 文档 —— 大佬选项 4-B。
- **DR-5**：金融领域包（trade-core/trade-libs）共享同一最严 preset —— 大佬选项 3-A 已选「值这个保险」；统一档下自动满足。

## 首轮评审修订记录

- **R1**：`composite` 从 base.json 下放到 library.json，规避 TS5052（composite 与 noEmit 互斥）。
- **R2**：实施步骤明确要求每个 lib 包加 `tslib` 依赖（importHelpers 配套）；新增前置 grep 验证 internal-package.json 的 4 个引用包。
- **R3**：`apps/prediction` / `apps/explorer` 实为 lib（被 apps/web import），改 extends `library.json`。app 只剩 `apps/web` 一个。
- **R4**：风险表新增 `exactOptionalPropertyTypes` 对第三方库（react-hook-form / radix-ui）的影响、`apps/web` 误 reference apps 互引、composite 与 noEmit 互斥说明。
- **R5**：baseline 脚本补充「首次无 baseline → exit 1」、`tsc -b` 输出格式兼容、`tsBuildInfoFile` 占位符并发安全说明。
- **R6**：`allowJs` / `checkJs` 策略明确：
  - base.json 不开启 `allowJs`（社区最佳实践默认 false）；
  - apps/web 与 packages/typescript-sdk 因实际存在 `.js`/`.jsx` 业务源码（135 + 10 个），以 override 临时妥协 `allowJs: true`，附注释「目标删除」；
  - 任何场景均不开 `checkJs`（永久 false）——正确路径是迁移到 .ts/.tsx，而非给临时妥协文件做严格审计；
  - apps/web 新增 `exclude` 排除 TradingView vendor SDK；
  - 新增「.js/.jsx 业务源码迁移清单」到「后续工作」章节，作为删除 override 的路径。
