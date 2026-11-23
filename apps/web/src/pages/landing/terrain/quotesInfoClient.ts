/**
 * 山脊标签的 HL `/info` 客户端（HTTP）。
 *
 * 🔴 **只建 InfoClient，不碰 `createCandleFeed`**：那个工厂同时持有 `SubscriptionClient`
 * （WS），会把 WS 栈拖进 landing chunk —— 而「不引 WS」是本面的硬约束（ADR-0098 D9）。
 *
 * landing 走在 `AppRoot` 之外，壳里那句 `networkConfig.seedDefaultNetwork(appNetwork)` 不会跑，
 * 缺它 `networkConfig` 会硬回退 mainnet ⇒ testnet 构建的 landing 打的却是 mainnet `/info`。
 * seed 自带 guard（用户在 app 里手切过就不覆盖），重复调用无副作用。
 */
import { createInfoClient } from "@sigla/shared-kernel";

import { platformRuntime } from "@/boot/platformRuntime";
import { appNetwork } from "@/platform/shell/env";

platformRuntime.network.seedDefaultNetwork(appNetwork);

export const quotesInfoClient = createInfoClient(platformRuntime.network);
