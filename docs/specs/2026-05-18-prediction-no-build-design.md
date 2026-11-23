# apps/prediction 去 build 化设计

- 日期：2026-05-18
- 分支：feature/uikit
- 状态：Draft（待用户评审）

## 1. 目标与边界

### 目标

把 `apps/prediction` 从"产 dist 的 library 包"改造成"源码直出包"，消除 `tsup` + `tsc --emitDeclarationOnly` build 步骤，与同仓 `@sigla/services` / `@sigla/ui` 保持一致的消费方式。

### 背景

`apps/prediction` 当前 `package.json` 的入口字段（`main` / `module` / `types`）指向 `dist/`，配套 `tsup` 与 `tsc -b --emitDeclarationOnly` 双 build。但**唯一消费者** `apps/web` 已经在两处显式 alias 重写到源码：

- `apps/web/tsconfig.json` → `"@sigla/prediction": ["../prediction/src/index"]`
- `apps/web/rsbuild.config.js` → `"@sigla/prediction": "../prediction/src/index"`

所以 dev / production build 全程**没人读 `dist/`**，prediction 的 build 是纯粹冗余。同仓 `@sigla/services` / `@sigla/ui` 已经使用源码直出（`main` / `exports` 指向 `.ts` 源码），可以照搬。

### 边界（不做的事）

- 不重构 `apps/prediction/src/` 内部目录结构
- 不动 prediction 的依赖版本
- 不动 prediction 的业务源码（除 2 处 `@/` 别名引用）
- 不动 apps/web 的业务源码
- 不动 `turbo.json`（turbo 自动跳过缺失 script）

### 成功标准

1. `pnpm -F web dev` 正常启动，prediction 路由可访问、可下单
2. `pnpm -F web build` 成功且产物无 prediction 相关错误
3. `pnpm -F web check-types` 退出码 0
4. `apps/prediction/dist/` 可物理删除且重新构建后不再生成
5. `apps/web` 中 `@sigla/prediction` 的所有导入符号正常解析

## 2. 关键决策

| # | 决策点 | 选择 | 理由 |
|---|---|---|---|
| 1 | `@/` 别名处理 | 改成相对路径 | prediction 已是 package 而非 app，`@/` 语义错位；同仓 packages/* 全部用相对路径 |
| 2 | package.json 入口字段 | `exports` 字段 | 现代写法，精确控制子路径暴露；prediction 当前只有根入口 |
| 3 | apps/web 两处 alias | 全部删除 | exports 字段生效后 alias 冗余；与 services/ui 保持一致 |
| 4 | tsconfig 角色 | extends `app.json` + `noEmit: true` | prediction 不再产 emit，不是 library；移除 composite/references 链 |

## 3. 改动清单

共 **7 个文件 + 1 个删除**。

### A. `apps/prediction/package.json`

```diff
 {
   "name": "@sigla/prediction",
   "version": "0.1.0",
   "private": true,
-  "main": "dist/index.cjs",
-  "module": "dist/index.js",
-  "types": "dist/index.d.ts",
-  "files": [
-    "dist"
-  ],
+  "type": "module",
+  "exports": {
+    ".": "./src/index.ts"
+  },
+  "types": "./src/index.ts",
   "scripts": {
-    "build": "tsc -b --emitDeclarationOnly && tsup",
-    "dev": "tsup --watch"
+    "check-types": "tsc --noEmit"
   },
   ...
 }
```

### B. 删除 `apps/prediction/tsup.config.ts`

整文件删除。

### C. `apps/prediction/tsconfig.json`

```diff
 {
   "$schema": "https://json.schemastore.org/tsconfig",
-  "extends": "@sigla/typescript-config/library.json",
+  "extends": "@sigla/typescript-config/app.json",
   "compilerOptions": {
     "lib": ["ES2023", "DOM", "DOM.Iterable"],
     "jsx": "react-jsx",
-    "emitDeclarationOnly": true
-  },
-  "references": [
-    { "path": "../../packages/services" },
-    { "path": "../../packages/ui" }
-  ]
+    "noEmit": true
+  },
+  "include": ["src/**/*"],
+  "exclude": ["node_modules", "dist"]
 }
```

不加 `paths` 别名 —— 让未来误用 `@/` 立即变成 TS 编译错误，永久封死这个坑。

### D. 改 2 处 `@/` 导入为相对路径

| 文件 | 原 import | 新 import |
|---|---|---|
| `apps/prediction/src/modules/Detail/ScrollableSection.tsx` | `from "@/hooks/useTranslation"` | `from "../../hooks/useTranslation"` |
| `apps/prediction/src/modules/Detail/MarketsOutcome/SingleOutcome.tsx` | `from "@/hooks/useTranslation"` | `from "../../../hooks/useTranslation"` |

### E. `apps/web/tsconfig.json`

```diff
     "paths": {
       "@/*": ["src/*"],
-      "@sigla/prediction": ["../prediction/src/index"],
       "@sigla-fe/uikit": ["../../packages/uikit/src/index.ts"],
       "@sigla-fe/uikit/*": ["../../packages/uikit/src/*"]
     }
   },
   ...
   "references": [
-    { "path": "../prediction" },
     { "path": "../explorer" },
     { "path": "../../packages/api-auth" },
     ...
   ]
 }
```

### F. `apps/web/rsbuild.config.js`

```diff
   resolve: {
     alias: {
       "@": "./src",
-      "@sigla/prediction": "../prediction/src/index",
       wagmi: path.resolve(__dirname, "node_modules/wagmi"),
     },
   },
```

### G. 清理产物

- 物理删除 `apps/prediction/dist/`
- 物理删除 `apps/prediction/.cache/`、`apps/prediction/.turbo/`（可选）

## 4. 数据流与错误处理

### 模块解析路径（变更后）

```
apps/web 源码
  └─ import ... from "@sigla/prediction"
       └─ pnpm 软链：node_modules/@sigla/prediction → apps/prediction
            └─ 读 package.json exports."."
                 └─ 解析到 apps/prediction/src/index.ts
                      └─ TS / rsbuild 直接编译 .ts 源码
                           └─ 进入 apps/web/dist/*.js（按 routes.tsx 的动态 import 进 chunk）
```

### TS 类型解析路径

```
apps/web tsc -b
  └─ paths 不再覆写 @sigla/prediction
       └─ 读 node_modules/@sigla/prediction/package.json 的 types 字段
            └─ 解析到 apps/prediction/src/index.ts
                 └─ TS 直接读取源码
                      └─（不再依赖 dist/index.d.ts，也不需要 project references）
```

### 潜在错误场景

| 场景 | 触发条件 | 验证方式 |
|---|---|---|
| rsbuild 编译报错 | prediction src 中有 rsbuild 不识别的 TS 写法 | `pnpm -F web build` 通过 |
| tsc 找不到 types | pnpm workspace 软链失效 | `pnpm install` 后 `ls apps/web/node_modules/@sigla/prediction` |
| 运行时模块循环 | 本次不动 import 结构，不会触发 | 浏览器手测 |
| 同名包 hoist 冲突 | 已检查 prediction 的 deps 都与 apps/web 一致 | `pnpm why <pkg>` 抽查 |

### 回滚策略

所有改动局限在 7 个文件 + 1 个删除，单 commit。`git revert <sha>` + `pnpm install` 即可完整回滚。

## 5. 验证步骤

按顺序执行，**每步必须退出码 0 才能进入下一步**：

```bash
# 1. 安装依赖（确保 pnpm 软链刷新）
pnpm install

# 2. TS 类型检查（最快暴露解析问题）
pnpm -F web check-types

# 3. prediction 自身类型检查
pnpm -F @sigla/prediction check-types

# 4. dev 启动 + 手测
pnpm -F web dev
# → 浏览器目测：
#   - prediction 市场列表页可渲染
#   - prediction 市场详情页可渲染
#   - portfolio prediction tab 可切换
#   - 至少触发一次 useUserCash / useProxyWallet 相关接口调用

# 5. 生产构建
pnpm -F web build
# → 检查 dist 体积无显著回退
# → 检查 chunk 名是否仍有 prediction 相关分包（按动态 import 分包应正常）

# 6. 单元测试
pnpm -F web test
```

**最终判定通过：** 步骤 2 / 3 / 5 / 6 退出码 0；步骤 4 prediction 路由能渲染、能切换 tab。

## 6. 风险与缓解

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| `exports` 字段被某个老工具不识别（如未知 lint 插件） | 低 | 解析失败 | 验证步骤 2/3 会立即暴露；保留 `types` 字段作为兜底 |
| 删 references 后 apps/web 的 `tsc -b` 增量缓存失效 | 中 | 首次类型检查变慢 | 一次性成本，后续受益于 paths 直读 |
| `apps/prediction/dist` 已被 import 到 git | 低 | 残留无用文件 | 验证步骤 G 后 `git status` 检查 |
| 其他包/脚本隐式依赖 prediction 的 build script | 低 | turbo build 报错 | 已 grep 确认仅 `apps/web` 引用 `@sigla/prediction`；turbo 自动跳过缺失 script |

## 7. 不影响项

- `turbo.json` 无需改动（`build` task 的 `dependsOn: ["^build"]` 对缺失 script 的包自动跳过）
- `pnpm-workspace.yaml` 无需改动
- `apps/prediction` 的 `peerDependencies` 无需调整（apps/web 已包含全部）
- `eslint-baseline.json` / `typecheck-baseline.json` 理论上不应变动；若变动需检查是否为本次改动引入
