# uikit 迁移下半场设计

## 背景

`apps/web` 历史上基于 shadcn 风格的 `@/components/ui/*` 本地组件构建。`packages/uikit` 作为共享组件库成熟后,我们已将 `@/components/ui/tabs` 迁移至 `@sigla/uikit/ui/tabs`(feature/migrate-uikit-component 分支),该轮暴露了 4 类陷阱(基类差异、Wrapper 放大效应、`h-full` 缺失、下游 `after:` prop 冲突),并把教训沉淀在 `.claude/skills/migrate-uikit-component` 中。

`apps/web/src/components/ui/` 还剩 7 个旧组件族未迁完(涉及 ~329 处 import、~282 个文件):

```
dialog / dropdown-menu / popover / select / sheet / toast / tooltip
```

本设计规划剩余 7 个组件的迁移策略。

## 目标

**安全完成新组件库迁移,不破坏业务逻辑或隐藏 bug。** 优先级:安全 > 速度。

具体:
- `apps/web/src/components/ui/` 除 toast 外全部清空
- 全项目 `grep @/components/ui/` 除 toast 外零引用
- 迁移过程零本项目相关的生产新增 error

## 非目标

- 不顺势优化组件 API(`loading` prop、`leftIcon` 等);机会点记入 `apps/web/docs/migration-followups.md` 后续处理
- 不做 UI 视觉重设计;纯 import-only 迁移,视觉像素级对齐 testnet
- 不扩展组件能力(如给 Select 加 virtual scroll)
- **Toast 不属于本项目**(sonner 是 API 范式切换,非 import-only),独立立项

## 批次结构

6 个批次,按风险递增,每批独立 branch + 独立 MR + 独立合并。

| # | Batch | 组件 | 估 callsite | 主要风险 |
|---|---|---|---|---|
| 1 | `batch-tooltip-popover` | tooltip, popover | ~35 | 无状态,验证新 skill 流程 |
| 2 | `batch-sheet` | sheet | ~15 | Portal / overlay / focus trap,**作为 Dialog 等比例预演** |
| 3 | `batch-menus` | dropdown-menu, select | ~70 | focus/键盘态、Portal、form 字段 |
| 4a | `batch-dialog-sentinel` | dialog(3-5 个金融关键) | 3-5 | 表单态保持、onOpenChange 时机、交易 flow 阻塞 |
| 4b | `batch-dialog-bulk` | dialog(剩余 ~125 个) | ~125 | 规模风险 |
| 5 | `batch-toast`(**独立立项**) | toast + toaster + use-toast + sonner | ~10 | API 范式切换,非本项目范围 |

**Batch 1 作用**:用低风险组件验证新流程(基类对比表 + wrapper QA + testnet 部署门),有不足立刻迭代 skill。

**Batch 2 作用**:Sheet 与 Dialog 共享 Portal/overlay/focus trap 模式,作为 Dialog 的等比例预演。Sheet 的坑提前暴露,Dialog 继承已验证的补偿模板。

**Batch 4a 作用**:金融哨兵——挑 5 个交易关键 Dialog 专门做行为 QA(而非仅视觉);过关后再批量迁移剩余 125 个。推荐哨兵(待项目 owner 签字):

1. `DialogTPSLList` / `DialogPositionTPSL`(止盈止损)
2. `DialogClosePosition` / `DialogClosePositionByMarket`(平仓)
3. `perpetuals/components/withdraw/` Dialog(提现)
4. `segmentOrders/SegmentOrdersPreviewDialog`(下单确认)
5. `DialogCrossValue` 或 `useUpdateLeverage` 关联 Dialog(改杠杆)

哨兵清单签字未收到前 Batch 4a 不能启动。

**批次间节奏**:每批合并前走完下面的 testnet 门,过关再合 main。合完立即开下一批 branch,不使用挂钟等待窗。

**MR 合并规则**:**每批 PR 必须 squash-merge**,保证回滚时 `git revert` 针对单一 commit。

**总预估**(按 callsite × 约 10 min 编辑 + 基础 QA,规模差异显式):

| Batch | callsite | 迁移 | QA + testnet | 小计 |
|---|---|---|---|---|
| 1 | ~35 | 0.5d | 0.5d | 1d |
| 2 | ~15 | 0.25d | 0.5d | 0.75d |
| 3 | ~70 | 1d | 0.75d | 1.75d |
| 4a | ~5 | 0.5d | 1.5d(含行为 QA + 灰度) | 2d |
| 4b | ~125 | 2.5d | 1d | 3.5d |
| **合计** | | | | **~9d 人力 / ~2 周日历(含 testnet 等待)** |

## 每批次工作流

### 标准流程(适用 Batch 1 / 2 / 3 / 4b)

**Step 0 — 前置产出(PR blocker)**

进入编码前必须产出两份文档,入 PR 描述:

1. **基类对比表** — 对照 `apps/web/src/components/ui/<name>.tsx` 和 `packages/uikit/src/ui/<name>.tsx`,逐行列出 uikit 相对旧版**多了 / 少了**什么 Tailwind 工具类。每行标 "wrapper 需补偿 / 调用点自行处理 / 不需要动"。Tabs 的 `h-full` / `flex-1` / `after:opacity-0` 陷阱,事前列表就不会漏。
2. **Wrapper 清单** — 全项目 grep 本组件的自定义 wrapper(如 `components/Tooltip.tsx`、`components/v2/Select.tsx` 等),标注每个 wrapper 的下游调用方数量和 className prop 透传模式。

**Step 1 — 迁移顺序强制**

1. Wrapper 先迁(带 Step 0 对照表里标的所有补偿)
2. 直接 callsite 后迁
3. grep 下游调用方的 `triggerClassName=.*after:` / `contentClassName=.*border` 等 prop 透传,按场景 A 模板重写

**Step 2 — 三道验证门**

- `pnpm install`(如 package.json 改了)
- `pnpm --filter web exec tsc --noEmit` 零错
- `grep @/components/ui/<name>` 排除老文件后零引用

**Step 3 — 视觉 + testnet 门**

- `pnpm dev` 抽查 ≥3 个不同视觉上下文的下游页面,对照 testnet 基线
- 合 main 前,将 feature branch 部署到 testnet(前置依赖:`deploy-pre` skill / 部署 workflow 支持 feature branch → testnet 部署;**若无此能力则降级为 staging / 本地 smoke**,见下)
- **Smoke test 清单**由迁移 author 提供,至少覆盖:(a) 被迁移组件的 3+ 下游页面完整功能流;(b) 登录 → 切换账号 → 登出闭环;(c) 金融批次额外加"下一笔测试单 → 查看订单 → 撤单"。由 author 自测,复杂批次(4a/4b)加一名 peer 复跑
- **观察窗口**:testnet 部署后观察 **≥2 小时真实用户流量**(或 30 个有效 session,以先到者为准),无本批组件相关新增报错
- 全过才合 main。不达标就修回,不等时间

**降级方案**:如果 testnet 不支持 feature-branch 独立部署,用 staging 或 `pnpm dev` + 手动 smoke 代替。Batch 1 kick off 前由项目 owner 与 DevOps 确认并回写到本文档;意见不一致时由 engineering lead 裁决。Owner 负责回写本节与开放问题 #1 的结论。

**Step 4 — 收尾**

- 同 PR 删除旧组件文件
- 新陷阱当场追加到 `migrate-uikit-component` skill
- `migration-followups.md` 记录可用新 prop 优化的位置

### Batch 4a 金融哨兵额外门

**Batch 4a 同样走完上面的"标准流程"全部 5 步**,在其基础上**再加**以下三条:

- **行为 QA 清单**(非仅视觉):表单字段填入 → 切 tab / 关闭 / 重开 → 字段状态是否保留?`onOpenChange` 回调触发时机是否与原来一致?Escape / click-outside 行为?行为 QA 每一项在 PR 描述里勾选记录
- **双人 review**:一人看代码,一人沿 QA 清单操作 UI
- **灰度部署**:先对内部账号开放,24h 观察内部反馈 无异后再全量

## 风险管理与回滚

### 批次内回滚

**触发条件**(满足任一立即回滚):
- 生产新增本批相关 error
- 用户报告根因定位到本批迁移的视觉/业务问题
- 金融关键路径(下单/平仓/提现/TPSL)任何异常

**回滚动作**:
- `git revert` 整批 merge commit(避免单文件留尾)
- 立即开 hotfix branch,从 revert commit 分出
- hotfix 上修问题 → 复查原 PR 基类对比表漏项 → 补入 skill
- 重跑三道验证门后合 main

### 跨批次熔断

某批 revert 发生后,下一批自动推迟:

1. 回顾 revert 原因:系统性(skill 没覆盖)vs 个案(执行疏漏)
2. 系统性 → 暂停计划,先更新 skill / 流程
3. 个案 → 可继续,但下一批前置步骤加 peer review

### 可预见高风险点

| 风险 | 批次 | 对冲 |
|---|---|---|
| Portal 渲染 z-index 变化 | Batch 2, 4a, 4b | 前置 grep `z-[9999]` / `portal` 自定义 |
| 表单字段 controlled/uncontrolled 切换 | Batch 3, 4a | 金融哨兵优先验 |
| Focus trap 行为差异 | Batch 2, 4a, 4b | 手动键盘测试,不只鼠标 |
| Toast queue 消息丢失 | Batch 5(独立) | 独立项目单独处理 |

## 交付物

每批次固定三件,入 PR 描述或 commit:

1. **基类对比表**(Markdown 表格,入 PR body)
2. **Wrapper 清单 + 补偿映射**(哪个 wrapper 补了什么类,哪些下游调用方改了什么)
3. **QA 记录**:≥3 视觉上下文页面的 before/after 截图;Batch 4a 加行为 QA 清单勾选

## Skill 演进

`migrate-uikit-component` skill 每批次结束时必须检视并更新:

- 本批次是否有反复踩 3-4 次才发现的模式?→ 加到"场景"章节
- 本批次是否有调用点命名规律(如 `XxxDialog.tsx` 一定带 form state)?→ 加到前置审计 checklist
- 本批次是否暴露了 wrapper 识别盲区?→ 更新 grep 命令模板

**Skill 的 commit 跟迁移代码同 PR,不另开。避免 skill 更新滞后。**

## 完工标准

主体宣告完成的硬标准(缺一不可):

1. `apps/web/src/components/ui/` 除 toast 相关 3 个文件外全部删除
2. `grep @/components/ui/` 全项目除 toast 外零引用
3. **Batch 4b 合并后连续 72h**,生产无本次迁移相关新增 error
4. `migrate-uikit-component` skill 涵盖 ≥8 个"场景"章节(Tabs 贡献 4 个,剩余批次再贡献 ≥4 个)
5. `migration-followups.md` 已归档后续优化项,非本项目阻塞项

**Toast 独立立项**:在完工报告里标记 "Toast 需 API 重构,独立项目跟进"作为 follow-up。

## 开放问题

每项附 **Owner** 和 **最晚解决节点**,否则视为工作阻塞:

| # | 问题 | Owner | 最晚解决节点 |
|---|---|---|---|
| 1 | testnet 部署机制:feature branch 是否能独立部署?若不能,采用何种降级(staging / 本地 smoke)? | 项目 owner + DevOps | Batch 1 kick off 前 |
| 2 | Batch 4a 金融哨兵 Dialog 最终选型(见"批次结构"节推荐 5 个) | 项目 owner(+ 交易团队 review) | Batch 4a kick off 前(即 Batch 3 合并 testnet 验证中就应开始讨论) |
| 3 | Toast 独立立项时间:紧跟本项目之后 / 排入下季度 / 无限期后移 | 项目 owner | 本项目完工报告发出前 |

开放问题未解决时,对应批次不得启动。
