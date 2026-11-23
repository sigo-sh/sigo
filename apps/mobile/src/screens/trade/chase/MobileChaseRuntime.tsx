// 原生壳的 Chase composition root（SIGLA-494）——装配共享 `ChaseRunnerProvider` + 原生生命周期
// adapter，壳本身不持有任何追价状态（ADR-0103：机制在 kernel，状态在 context runtime）。
//
// 挂载位置铁律（RootLayout）：
//   - 必须在 QueryClientProvider / LocalAccountTree / PerpsRuntimeProvider **之内**——runner 要
//     signer、exchange bundle 与实时 BBO feed；
//   - 必须在导航树**之外**（之上）——各屏就地声明的确认 sheet 与平仓 sheet 都要读 chase 会话。
//
// perps 与 spot **各一条** runner（SIGLA-594 / ADR-0117 把现货 Chase 纳入原生交易面）：两者各有
// 自己的 exchange bundle 与 BBO feed，内核也没有合并它们的接口；共用的只是被动停机语义那段映射。
import type { ReactNode } from "react";

import { ChaseRunnerProvider } from "@sigla/perps";
import { SpotChaseRunnerProvider } from "@sigla/spot";

import { MobileChaseLifecycle } from "./MobileChaseLifecycle";
import { MobileSpotChaseLifecycle } from "./MobileSpotChaseLifecycle";

export function MobileChaseRuntime({ children }: { readonly children: ReactNode }) {
  return (
    <ChaseRunnerProvider>
      <MobileChaseLifecycle />
      <SpotChaseRunnerProvider>
        <MobileSpotChaseLifecycle />
        {children}
      </SpotChaseRunnerProvider>
    </ChaseRunnerProvider>
  );
}
