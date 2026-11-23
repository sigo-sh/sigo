# 跨平台对齐判定规则

Web 是能力基准，Mobile 是审计对象；比较的是**能力契约**，不是组件树或像素复制。

## 证据阶梯

结论按以下优先级取证：

1. 双端真实可达 UI 与操作结果；
2. 可执行 route、handler、mutation 和 authoritative readback；
3. 本轮真实运行过的 E2E / Maestro flow；
4. 源码静态形状；
5. 注释、README、PRD 与旧票描述。

低阶证据只能发现候选或解释根因，不能推翻高阶实测。尤其注意：

- 有组件、有文案、有 hook，不代表用户能到达或提交成功；
- 一张截图里没看到，不代表搜索、滚动、状态门或另一入口下不存在；
- 冻结 PRD 里的 deferred 是历史范围证据，不是当前线上事实；
- Web testnet 与本地 Web 源码可能不是同一部署，线上行为优先，源码只作诊断。

## 五种终态

### `aligned`

同一前置状态下，入口或等价入口可达，字段语义、校验、金融结果、反馈与持久化一致。实时行情允许 tick 差；公式性静态量须按同一 wire 状态对拍。

### `native-equivalent`

平台表达不同，但用户任务、信息和结果完整。例如：

- Web 表格变 Mobile 卡片；
- hover tooltip 变点击详情；
- Dialog 变 Bottom Sheet；
- 桌面多栏同时展示变原生分屏或 push route；
- 浏览器快捷键、拖拽 resize、左右栏布局在 Mobile 无直接对应，但核心能力有原生入口。

必须写出等价路径与结果，不能用「平台不同」笼统豁免字段或动作缺失。

### `gap`

Web 能力已线上实测，Mobile 在同状态下缺失或行为偏离，且已排除隐藏入口、selector 问题、fixture 不同和明确裁剪决策。

- Mobile 完全没有用户路径，且没有明确 out-of-scope 决策：`Feature`；
- 入口存在但不可达、数据/校验/提交/回显错误：`bug`；
- 核心任务完整，仅可发现性、视觉、动画、无障碍或原生体验明显较差：`Improvement`。

持久化丢失、错误零值、静默失败、按钮假动作和提交结果错误通常是 Bug，不因表面属于 UX 就降为 Improvement。

### `intentional-or-na`

能力对原生平台不适用，或有当前有效的产品/架构决策明确裁剪。必须附决策来源；旧 PRD、Canceled 票或代码注释只能触发待裁决，不能单独证明当前仍 intentional。

### `blocked`

缺少 selector、认证、签名、资金、账户状态、网络 fixture、可控运行条件，或 `observe` 模式禁止执行所需写动作。记录：尝试过什么、在哪一步停、解除条件是什么。用 `blocked-selector` / `blocked-auth` / `blocked-state` / `blocked-live` 表明原因；blocked 不计入「已实测」，也不能开成产品 gap。

`code-only-candidate` 是过程态，不是终态；静态代码候选必须经 Mobile 实测转成上述五类之一。

## 判定护栏

- **同状态**：双端必须是同一 market、账户模式、身份/写门、仓位/挂单和输入；状态不一致时只记录观察，不定性。
- **静态量优先**：先对 entry price、position size、leverage、order fields 等稳定量；PnL、mark、spread 等实时量取同 wire 状态或连续采样。
- **显示与提交分层**：确认页数字、HL `/info` 回读、Mobile toast/列表/仓位分别记录。显示错但提交对仍是 gap；UI 显示成功但 wire 无变化是更严重的 gap。
- **计数与渲染分验**：tab/count 有数据但列表为空，是独立缺陷信号。
- **诚实空值**：Web 显示 `--` / `N/A` 而 Mobile 用 `0` 顶替未知金融值，判 Bug。
- **缺失证明有正对照**：用同一 Maestro selector/交互方式先证明相邻可用控件能被发现；否则可能只是 a11y 暴露问题。
- **原生可达性也是能力**：代码接了 handler 但正常用户路径到不了，仍是 Bug；仅调试 deeplink 可达不能替代产品入口。
- **Web 基准存疑**：Web 与 HL 官方文档或 wire 冲突时不开 Mobile gap；列入待裁决，并按影响决定是否另报 Web 问题。
- **历史票不是真相**：Done 票必须在线复验；修复只在未部署分支是幽灵 Done，曾修复又失败是回归。
- **模式不偷换**：`observe` 的最后安全边界之后统一记 `blocked-live`；代码显示 mutation 存在，只能证明动作危险，不能冒充提交结果已测。

## Coverage 计数

- `应测 M`：本轮 surfaces 要求的全部格；
- `N/A K`：有明确平台或产品依据的 `intentional-or-na`；
- `已实测 N`：只含 `aligned`、`native-equivalent`、`gap`；
- `blocked B`：所有 blocker；
- 必须满足 `N + K + B = M`，不能把 blocked 藏进已实测或 N/A。

## 票正文模板

```md
审计：Web → Native Mobile Trade Parity（YYYY-MM-DD）

Web 基准：
Mobile 实际：
相同前置状态：

复现步骤：
1.

预期（能力/语义，不要求照搬布局）：
实际：

HL /info 或 wire 回读：
代码映射（仅诊断证据）：
影响：
AC：

证据环境：Web URL/时间/viewport；Mobile SHA/设备/iOS
证据路径：
```

关键文本、数值和回读必须写进票正文；本地截图不能成为唯一证据。
