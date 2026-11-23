# Unified-Asset 提现 State 梳理报告

> 调研日期：2026-04-25
> 调研范围：`apps/web/src/modules/unified-asset/`（提现相关）
> 目的：枚举所有提现相关 state，识别重复/坏味道，为后续重构提供依据

---

## 一、整体分层概览

```
WithdrawDialog (withdraw/index.tsx)         ← Dialog 生命周期 + 子弹窗调度
   │
   ├─ useWithdraw (withdraw/hooks/useWithdraw.ts)  ← 业务核心 state + 派生值 + handler 注册表
   │
   └─ Withdraw (components/Withdraw/Withdraw.tsx)  ← 纯 UI 壳（无 state）
        │
        └─ WithdrawView (components/Withdraw/evm/index.tsx)  ← 表单 state（与 useWithdraw 镜像）
             │
             └─ WalletView (components/Withdraw/evm/WalletView.tsx)  ← 输入框 UX 微状态

Handler 层（无状态）：
  withdraw/perp-v1/useV1WithdrawHandler.ts
  withdraw/perp-v2/useV2WithdrawHandler.ts
  withdraw/spot/useSpotWithdrawHandler.ts
```

---

## 二、WithdrawDialog 层

**文件**：`withdraw/index.tsx`
**职责**：对话框生命周期 + 子弹窗调度。所有状态通过 `useState` 管理。

| State | 类型 | 作用 | 来源 / 触发 |
|---|---|---|---|
| `isOpen` | `boolean` | 主弹窗显隐 | `open-withdraw-dialog` 事件打开，`close-withdraw-dialog` / `onClose` 关闭 |
| `isLoading` | `boolean` | 全局 Loading 遮罩 | `set-withdraw-loading` 事件 |
| `options` | `OpenWithdrawOptions` | 打开时的入参（账户类型、默认链/币、回调等） | 由 `open-withdraw-dialog` 事件 detail 注入 |
| `withdrawPending` | `boolean` | 提现请求 in-flight | useWithdraw → `submitting` 透传 |
| `currentDefaultAccountType` | `AccountType` | 当前默认账户切换记忆 | options 同步 |
| `withdrawSuccessDialogOpen` | `boolean` | 成功引导弹窗显隐 | 提现成功回调触发 |
| `addNetworkDialogOpen` | `boolean` | "添加网络"子弹窗显隐 | 子组件 `onAddNetwork` 触发 |
| `addNetworkChainId` | `number \| null` | 待添加的链 ID | 同上 |
| `addNetworkChainMeta` | `ChainMeta \| null` | 待添加的链元信息 | 同上 |

**小计**：9 个 useState。

---

## 三、useWithdraw 层（业务核心）

**文件**：`withdraw/hooks/useWithdraw.ts`
**职责**：用户选择 + 派生数据 + 提交状态 + handler 注册表。

### 3.1 原始 state（useState）

| State | 类型 | 作用 |
|---|---|---|
| `curSelectToken` | `string` | 当前选中币种 symbol |
| `curSelectChain` | `number` | 当前选中链 ID |
| `fast` | `boolean` | 是否启用快速提现 |
| `withdrawAmount` | `string` | 用户输入金额 |
| `dlgVisible` | `boolean` | 内部子弹窗显隐（确认 / 选币等） |
| `submitting` | `boolean` | 提交中标记（透传给 Dialog 层） |
| `receiverAddress` | `string` | 提现接收地址（仅 EVM 场景） |

**小计**：7 个 useState。

### 3.2 Refs

| Ref | 作用 |
|---|---|
| `handleWithdrawRef` | V1 Perp 提现 handler 注册槽 |
| `handlePerpV2WithdrawRef` | V2 Perp 提现 handler 注册槽 |
| `spotWithdrawRef` | Spot 提现 handler 注册槽 |
| `prevActiveChainIdRef` | 记录上一次链 ID，用于切链 effect |

### 3.3 派生值（useMemo）

| 类别 | 派生值 |
|---|---|
| 链 | `chains`、`currentActiveChain`、`selectedChainModel`、`isMainChain`、`currentChainContractAddress` |
| Token | `currentActiveChainTokens`、`tokenInfo`、`strictTokenInfo`、`frontendTokenConfig` |
| 金额校验 | `withdrawAmountTooSmall`、`withdrawAmountTooLarge` |
| 余额 | `balancesData`、`walletBalance`、`nextWalletBalance`、`maxAvailable` |
| 费用 | `fee`、`speed`、`totalCost` |
| 能力 | `isAllowAaWithdraw` |

---

## 四、WithdrawView 层（表单 UI）

**文件**：`components/Withdraw/evm/index.tsx`
**职责**：表单 UI 状态。**与 useWithdraw 中的 state 存在镜像**。

| State | 类型 | 作用 | 与 useWithdraw 关系 |
|---|---|---|---|
| `accountType` | `AccountType` | 账户类型 | 仅 View 层 |
| `withdrawMode` | `'evm' \| 'mpc' \| null` | 提现模式（EVM 钱包 / MPC 钱包） | 仅 View 层 |
| `selectedChainId` | `number` | 链 ID | **与 `curSelectChain` 重复** |
| `selectedTokenSymbol` | `string` | 币种 | **与 `curSelectToken` 重复** |
| `withdrawAmount` | `string` | 金额 | **与 `useWithdraw.withdrawAmount` 重复** |
| `receiverAddress` | `string` | 收款地址 | **与 `useWithdraw.receiverAddress` 重复** |

### Refs

| Ref | 作用 |
|---|---|
| `isInitialMount` | 区分首次挂载 vs 后续更新，避免初始 effect 抖动 |
| `prevTokenSymbol` | 监测 token 变化触发联动 |
| `prevChainId` | 监测 chain 变化触发联动 |

**小计**：6 个 useState + 3 个 useRef。

---

## 五、WalletView 层（输入框 UX）

**文件**：`components/Withdraw/evm/WalletView.tsx`
**职责**：地址输入框 UX 微状态。

| State / Ref | 作用 |
|---|---|
| `receiverAddressScrollLeft` | 输入框滚动位置（长地址滚动定位用） |
| `receiverAddressInputRef` | input DOM 引用 |

---

## 六、Handler 层

**文件**：
- `withdraw/perp-v1/useV1WithdrawHandler.ts`
- `withdraw/perp-v2/useV2WithdrawHandler.ts`
- `withdraw/spot/useSpotWithdrawHandler.ts`

三个 handler hook 全部**无状态**，仅用 `useCallback` 包装提交逻辑，通过自定义事件与 Dialog 层通信：
- `close-withdraw-dialog`：成功后关闭
- `set-withdraw-loading`：切换 loading

---

## 七、跨层协调机制

### 7.1 自定义事件（`window.dispatchEvent`）

| 事件 | 方向 | 作用 |
|---|---|---|
| `open-withdraw-dialog` | 外部 → Dialog | 唤起提现弹窗，携带 options |
| `close-withdraw-dialog` | Handler → Dialog | 关闭弹窗 |
| `set-withdraw-loading` | Handler → Dialog | 切换全局 loading |

### 7.2 Ref 注册表

`useWithdraw` 暴露 3 个 ref，由各 Handler hook 注册自己的提交函数，View 层通过这些 ref 触发对应通道的提交：

```
useWithdraw                  Handler                      View
─────────────                ───────                      ────
handleWithdrawRef        ←── useV1WithdrawHandler
handlePerpV2WithdrawRef  ←── useV2WithdrawHandler         ──→ ref.current?.()
spotWithdrawRef          ←── useSpotWithdrawHandler
```

---

## 八、State 总数统计

| 层级 | useState | useRef |
|---|---|---|
| WithdrawDialog | 9 | 0 |
| useWithdraw | 7 | 4 |
| WithdrawView | 6 | 3 |
| WalletView | 1 | 1 |
| Handler × 3 | 0 | 0 |
| **合计** | **23** | **8** |

---

## 九、坏味道与重构建议

### 9.1 State 重复（最严重）

`withdrawAmount` / `curSelectChain` ↔ `selectedChainId` / `curSelectToken` ↔ `selectedTokenSymbol` / `receiverAddress` 在 `useWithdraw` 和 `WithdrawView` 中各存一份，靠 useEffect 双向同步。

**症状**：
- 初始化竞态
- 切换抖动
- 需要 `isInitialMount` / `prevTokenSymbol` / `prevChainId` 之类的"防抖"补丁

**建议**（二选一）：
- **方案 A**：View 完全受控——所有 state 收归 useWithdraw，View 层通过 props 接收
- **方案 B**：useWithdraw 改为参数注入——接受 View 层传入的 amount/chain/token

### 9.2 事件驱动 + ref 注册表混用

关闭弹窗、切 loading 走 CustomEvent，提交走 ref，认知负担高。

**建议**：
- 统一用 Context（推荐：WithdrawContext）
- 或统一走事件总线（`common/eventBus`）
- 让通信路径单一

### 9.3 Dialog 层 9 个 useState

**建议**：
- 合并为 `dialogState`（useReducer）
- 或拆出 `useAddNetworkDialog` / `useWithdrawSuccessDialog` 子 hook

### 9.4 `dlgVisible` 命名歧义

useWithdraw 内的 `dlgVisible` 与 Dialog 层的 `isOpen` 易混淆，且语义并不清晰。

**建议**：重命名为具体语义（如 `confirmDialogVisible`）。

---

## 十、后续行动建议优先级

| 优先级 | 项 | 收益 | 风险 |
|---|---|---|---|
| P0 | 9.1 State 去重 | 消除大量 useEffect 同步代码、移除 isInitialMount 类补丁 | 中等（需重设 props 流） |
| P1 | 9.2 通信路径统一 | 提升可维护性 | 低 |
| P2 | 9.3 Dialog state 合并 | 降低组件复杂度 | 低 |
| P3 | 9.4 命名修复 | 可读性 | 极低 |
