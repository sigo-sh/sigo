# @sigla/uikit 组合规范

> 来源：shadcn/ui 官方 `skills/shadcn/SKILL.md` 的 **Critical Rules**，已逐条对着咱 `packages/uikit/src/ui/` 实际源码核过——**只保留 API 对得上的**，分歧处按咱版本改写，CLI/registry/preset 那套（依赖 `components.json`，咱没有）整体丢弃。
>
> 前置硬规则不变：**UI 先查 `@sigla/uikit`（`ls packages/uikit/src/ui/` 是唯一权威清单）→ 再查 `@sigla/widgets`**；eslint 拦手写已覆盖的原生原语。本文管的是「用了 uikit 组件之后怎么组合才对」，与「该不该用」互补。
>
> 先读设计系统规则 [`design/project/ds/berth/README.md`](../../../../design/project/ds/berth/README.md)（颜色槽 / 字号 / 控件高度与圆角 / 阴影层级 / 交互态）——本文管组件怎么组合，它管取哪个 token。
>
> 导入走 subpath：`import { Button } from "@sigla/uikit/ui/button"`（包根 `index.ts` 只导 `cn` 与 `patterns/` 模式组件：`import { PageHeader } from "@sigla/uikit"`，ADR-0223 决策 6）。

## ⚠️ 咱与上游分歧（上游规则在此**作废**，按下面写）

- **Button 图标走 `leftIcon` / `rightIcon` props，不是上游的 `data-icon`。**
  loading 直接用 **`loading` prop**（内置品牌 `LoadingSpinner`），**不要**手动拼 Spinner + `disabled`。
  ```tsx
  // ✅ 咱的 Button
  <Button leftIcon={<SearchIcon />} loading={isPending}>Search</Button>
  // ❌ 上游写法（咱 Button 没有 data-icon，会失效）
  <Button><SearchIcon data-icon="inline-start" />Search</Button>
  ```
- **图标不假设 `lucide-react`。** 业务图标走 svgr 的 `Icon` 组件（`@sigla/uikit/ui/icon`，吃 SVG-as-component）。上游「iconLibrary 决定 import」「图标作为对象传 `icon={CheckIcon}`」不通用——按 `icon.tsx` 实际签名来。
- **写操作反馈用 `submitToast`（`@sigla/uikit/ui/submit-toast`），不是裸 `toast()`。**
  它是镜像 HL 官方「提交起 loading → HTTP ack 原地落地 success/error/warning」的领域原语（ADR-0032）。底座确实是 sonner，但**别绕过 `submitToast` 直接 `sonner.toast()`**。

## ✅ 表单（API 已核对存在：`field.tsx` / `input-group.tsx`）

- **表单布局用 `FieldGroup` + `Field`，禁裸 `div` + `space-y-*` / `grid gap-*`。**
- **`InputGroup` 内部用 `InputGroupInput` / `InputGroupTextarea`**，禁直接塞 `Input` / `Textarea`；输入框内的按钮用 `InputGroupAddon` + `InputGroupButton`。
- **2–7 个互斥选项用 `ToggleGroup` + `ToggleGroupItem`**（radix 版已存在），别 `Button` 循环 + 手写 active 态。
- **相关 checkbox/radio 分组用 `FieldSet` + `FieldLegend`**，别 `div` + 标题。
- **校验态：`Field` 上 `data-invalid`，控件上 `aria-invalid`**（`field.tsx` 已按 `data-[invalid=true]` 出样式）。禁用态：`Field` 上 `data-disabled`，控件上 `disabled`。
- 复杂表单走 `form.tsx`（react-hook-form `Controller` 桥接）+ `coding-standards` 的 useForm 信号。

```tsx
<FieldGroup>
  <Field data-invalid={!!error}>
    <FieldLabel htmlFor="size">Size</FieldLabel>
    <InputGroup>
      <InputGroupInput id="size" aria-invalid={!!error} />
      <InputGroupAddon>USDC</InputGroupAddon>
    </InputGroup>
    {error && <FieldError>{error}</FieldError>}
  </Field>
</FieldGroup>
```

## ✅ 组件结构（已核对）

- **子项必须在它的 Group 里**：`SelectItem`→`SelectGroup`、`DropdownMenuItem`→`DropdownMenuGroup`、`CommandItem`→`CommandGroup`、`TabsTrigger`→`TabsList`。
- **自定义 trigger 用 `asChild`**（咱是 **radix** 底座，34 个组件用 `radix-ui`，无 base-ui，所以是 `asChild` 不是 `render`；`Button` 已支持 `asChild`）。
- **Dialog / Sheet / Drawer 必须有 Title**（`DialogTitle` / `SheetTitle` / `DrawerTitle` 都在）——无障碍要求，纯视觉隐藏用 `className="sr-only"`。
- **`Avatar` 必须配 `AvatarFallback`**（图片加载失败兜底；咱还多了 `AvatarBadge`/`AvatarGroup`）。
- **`Card` 用完整组合**：`CardHeader`/`CardTitle`/`CardDescription`/`CardContent`/`CardFooter`，别全塞 `CardContent`。

## ✅ 优先用组件而非自定义 markup（已核对存在）

| 别手写 | 用 uikit |
| --- | --- |
| 样式化的提示 div | `Alert` |
| 自定义空状态 markup | `Empty`（+ `EmptyTitle`/`EmptyDescription`/`EmptyMedia`） |
| `<hr>` / `border-t` 的 div | `Separator` |
| `animate-pulse` 占位 div | `Skeleton` |
| 样式化的状态 span | `Badge` |
| 自己转的 spinner | `Spinner`（或 `Button` 的 `loading`） |

## ✅ Tailwind 样式约定（框架无关，`button.tsx` 自身已遵守 = 房规）

- **`className` 只管布局，不覆盖组件配色/字号**（颜色走 variant，别在外面改）。
- **间距用 `flex gap-*`，禁 `space-x-*` / `space-y-*`**；纵向栈 `flex flex-col gap-*`。
- **等宽高用 `size-*`**（`size-10`），不用 `w-10 h-10`。
- **语义色 token**：`bg-primary` / `text-muted-foreground` / `bg-background`，**禁** `bg-blue-500` 这类裸值，**禁**手写 `dark:` 覆盖。
- **截断用 `truncate`**，不堆 `overflow-hidden text-ellipsis whitespace-nowrap`。
- **条件 class 用 `cn()`**（`@sigla/uikit`），别手拼模板字符串三元。
- **overlay 组件（Dialog/Sheet/Popover…）不手写 `z-index`**，它们自管层叠。
- **弹窗宽度只用 `size` 档位**：`DialogContent size="default"`（480，缺省）| `"lg"`（560，多列 / 分享卡）| `"xl"`（720，宽表格）；`*DialogContent` 的 className 禁传 `max-w-*` / `w-*`（lint 闸，ADR-0166）。
- 内置 variant/size 优先（`variant="outline"`、`size="sm"`），别为已有 variant 另写样式。

## ✅ 从设计稿还原时（ADR-0061 契约）

设计稿 = 票面钉住的 Sigla Design canvas artboard（`.dc.html`，读法与漂移判据见 [`docs/agents/issue-tracker.md`](../../../../docs/agents/issue-tracker.md)「设计稿交接与读取」，ADR-0190 / 0191）。artboard 已经用 Sigla design system 的 token（`var(--card)`、`var(--muted-foreground)`）和真组件（`<x-import component-from-global-scope="Berth.Select">` = uikit `Select`），所以映射多数是一一对应：`var(--x)` → 语义类 `bg-x` / `text-x`，`Sigla.X` → `@sigla/uikit/ui/<kebab>` 的 `X`。但它仍是 inline `style="…"` + 定死 px 的设计稿表达，**不是**本仓库的代码 idiom。旧的 JSX 快照（`T.*` JS token 对象、写死 `rgba()` 阴影）只在归档里，不再作判官。**mockup 是「视觉意图参考」，不是「像素真相源」——theme.css 语义 token + uikit/widgets 组件永远赢。**

**两轴分治**（别让「100% 还原」把两种东西搅在一起）：

- **轴一 · 结构/布局/信息层级/间距节奏/交互形态 → 高保真照 mockup。** 哪些块、怎么排、谁大谁小、tab 还是下拉、点了弹什么 = 设计意图本体，贴着 mockup 还原。
- **轴二 · 色彩/表面/阴影/边框/字体族/具体 px/圆角 → 让位 token/组件。** 用语义类翻译，**预期**与 mockup 有肉眼可辨色差/间距差（语义槽 oklch、组件默认 padding 不会跟写死 px 逐点相等）。

**执行清单**（写代码前照走）：

1. **先查体系再动手**：`ls packages/uikit/src/ui/`（组件清单）+ 扫 `packages/uikit/src/styles/theme.css`（语义槽）+ `docs/design-system/token-migration-map.md §3`（命名空间扩展集）。
2. **映射，不照搬**：mockup 的 `T.panelHi` → `bg-card`/`bg-muted`；写死阴影 → `shadow-overlay`；定死 px → 组件默认间距；`T.up/T.down` → `text-long`/`text-short`。**禁**把 inline `style={{ color:'#…' }}` / 写死 hex 端进壳（eslint 探针拦颜色；见下）。
3. **交互意图优先于像素**：mockup 画的 bespoke segmented，uikit `Tabs` 略不同**也用 `Tabs`**——要的是交互意图保真，不是手搓复合件。
4. **确实缺 → 扩展，禁就地写死**：`ls`+扫槽后确认体系确无对应物，才走扩展。缺**命名 token** → 进 `theme.css`（按 §3 命名空间化）；缺**复合件** → 进 uikit/widgets。**务实档**：跨页复用 ≥2 或明显缺失层级才进公共层；**真·一次性**特例可就地写死，但必须 `// eslint-disable-next-line no-restricted-syntax -- 特例:<理由>` 标注（供巡检收编）。
5. **验收禁 pixel-diff 对 mockup**：轴二本就该偏离 mockup，像素级 diff 会把合规的 token 替换误报成 bug。验收 = 「轴一结构对齐 + 轴二走了 token」的浏览器（`verify` skill）/ 人工肉眼过。

> 机器闸（**只兜高频场景，非完备色闸**）：`apps/web/src/**` + `packages/widgets/src/**` + `packages/uikit/src/**` 三条 eslint `no-restricted-syntax` selector——① **className Tailwind arbitrary 色值**（`bg-[#hex]`/`shadow-[…rgba…]`，**本仓库主泄漏向量**）；② **Tailwind 内置调色板色阶**（`text-emerald-500`/`ring-red-500`——裸色阶非语义 token！买卖色必走 `text-long`/`text-short`、错误态 `ring-destructive`）；③ inline `style={{}}` 直接颜色字面量。阴影别写 `shadow-[…rgba…]`，用 `shadow-overlay`（浮层）/ `shadow-modal`（弹窗）；`hsl(var(--token))` 包裹放行。**刻意漏抓**（交 §5 人工验收）：命名色（`crimson`）、经 `T.*` 对象间接的 hex、TradingView 等外部系统必需的具体 hex、px/尺寸、动态拼接、**轴一结构欠还原**（漏画头像/标签，无法机器判定）。别以为过了闸就干净——§5 肉眼验收才是主闸。

## ❌ 丢弃（与咱架构不符，别引入）

- `components.json` / `npx shadcn add|search|init|preset|apply` / registry 选择 / `--diff` 升级流——咱组件已 vendored 进 `packages/uikit`，不走 per-app CLI。要新增/升级 uikit 原语时，直接改 `packages/uikit/src/ui/`，按需参考上游 docs，**不跑 CLI**。
