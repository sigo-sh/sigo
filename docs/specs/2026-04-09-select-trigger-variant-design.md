# SelectTrigger Variant 设计

## 背景

`packages/uikit/src/ui/select.tsx` 中的 `SelectTrigger` 组件存在三种视觉样式（Default、WithLabel、InputTrigger），目前通过调用方传入 `className` 实现。这种方式缺乏类型约束且使用繁琐，需要重构为 `variant` prop。

## 设计方案

### Variant 定义

使用 `cva`（class-variance-authority）定义三种 variant，与项目中 `button.tsx`、`badge.tsx` 等 15 个组件的模式保持一致。

| variant | 对应 Story | 视觉特征 |
|---|---|---|
| `unstyled`（默认） | Default | 透明背景，无边框，hover 时浅灰背景 |
| `bordered` | WithLabel | 带边框，圆角 xl，hover 时背景+边框变深 |
| `filled` | InputTrigger | 填充背景色，hover 时背景加深 |

### API

```tsx
type SelectTriggerProps = React.ComponentProps<typeof SelectPrimitive.Trigger> &
  VariantProps<typeof selectTriggerVariants> & {
    hideIcon?: boolean; // 默认 false
  };
```

- `variant`: `"unstyled" | "bordered" | "filled"`，默认 `"unstyled"`
- `size`: `"sm" | "default" | "none"`，默认 `"none"`（保留现有 data-attribute 方式，通过 `data-[size=*]` 选择器控制高度；`"none"` 禁用所有 size 相关基类，由调用方 className 控制高度，适合完全自定义尺寸的 wrapper 场景）
- `hideIcon`: `boolean`，默认 `false`。控制是否隐藏右侧默认 ChevronDown 图标
- `className`: 继续接受并通过 `cn(selectTriggerVariants({ variant, size }), className)` 合并，确保调用方仍可覆盖样式

`hideIcon` 与 `variant` 正交，不耦合。设计决策理由：隐藏 chevron 是布局需求（调用方需自定义 chevron 位置），而非样式需求。

### cva 样式分配

**基础样式**（所有 variant 共享，不含任何 variant 特有的背景/边框/圆角/hover 样式）：

```
data-[placeholder]:text-text-tertiary text-text-primary
focus-visible:ring-4 focus-visible:ring-line-input-focus-line
gap-1.5 py-2 px-2 text-sm transition-colors select-none outline-none
data-[size=default]:h-8 data-[size=sm]:h-7
data-[size=sm]:rounded-[min(var(--radius-md),10px)]
*:data-[slot=select-value]:gap-1.5
[&_svg:not([class*='size-'])]:size-4
flex w-fit items-center justify-between whitespace-nowrap
disabled:cursor-not-allowed disabled:opacity-50
*:data-[slot=select-value]:line-clamp-1
*:data-[slot=select-value]:flex
*:data-[slot=select-value]:items-center
[&_svg]:pointer-events-none [&_svg]:shrink-0
```

**Variant 样式**（使用数组格式，与 button.tsx 保持一致）：

```ts
variant: {
  unstyled: [
    "bg-transparent rounded-lg",
    "hover:bg-fill-page-tertiary",
  ],
  bordered: [
    "bg-transparent border border-line-divider-secondary rounded-xl px-3 py-[9px]",
    "hover:bg-fill-page-secondary hover:border-line-divider-primary",
  ],
  filled: [
    "bg-fill-btn-secondary rounded-lg px-3",
    "hover:bg-fill-btn-secondary-hover",
  ],
},
```

```ts
defaultVariants: {
  variant: "unstyled",
},
```

关键决策：
- `bg-transparent`、`hover:bg-fill-page-tertiary`、`rounded-lg` 从基础样式移入各自的 variant，避免 cva variant 之间的样式冲突
- `bordered` 显式设置 `bg-transparent`，明确其非 hover 状态的背景
- `bordered` 的 `py-[9px]` 覆盖基础的 `py-2`（8px），这是设计稿要求的 9px 间距
- WithLabel story 中的 `gap-4` 是该 story 特有的布局需求（label + value 之间的间距），不纳入 `bordered` variant，由调用方通过 `className` 传入

### hideIcon 实现

条件渲染 `SelectPrimitive.Icon`：

```tsx
{!hideIcon && (
  <SelectPrimitive.Icon asChild>
    <ChevronDownIcon className="text-text-tertiary size-4 pointer-events-none" />
  </SelectPrimitive.Icon>
)}
```

### Stories 更新

- `Default`：无变化（`variant` 默认 `unstyled`）
- `WithLabel`：移除手动 className 中的样式类（`border border-line-divider-secondary rounded-xl px-3 py-[9px] hover:bg-fill-page-secondary hover:border-line-divider-primary [&>svg:last-child]:hidden`），改用 `variant="bordered" hideIcon`，保留 `gap-4` 作为 className 传入
- `InputTrigger`：移除手动 className 中的样式类（`rounded-lg bg-fill-btn-secondary px-3 hover:bg-fill-btn-secondary-hover [&>svg:last-child]:hidden`），改用 `variant="filled" hideIcon`，保留 `w-full` 作为 className 传入（`rounded-lg` 已由 `filled` variant 提供，无需重复）

### 影响范围

- 改动文件：`packages/uikit/src/ui/select.tsx`、`packages/uikit/stories/select.stories.tsx`
- `apps/web` 中的 Select 组件引用旧版 `apps/web/src/components/ui/select.tsx`，不受影响
- 导出不变：`selectTriggerVariants` 新增导出，供外部需要组合样式时使用

## 不做的事

- 不改动 SelectContent、SelectItem 等其他子组件
- 不在 variant 中内置 chevron 隐藏逻辑
- 不影响 apps/web 中的旧版 Select 组件
- 不将 `size` 迁移到 cva variant axis（保留现有 data-attribute 方式，避免不必要的变更）
