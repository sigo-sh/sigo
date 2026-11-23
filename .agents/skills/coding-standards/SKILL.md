---
name: coding-standards
description: TypeScript 和 React 编码硬规范。**写 / 修改 .ts / .tsx 文件前必激活**——包括：新建组件 / 拆分组件 / 提取 hook / 写 useEffect / 写 useState / 用 useForm / 加 React Query / 写 Zustand store / 加 i18n 文案 / 设计 props / 写表单校验 / 处理金融数值 / 写动画（motion / AnimatePresence / CSS transition / Reanimated）。提供 useEffect 决策树、API 必经 hook（HL 走 SDK/hl-acl、非 HL 走 ky+React Query，endpoint<2~3 不建 createApi）、React Compiler 不要手动 memo、Props/Hook/文件命名、表单 Hook 提取信号、文件大小阈值等强约束。**写 / 改 UI（web 与 mobile）先读 design/project/ds/berth/README.md**（设计系统规则：颜色槽、字号阶梯、控件高度与圆角、阴影层级、交互态）。**用 @sigla/uikit 组件（表单 Field/InputGroup、Button leftIcon+loading、submitToast、Dialog/Card 组合、Tailwind gap/size/语义色）必读 references/uikit-composition.md**。**写 / 改动画（两壳）必读 references/animation.md**（motion 只经 @sigla/uikit/motion、动效 token、不过冲、减少动态效果）。**违反规范的写法不能输出**——若代码与规范冲突，先读 references/<topic>.md 再动手，不要凭训练记忆写 React/TS 代码。Skip：纯文档 / 纯 CSS / 纯配置改动。
---

# 编码标准与最佳实践

## 核心原则

| 原则           | 说明                                     |
| -------------- | ---------------------------------------- |
| **可读性优先** | 代码被阅读的次数多于被编写的次数         |
| **KISS**       | 最简单的解决方案就是有效的，避免过度工程 |
| **DRY**        | 将通用逻辑提取到函数中，避免复制粘贴     |
| **YAGNI**      | 不要构建不需要的功能                     |

## 详细规范

- [references/typescript.md](references/typescript.md) - 命名、类型、模块、async/await
- [references/react.md](references/react.md) - 组件、Hooks、useEffect、API（React Query）、表单、i18n、性能优化
- [design/project/ds/berth/README.md](../../../design/project/ds/berth/README.md) - **写 / 改 UI 先读（两壳）**：Sigla Design System 规则——无主色、颜色槽用法、字号阶梯、控件高度与 `radiusForHeight`、阴影与 z 刻度、交互态、文案口吻；token 由 `packages/design-tokens` 生成（ADR-0184），镜像只读
- [references/uikit-composition.md](references/uikit-composition.md) - **@sigla/uikit 组合规范**：表单（FieldGroup/InputGroup/ToggleGroup）、结构（Group/Title/Card）、Button 用 leftIcon+loading 非 data-icon、submitToast、Tailwind gap/size/语义色约定
- [references/animation.md](references/animation.md) - **写 / 改动画（两壳）**：web motion 只经 `@sigla/uikit/motion` 与 `m`、CSS 还是 motion、动效 token（时长 / 缓动 / 弹簧）、不过冲、减少动态效果、性能、权威源顺序
- [references/testing.md](references/testing.md) - 测试金字塔、单元测试、组件测试、Mock
- [references/error-handling.md](references/error-handling.md) - 错误边界、边界条件、防御性编程
- [references/security.md](references/security.md) - XSS 防护、敏感数据处理、输入验证
- [references/financial-arithmetic.md](references/financial-arithmetic.md) - **金融数值（金额/价格/数量/PnL）必须全程 BigNumber**，禁止 Number 算术 + ceil 取整漂移

## 代码异味速查

> 下表是**重构信号**（craft 阈值，超了该考虑拆）；eslint `max-lines: 500`（warn）是**硬上限兜底**，两者不冲突：500 是绝对天花板，下表是更早的「该动手了」提示。

| 异味           | 阈值    | 解决方案         |
| -------------- | ------- | ---------------- |
| 大组件         | >200 行 | 拆分组件         |
| 大工具文件     | >100 行 | 按功能拆分文件   |
| 长函数         | >50 行  | 拆分成小函数     |
| useState 过多  | >5 个   | 提取 Hook 或拆分 |
| useEffect 过多 | >3 个   | 提取到独立 Hook  |
| 深嵌套         | >4 层   | 尽早返回         |
| Props 过多     | >7 个   | 合并为对象或拆分 |
| Props 透传     | >2 层   | 使用 Context     |

## 提取 Hook 信号

当组件包含以下任一情况时，**必须**提取自定义 Hook：

| 信号               | 判断标准                             | 重构方向                      |
| ------------------ | ------------------------------------ | ----------------------------- |
| 多个关联 useEffect | ≥2 个 useEffect 处理同一业务         | 提取为 `use<Feature>` Hook    |
| 表单逻辑内嵌       | useForm + reset + watch + 自定义提交 | 提取为 `use<Entity>Form` Hook |
| 状态+副作用耦合    | useState + useEffect 共同管理数据流  | 提取为自定义 Hook             |
| 可复用的有状态逻辑 | 状态逻辑在多处重复或明显可复用       | 提取为共享 Hook               |

## 注释规范

| 场景                 | 是否需要注释 | 说明                              |
| -------------------- | ------------ | --------------------------------- |
| 复杂业务逻辑         | 必须         | 解释 why，不解释 what             |
| 临时方案 / Tech Debt | 必须         | `// TODO: xxx` 或 `// FIXME: xxx` |
| Hack / Workaround    | 必须         | 说明原因和移除条件                |
| 自解释的代码         | 不需要       | 好的命名胜过注释                  |

```typescript
// 使用 BigNumber 避免 JS 浮点数精度问题
const total = new BigNumber(price).times(amount);

// TODO: 等后端支持批量接口后重构为单次请求
for (const order of orders) {
  await submitOrder(order);
}
```
