/**
 * 壳测试摆 funds 的一层：QueryClient（不重试）+ 把测试 funds runtime 绑进 registry。平台 runtime / 账户会话
 * 由外层的 `@sigla/account/testing` `TestAccountProvider` 摆（registry 逐层叠加）。
 */
import { createElement, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import {
  createTestFundsRuntime,
  type TestFundsRuntimeOptions,
} from "../../testing/createTestFundsRuntime";
import type { FundsRuntime } from "../providers/fundsRuntime";
import { fundsRuntimeSlot } from "../providers/fundsRuntimeSlot";
import { coreEvmTransferFlowStore } from "../stores/coreEvmTransferFlowStore";
import { depositFlowStore } from "../stores/depositFlowStore";
import { withdrawalFlowStore } from "../stores/withdrawalFlowStore";
import { withdrawDestinationMemoryStore } from "../stores/withdrawDestinationMemoryStore";

export interface TestFundsProviderProps extends TestFundsRuntimeOptions {
  readonly children?: ReactNode;
  /** 现成 runtime（覆盖其余选项）。 */
  readonly runtime?: FundsRuntime;
  /** 共用 QueryClient（要跨 rerender 断言缓存时传）；缺省每次挂载新建、不重试。 */
  readonly queryClient?: QueryClient;
}

export function TestFundsProvider({
  children,
  runtime,
  queryClient,
  ...options
}: TestFundsProviderProps) {
  // 与真 Provider 同寿：挂载时定一次。
  const [client] = useState(
    () => queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const [funds] = useState(() => runtime ?? createTestFundsRuntime(options));
  return createElement(
    QueryClientProvider,
    { client },
    createElement(
      RuntimeRegistryProvider,
      { create: () => [bindRuntime(fundsRuntimeSlot, funds)] },
      children,
    ),
  );
}

/** 进程级 Flow / 目的地记忆 store 复位（测试 `beforeEach` / `afterEach` 用，免得用例间串状态）。 */
export function resetFundsStores(): void {
  depositFlowStore.setState(depositFlowStore.getInitialState(), true);
  withdrawalFlowStore.setState(withdrawalFlowStore.getInitialState(), true);
  coreEvmTransferFlowStore.setState(coreEvmTransferFlowStore.getInitialState(), true);
  withdrawDestinationMemoryStore.setState(withdrawDestinationMemoryStore.getInitialState(), true);
}
