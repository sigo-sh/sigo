# DepositDialog / WithdrawDialog 事件驱动合并方案

> 状态：已批准（2026-04-25）
> 范围：`apps/web/src/modules/unified-asset` + `apps/web/src/shared/chains/AddNetworkGuideDialog.tsx` + `apps/web/src/modules/layout/components/Header.tsx` + `apps/web/src/constants/customEvents.ts`

## 概要（修订版速览）

1. **`constants/customEvents.ts`** 新增 4 个事件键
   - `close-deposit-dialog`（detail: void）
   - `set-deposit-loading`（detail: boolean）
   - `close-withdraw-dialog` / `set-withdraw-loading`（对称）

2. **调用点直接 dispatch（无包装层）**
   与项目既有 `open-deposit-dialog` / `close-internal-transfer-dialog` / `ws-network-*` / `mpc-*` 一致，调用点直接 `window.dispatchEvent(new CustomEvent(CustomEvents["..."], { detail }))`。不新建 `events.ts`、不引入 `dispatchClose*` / `dispatchSet*Loading` 包装函数。

3. **合并 Manager → Dialog 单文件**
   `deposit/index.tsx` 变成完整的 `<DepositDialog />`：
   - 内部 `useState<isOpen, isLoading, options>`（原 Manager 的 state）
   - 3 个 `useEventListener`（open / close / set-loading）
   - 原 Dialog 的业务逻辑（frontendConfig / identities / selection / fee）保留
   - 渲染 `<Deposit />` 组件 + `<AddNetworkGuideDialog />`
   - 内部同步（accountChains / fee）从 `updateDepositOptions` 改为直接 `setOptions`

   `withdraw/index.tsx` 对称重写。

4. **迁移 12 处调用点到事件**

   | 类型 | 文件 |
   | --- | --- |
   | `closeDeposit` | perp-v1/v2/spot DepositHandler、evm view（传参透传）、AddNetworkGuideDialog |
   | `setDepositLoading` | evm view |
   | `closeWithdraw` | perp-v1/v2/spot WithdrawHandler、AddNetworkGuideDialog |
   | `setWithdrawLoading` | useWithdraw.ts、mpcPasswordGate.ts、perp-v1/v2 WithdrawHandler |

5. **删除**
   - `components/Deposit/DepositManager.tsx`
   - `components/Withdraw/WithdrawManager.tsx`
   - `components/Deposit/types` 中 `DepositAPI`
   - `components/Withdraw/types` 中 `WithdrawAPI`
   - `components/index.ts` / `Deposit/index.ts` / `Withdraw/index.ts` 中的 Manager 全家桶导出

6. **`Header.tsx`** 4 个挂载 → 2 个：`<DepositDialog />` + `<WithdrawDialog />`

7. **校验** `pnpm --filter web check-types`

### 与原方案（store + 自由函数 + 单例的 3 文件拆分）对比

- 放弃 `store.ts` + 自由函数 + 单例的 3 文件拆分
- 改为每侧 1 个主 Dialog（无新增辅助文件，调用点直接 dispatch，沿用项目既有事件触发风格）
- 所有跨模块通信统一走 `CustomEvents`，不再有全局 mutable 单例
- 净减约 200 行，公共导出面收缩为 `Deposit/Withdraw` 组件 + `Props/OpenOptions` 类型

---

## 背景与诊断

Header 同时挂 `<DepositManager />` + `<DialogDeposit />`（withdraw 同理）。两者分层耦合：

| 组件 | 文件 | 职责 |
| --- | --- | --- |
| `DepositManager` | `components/Deposit/DepositManager.tsx` | Dialog 渲染宿主 + `isOpen/isLoading/options` state 容器 + 命令式 API 全局单例注册点 |
| `DialogDeposit` | `deposit/index.tsx` | 业务数据采集 + 监听 `open-deposit-dialog` + 调 `openDeposit()` + 渲染 `AddNetworkGuideDialog` |

两者生命周期完全一致，必须成对挂载。上一轮已经放弃了 "组件库可插拔" 的设计（wagmiHooks 从 props 注入改成直接 import），Manager 这层抽象已无价值。

**调用方实情扫描：**

| 调用形式 | 次数 |
| --- | --- |
| `window.dispatchEvent(CustomEvents["open-*-dialog"])` | 100% 外部入口 |
| `closeDeposit()` 直 import | 5 处（3 handler + evm view + AddNetworkGuide） |
| `closeWithdraw()` 直 import | 4 处（3 handler + AddNetworkGuide） |
| `setDepositLoading()` 直 import | 1 处（evm view） |
| `setWithdrawLoading()` 直 import | 3 处（mpcPasswordGate + useWithdraw + 2 handler） |
| `updateDepositOptions` / `updateWithdrawOptions` 直 import | 仅 `deposit/index.tsx` / `withdraw/index.tsx` 自身使用 |
| `useDeposit()` / `useWithdraw()` （Manager 版） | **0 处外部使用** |
| `isDepositOpen` / `isDepositLoading` / `isWithdrawOpen` / `isWithdrawLoading` | **0 处外部使用** |

→ 命令式 API 的真实需求只有 `close*` + `set*Loading`（总共 ~12 处），且都位于业务逻辑层。其它方法（`open*` / `update*Options`）本就只在弹窗自身内部调用，可以直接用 `setState` 替代。

## 目标

1. **纯事件驱动**：所有跨组件/跨模块的弹窗状态变更通过 `window.dispatchEvent` 触发；弹窗组件内部用 `useEventListener` 订阅
2. Header 每种操作只挂一个根组件：`<DepositDialog />` / `<WithdrawDialog />`
3. 彻底删除 `DepositManager.tsx` / `WithdrawManager.tsx` 及其导出的所有自由函数、`useDeposit`/`useWithdraw` hook、`DepositAPI`/`WithdrawAPI` 类型、全局单例变量
4. 保留 `CustomEvents["open-*-dialog"]` 协议；新增 `close` / `set-loading` 两个事件键（`update-*-options` 不再对外暴露，属弹窗内部实现）

## 新事件协议

`constants/customEvents.ts` 新增 4 个键：

```ts
const customEventKeys = [
  // ...既有
  "open-deposit-dialog",              // 既有
  "close-deposit-dialog",             // [新] detail: void
  "set-deposit-loading",              // [新] detail: boolean

  "open-withdraw-dialog",             // 既有
  "close-withdraw-dialog",            // [新] detail: void
  "set-withdraw-loading",             // [新] detail: boolean
  // ...
] as const;
```

调用侧统一写法：

```ts
// 关闭
window.dispatchEvent(new CustomEvent(CustomEvents["close-deposit-dialog"]));

// 设置 loading
window.dispatchEvent(
  new CustomEvent<boolean>(CustomEvents["set-deposit-loading"], { detail: true }),
);
```

**为何不引入 `events.ts` dispatch 包装层**：

项目既有事件触发全部采用调用点直写形式（`services/ws.ts` / `hooks/useSmartJump.ts` / `internal-transfer/index.tsx` / `appPrivy/Privy.tsx` 等），从未有 `dispatch*` 包装函数。本次新事件沿用此约定：

- 调用点 import：从 `import { closeDeposit } from "@/modules/unified-asset/components"` 改为 `import { CustomEvents } from "@/constants/customEvents"`
- 调用点写法：从 `closeDeposit()` 改为 `window.dispatchEvent(new CustomEvent(CustomEvents["close-deposit-dialog"]))`

**理由**：
- `CustomEvents["close-deposit-dialog"]` 是字面量类型，IDE / TS 已经能拦下拼写错误，无需额外类型层
- 全部新调用点仅 13 处，样板字数代价远低于"新增 2 个文件 + 与既有约定不一致 + reviewer 多问 'open 为何不包装'"的成本
- 事件 key 改名时 TS 会在所有调用点直接报错强制更新，不存在"集中改一处"的真实场景

## 新架构

```
apps/web/src/modules/unified-asset/
├── components/Deposit/
│   ├── Deposit.tsx                        # 纯 UI（保持）
│   ├── DepositManager.tsx                 # [删除]
│   ├── components/evm/index.tsx           # [改] setDepositLoading -> window.dispatchEvent(set-deposit-loading)
│   └── index.ts                           # [改] 不再导出 Manager 及其全家桶
├── deposit/
│   ├── index.tsx                          # [重构] 单文件 DepositDialog = 原 DialogDeposit + Manager 的状态
│   ├── hooks/useDeposit.tsx               # 保持
│   └── perp-v1,v2,spot/...                # [改] 调用点直接 window.dispatchEvent(CustomEvents["close-deposit-dialog"])
└── withdraw/  （对称）
```

### DepositDialog 结构（约 450 行，合并原 Manager 的 state + Dialog 的业务）

```tsx
const DepositDialog = () => {
  // === 弹窗状态（原 Manager 的职责，现内聚） ===
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [options, setOptions] = useState<OpenDepositOptions>(initDepositOptions);

  // === 业务数据（原 DialogDeposit 的职责，保持不变） ===
  const hasV1Assets = useHasV1Assets();
  const { handleDeposit, handlePerpV2Deposit, handleSpotDeposit, switchChainAsync, currentActiveChain } = useDeposit();
  // ...其余原 DialogDeposit 的 hook 调用（identities / depositAccountChains / selection / fee 等）

  // === 内部状态同步（不走事件，直接 setState） ===
  useEffect(() => {
    if (!hasPerpV2Account || !hasSpotAccount) return;
    setOptions((prev) => ({ ...prev, accountChains: depositAccountChains }));
  }, [depositAccountChains, hasPerpV2Account, hasSpotAccount]);

  useEffect(() => {
    if (estimatedFee === undefined) return;
    // 把费率注入到当前选中链
    setOptions((prev) => ({ ...prev, accountChains: patched(prev.accountChains) }));
  }, [estimatedFee, selection, ...]);

  // === 事件监听：open（复用既有逻辑） ===
  useEventListener(
    CustomEvents["open-deposit-dialog"],
    (e: CustomEvent<{ defaultAccountType?: BUSINESS_TYPE; defaultSymbol?: string }>) => {
      // ...既有的防御性校验 + defaultAccountType 决策
      setSelection({ ... });
      setOptions({
        accountChains: depositAccountChains,
        defaultChainId, defaultSymbol, defaultAccountType,
        balances: { spot, perpetual, perpetual_v2 },
        onCopy, onGoToWalletAccount,
        onChainChange, onTokenChange, onDepositAmountChange,
        getUserBizConfig, saveUserBizConfig,
        onDeposit,
      });
      setIsOpen(true);
    },
    { target: window },
  );

  // === 事件监听：close（来自 handler / AddNetworkGuide / evm view） ===
  useEventListener(
    CustomEvents["close-deposit-dialog"],
    () => {
      setIsOpen(false);
      setIsLoading(false);
      options.onClose?.();
    },
    { target: window },
  );

  // === 事件监听：set-loading（来自 evm view） ===
  useEventListener(
    CustomEvents["set-deposit-loading"],
    (e: CustomEvent<boolean>) => setIsLoading(Boolean(e.detail)),
    { target: window },
  );

  return (
    <>
      {isOpen && (
        <Deposit
          isOpen={isOpen}
          isLoading={isLoading}
          onClose={() => {
            setIsOpen(false);
            setIsLoading(false);
            options.onClose?.();
          }}
          accountChains={options.accountChains}
          defaultChainId={options.defaultChainId}
          defaultSymbol={options.defaultSymbol}
          defaultAccountType={options.defaultAccountType}
          balances={options.balances}
          onDeposit={options.onDeposit}
          onGoToWalletAccount={options.onGoToWalletAccount}
          onCopy={options.onCopy}
          getUserBizConfig={options.getUserBizConfig}
          saveUserBizConfig={options.saveUserBizConfig}
          onChainChange={(id) => options.onChainChange?.(id)}
          onTokenChange={(tk) => options.onTokenChange?.(tk)}
          onDepositAmountChange={options.onDepositAmountChange}
        />
      )}
      {addNetworkChainId && (
        <AddNetworkGuideDialog
          open={addNetworkDialogOpen}
          onOpenChange={setAddNetworkDialogOpen}
          chainId={addNetworkChainId}
          chainMeta={addNetworkChainMeta}
        />
      )}
    </>
  );
};

export default DepositDialog;
```

WithdrawDialog 对称（约 380 行）。

### 数据流

```mermaid
flowchart LR
  subgraph External[外部业务代码]
    H1[handlers<br/>perp-v1/v2/spot]
    H2[evm view<br/>Deposit/Withdraw]
    H3[AddNetworkGuideDialog]
    H4[mpcPasswordGate<br/>useWithdraw 内部]
    H5[Header / Button]
  end

  subgraph EventBus[window CustomEvents]
    E1[open-deposit-dialog]
    E2[close-deposit-dialog]
    E3[set-deposit-loading]
  end

  subgraph Dialog[DepositDialog]
    S[useState: isOpen/isLoading/options]
    L1[open listener]
    L2[close listener]
    L3[loading listener]
    U[Deposit UI]
  end

  H5 -->|dispatch| E1
  H1 -->|dispatch| E2
  H2 -->|dispatch| E2
  H2 -->|dispatch| E3
  H3 -->|dispatch| E2
  H4 -->|dispatch| E3
  E1 --> L1 --> S
  E2 --> L2 --> S
  E3 --> L3 --> S
  S --> U
```

## Header.tsx 最终改动

```diff
- import { DepositManager, WithdrawManager } from "@/modules/unified-asset/components";
- import DialogDeposit from "@/modules/unified-asset/deposit";
- import DialogWithdraw from "@/modules/unified-asset/withdraw";
+ import DepositDialog from "@/modules/unified-asset/deposit";
+ import WithdrawDialog from "@/modules/unified-asset/withdraw";

- <DepositManager />
- <WithdrawManager />
- <DialogDeposit />
- <DialogWithdraw />
+ <DepositDialog />
+ <WithdrawDialog />
```

## 调用点迁移清单（12 处）

所有 `dispatch` 写法统一为 `window.dispatchEvent(new CustomEvent(CustomEvents["..."], { detail }))`。

| 文件 | 当前写法 | 迁移后 |
| --- | --- | --- |
| `components/Deposit/components/evm/index.tsx` | `setDepositLoading(true/false)` | dispatch `set-deposit-loading` { detail: true/false } |
| `components/Withdraw/evm/index.tsx` | `setWithdrawLoading(true/false)` | dispatch `set-withdraw-loading` { detail: true/false } |
| `deposit/perp-v1/useV1DepositHandler.ts` | `closeDeposit` 透传给 normal/crossArbUsdtOft | 透传 `() => window.dispatchEvent(new CustomEvent(CustomEvents["close-deposit-dialog"]))` |
| `deposit/perp-v2/useV2DepositHandler.ts` | `closeDeposit()` | dispatch `close-deposit-dialog` |
| `deposit/spot/useSpotDepositHandler.ts` | `closeDeposit()` | dispatch `close-deposit-dialog` |
| `withdraw/perp-v1/useV1WithdrawHandler.ts` | `closeWithdraw()` + `setWithdrawLoading(false)` | dispatch `close-withdraw-dialog` + `set-withdraw-loading` { detail: false } |
| `withdraw/perp-v2/useV2WithdrawHandler.ts` | `closeWithdraw()` + `setWithdrawLoading(false)` | 同上 |
| `withdraw/spot/useSpotWithdrawHandler.ts` | `closeWithdraw()` | dispatch `close-withdraw-dialog` |
| `withdraw/mpcPasswordGate.ts` | `setWithdrawLoading(false)` | dispatch `set-withdraw-loading` { detail: false } |
| `withdraw/hooks/useWithdraw.ts` | `setWithdrawLoading(feeLoading)` | dispatch `set-withdraw-loading` { detail: feeLoading } |
| `shared/chains/AddNetworkGuideDialog.tsx` | `closeDeposit()` / `closeWithdraw()` | dispatch `close-deposit-dialog` / `close-withdraw-dialog` |
| `deposit/index.tsx` 自身 | `openDeposit / updateDepositOptions` | 直接 `setOptions / setIsOpen`（同组件内） |
| `withdraw/index.tsx` 自身 | `openWithdraw / updateWithdrawOptions` | 直接 `setOptions / setIsOpen`（同组件内） |

## components/ 层清理

- **`components/Deposit/index.ts`**：只保留 `Deposit` 组件与 `DepositProps / OpenDepositOptions` 类型导出；删除 Manager / free-function / `DepositAPI` 导出
- **`components/Withdraw/index.ts`**：同上
- **`components/index.ts`**：
  - 删除 Deposit/Withdraw Manager 块
  - 保留 `Deposit`、`Withdraw`、`formatThousands`、hook 适配 `useDeposit/useWithdraw` 别名（见下）

**注意**：`components/index.ts` 第 7 行有 `export { useDeposit, useWithdraw } from "../hooks"` —— 这是另一个 hook（`modules/unified-asset/hooks/index.ts` 里那个 `openDepositDialog` 触发器），不是 Manager 的。这个保持不动，但 `useDepositManager` / `useWithdrawManager` 两个别名要删除（均无外部使用）。

## 类型清理

- `components/Deposit/types/index.ts` 中 `DepositAPI` / `components/Withdraw/types/index.ts` 中 `WithdrawAPI` 仅被 `Manager` 使用，可删；`DepositProps / OpenDepositOptions` 仍保留
- `Deposit/constants.ts` 中的 `initDepositOptions` 被 `DepositDialog` 引用，保持不动

## 执行顺序

1. `constants/customEvents.ts` 新增 4 个键
2. 重写 `deposit/index.tsx`：合并 `DepositManager.tsx` 的 state + Dialog 的业务；新增 3 个事件监听；内部改 setState
3. 重写 `withdraw/index.tsx`：对称
4. 迁移 12 处调用点（按上表）—— 调用点直接 `window.dispatchEvent(new CustomEvent(CustomEvents["..."], { detail }))`
5. 清理 `components/Deposit/index.ts` / `components/Withdraw/index.ts` / `components/index.ts`
6. 删除 `components/Deposit/DepositManager.tsx` / `components/Withdraw/WithdrawManager.tsx`
7. 删除 `components/Deposit/types/index.ts` 中的 `DepositAPI`、`components/Withdraw/types/index.ts` 中的 `WithdrawAPI`
8. `Header.tsx` 从 4 个挂载精简为 2 个
9. `pnpm --filter web check-types` 全量校验

## 兼容与风险

- **事件时序**：`useEventListener` 使用 effect 注册，首屏挂载完成后监听生效，与现状一致（现状也依赖 Manager 的 `useEffect` 注册单例才能收到调用）
- **内部 setState 与外部事件夹击**：`deposit/index.tsx` 内部的 `setOptions({ accountChains })` 与外部触发的 `dispatchCloseDeposit` 在同一个 React 闭包中调度，React 18 batching 保证不会冲突
- **多实例风险**：Header 只挂 1 份，不存在多个监听器重复响应；若未来误挂 2 份会导致重复 close —— 可在 Dialog 的 useEffect 里加 `if (__DEV__)` 警告，非本次范围
- **SSR 安全**：`window.dispatchEvent` / `useEventListener` 与现状等价，无新增 SSR 风险

## 行数估算对比

| 文件 | 现状 | 新方案 |
| --- | --- | --- |
| `components/Deposit/DepositManager.tsx` | 183 | 0（删除） |
| `deposit/index.tsx` | 334 | ~440（含 Manager 合并的 state + 事件监听 + 原业务） |
| 合计 Deposit | 517 | 440（-77） |
| `components/Withdraw/WithdrawManager.tsx` | 190 | 0 |
| `withdraw/index.tsx` | 326 | ~380 |
| 合计 Withdraw | 516 | 380（-136） |

总体净减约 200 行，同时把 Manager 的全局单例副作用消除、跨模块全部转为声明式事件。

## 迁移后公共导出面对比

| 符号 | 现状 | 新方案 |
| --- | --- | --- |
| `DepositManager` / `WithdrawManager` | 导出 | 删除 |
| `openDeposit` / `openWithdraw` | 导出（自由函数） | 删除，改用 `window.dispatchEvent(CustomEvents["open-*-dialog"])` |
| `closeDeposit` / `closeWithdraw` | 导出 | 删除，改用 `window.dispatchEvent(CustomEvents["close-*-dialog"])` |
| `setDepositLoading` / `setWithdrawLoading` | 导出 | 删除，改用 `window.dispatchEvent(CustomEvents["set-*-loading"], { detail })` |
| `updateDepositOptions` / `updateWithdrawOptions` | 导出 | 删除（无外部使用） |
| `isDepositLoading` / `isWithdrawLoading` | 导出 | 删除（无外部使用） |
| `useDepositManager` / `useWithdrawManager` | 导出 | 删除（无外部使用） |
| `DepositAPI` / `WithdrawAPI` 类型 | 导出 | 删除 |
| `Deposit` / `Withdraw` 组件 | 导出 | 保留 |
| `OpenDepositOptions` / `OpenWithdrawOptions` 类型 | 导出 | 保留 |
| `CustomEvents["open-*-dialog"]` | 既有事件 | 保留 |
| `CustomEvents["close-*-dialog"]` / `["set-*-loading"]` | - | 新增 |
