import type { ReactNode } from "react";

import { ChaseRunnerProvider } from "@sigla/perps";
import { SpotChaseRunnerProvider } from "@sigla/spot";

import { ChaseBrowserLifecycle } from "./ChaseBrowserLifecycle";

export function ChaseRuntime({ children }: { readonly children: ReactNode }) {
  return (
    <ChaseRunnerProvider>
      <SpotChaseRunnerProvider>
        <ChaseBrowserLifecycle />
        {children}
      </SpotChaseRunnerProvider>
    </ChaseRunnerProvider>
  );
}
