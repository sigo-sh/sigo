import type { FundsDeviceStorage } from "@sigla/funds";

import { kvStore } from "../storage/kvStore";

/**
 * Mobile 壳的 funds 设备 storage：Deposit Flow 跨启动持久化（ADR-0155，进行中的充值杀进程后仍在），
 * 与交易偏好同落 `expo-sqlite/kv-store`（ADR-0125）。
 */
export const mobileFundsDeviceStorage: FundsDeviceStorage = kvStore;
