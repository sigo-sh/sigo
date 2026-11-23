import { createRuntimeProvider } from "@sigla/runtime-registry";

import { createUserRuntime } from "./userRuntime";
import { userRuntimeSlot } from "./userRuntimeSlot";

/**
 * 只喂 users 一个 slot 的单点注入门（测试与局部装配用）。生产壳一把喂满所有 context，
 * 走 `RuntimeRegistryProvider` + `bindRuntimes`。
 */
export const UserRuntimeProvider = createRuntimeProvider(userRuntimeSlot, createUserRuntime);
