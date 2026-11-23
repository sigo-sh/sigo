---
status: accepted
date: 2026-06-12
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 切网 = 整页 reload；网络是页面生命周期常量（删除 NetworkConfig.onChange）

## Status

accepted（2026-06-12，架构审查 Wave 2 grilling 产出）。

## 背景

仓库对「切 mainnet/testnet」长期处于**两套模型各半套**的状态：

- **reload 模型（实际生效）**：`apps/web` `useSwitchNetwork` 走 `switchNetwork → qc.clear() → window.location.reload()`；`HyperliquidAuthProvider` 的 OnboardingEngine 建一次不重建，注释明文依赖「网络切换走整页 reload」。
- **免 reload 模型（设计残留）**：`NetworkConfig` 头注释写「副作用由消费方监听 onChange 执行」；`useTradingSigner` 订阅 `onChange` 重建 signer（reload 模型下是死代码——listener 同步触发后页面即销毁）；`perpsRuntime` 头注释把「监听 onChange 重建 + 清订阅」记为待办技术债。

后果：全仓 ~59 处 `networkConfig.getCurrentNetwork()/getEndpoint()/getChainId()` 裸读，在免 reload 模型下全部是陈旧值隐患，但没有任何机制强制订阅；新代码不知道该照哪套模型写。

## 决策

1. **「网络 = 页面生命周期常量」升格为 NetworkConfig 核心不变量。** 一个页面生命周期内 `getCurrentNetwork()` 恒定，任何消费方任意时点裸读都安全——59 处裸 getter 从「隐患」变「构造性安全」。
2. **切网唯一入口 = `apps/web` `useSwitchNetwork`**：`switchNetwork(net)`（仅持久化）→ `qc.clear()` → 整页 reload。`switchNetwork` 文档约定调用方必须随后 reload。
3. **删除 `NetworkConfig.onChange` / `NetworkChangeListener` / listener 机制。** 唯一生产订阅方 `useTradingSigner` 的订阅是死代码（同步删除）；`seedDefaultNetwork` 在 AppRoot 模块级播种、早于任何消费方，无需广播。接口变小、不变量变强（deletion test：删掉后复杂度不在任何调用方重现）。
4. **依赖网络的长生命周期对象（OnboardingEngine / perpsRuntime / ExchangeClient / WS client）一律按「与页面同寿」设计**，不写网络感知重建逻辑。`perpsRuntime` 原技术债注释撤销，改为本契约引用。

## 为什么（real trade-off）

- **reload vs 免 reload seam**：切 mainnet/testnet 是低频、dev/QA 向动作；免 reload 需要 `useNetwork()` 订阅 hook + lint 禁裸 getter + engine/runtime/client 全链重建重订阅 + RQ cache 按网络分隔——为稀有动作背上永久复杂度，且全链贴着签名活路径（QA gate 所在）。reload 用一行行为换掉整类陈旧值 bug，是更深的接口。
- **为什么删 onChange 而非留着备用**：留着 = 两套模型的歧义延续，新代码会继续随机选边（正是本 ADR 要终结的状态）。listener 机制过 deletion test（零真实消费方）。日后真要免 reload 切网，重新加回是小事，且届时必须连同全链重建一起设计（见备选 2 的清单），残留的半套机制并不省事。

考虑过的备选：

1. **本决策（采纳）**：reload 显式契约 + 网络页面常量 + 删 onChange。
2. **建免 reload 的真 network seam**：`useNetwork()` hook、lint 禁裸 getter、`OnboardingEngine.refresh()`、perpsRuntime 重建 + WS 重订阅、RQ cache 网络分隔。UX 收益仅惠及切网动作本身，爆炸半径覆盖签名活路径，弃（若未来产品要求免 reload 切网，以此清单为起点重开 ADR）。
3. **维持现状（两套各半）**：歧义是事故源（消费方不知道网络会不会变），弃。

## Consequences

- 技术选型/生命周期决策，非领域术语——不进 `CONTEXT.md`。
- `useTradingSigner` 不再感知网络：signer 重建仅由签名身份（master/agent 地址）变化驱动（按地址判等，连带根治 Privy 引用抖动 → ExchangeClient/OrderSession 级联重建丢 cloid 的 TD-017 尾巴）。
- 未来若有人提议「监听 networkConfig 变更」类需求，先对照本 ADR：要么走 reload，要么重开 ADR 接受备选 2 的全部清单。
- 切换成本：恢复免 reload 模型需重加订阅机制 + 全链重建设计 + 本 ADR 翻案。
