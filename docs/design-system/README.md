# Herdbeat 设计基础与组件库

HERD-13 以 Berth 为来源建立。组件清单、成熟度、平台支持和排除原因见 [inventory.md](./inventory.md)。

## 目录

- `packages/design-tokens`：设计 token 单一来源，React-free。
  - `src/primitives.ts`：色相、面梯子、分类色、状态色。
  - `src/semantic.ts`：语义 token × mode（web / mobile × dark / light）。
  - `src/rules.ts`：圆角、布局、控件高度、字号阶梯、层级、阴影。
  - `src/motion.ts`：时长、缓动、弹簧。
  - `src/css.ts`：web `theme.css` 生成器。
  - `src/theme.css`：生成产物，已提交；不要手改。
- `apps/web/src/ui`：web 组件库，基于 React + Radix + Tailwind v4。
  - 根目录 `*.tsx`：单文件原语（button、dialog、sidebar 等）；多文件组件用同名目录并在 `index.ts` 汇总（当前为 `date-picker/`）。
  - `patterns/`：组合件（DataTable、Panel、EmptyState 等）。
  - `chart/`：recharts 封装与纯 SVG 图元。
  - `motion/`：`motion` 包的独立入口，不进主入口。
  - `hooks/`、`lib/`：通用 hook 与纯工具 / 样式常量。
  - `styles/base.css`：非 token 的手写 CSS。
  - `index.ts`：公开入口。
- `apps/mobile/src/ui`：mobile 组件库，HERD-15 起建立。
  - `foundation/`：token 消费面（命中区、圆角、动效、tone）。
  - `primitives/`：纯视觉原语与数据展示件。
  - `patterns/`：组合件，含聊天结构件。
  - `infra/`：底座与门（Sheet、pager、滑动、键盘容器）。
  - `index.ts`：唯一公开入口；壳内不要深 import 子目录。
- `apps/mobile/src/platform/theme`：mobile 主题适配层，`*.generated.*` 由 `pnpm tokens:generate` 从 `packages/design-tokens` 生成。

Herdbeat 的 `packages/` 约束为 React-free，所以 web / mobile 组件不放进 `packages/`；跨端只共享 token 和类型契约。

## 可选迁移审计

`pnpm audit:design` 需要本地 Berth 源码，因此不接入 `pnpm check`；按需运行：

```sh
BERTH_SOURCE=/path/to/berth pnpm audit:design
# 或 pnpm audit:design --source /path/to/berth
```

审计只核对源文件是否有实现和公开导出，不证明行为一致，也不替代视觉 / 真机验收；平台缺口仍以 [inventory.md](./inventory.md) 的验证记录为准。

## 改 token

1. 改 `packages/design-tokens/src`。
2. 运行 `pnpm tokens:generate` 重新生成 `theme.css` 与 mobile 主题产物。
3. 运行 `pnpm tokens:check` 与 `pnpm test:tokens`。

## 新增 web 组件

1. 先查 [inventory.md](./inventory.md) 和 `apps/web/src/ui/index.ts`，确认没有可扩展的组件。
2. 组件放 `apps/web/src/ui/<component>.tsx`，样式只用 token 派生的 Tailwind utility（`bg-card`、`rounded-control`、`text-body`、`p-panel-p`）。
3. 从 `./index.js` 具名导出；只导入类型时写 `import type`。
4. 保留可访问语义：按钮用 `Button`、表单控件显式 `label` / `aria-*`、错误提示用 `Alert`。
5. 现有界面适用的原生控件直接替换，不留第二份手写样式。
6. 跑 `pnpm lint && pnpm types:check`，涉及交互时补 Playwright 验收。

## 新增 mobile 组件

1. 先查 [inventory.md](./inventory.md) 和 `apps/mobile/src/ui/index.ts`，确认没有可扩展的组件。
2. 组件放 `apps/mobile/src/ui/<foundation|primitives|patterns>/<component>/`，并用 NativeWind className 消费 token；颜色、字号、圆角不写死。
3. 从 `apps/mobile/src/ui/index.ts` 具名导出；壳内只从 `./ui` 导入，不深 import 子目录。
4. 主题变量由 `ThemeProvider` 注入；imperative 侧用 `useThemeColors()`。不要把 hex 抄进 Tailwind 配置。
5. 跑 `pnpm lint && pnpm types:check && pnpm test:mobile-ui`；改动原生依赖后按 `mobile` skill 做 iOS / Android 构建验证。

## 约束

- 不迁入 Berth 交易业务规则、资产语义和品牌资源。
- 终端画布保持 Herdbeat 的 ghostty 实现，不被组件库替换。
- 组件带依赖时先对齐版本；偏差写进 inventory 的依赖表。
- 外部输入校验、错误码和终端协议仍按 [编码规范](../../.agents/skills/coding-standards/SKILL.md) 执行。
