import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";

import { queryClient } from "@/boot/queryClient";
import { WebAuthSessionProvider } from "@/platform/auth";
import { DevWebAuthSessionProvider } from "@/platform/auth/web-auth-session/DevWebAuthSessionProvider";
import { devAutoAuthEnabled } from "@/platform/wallet/devWalletSources";

import { DevAutoOnboard } from "./DevAutoOnboard";

// DEV 使用独立 adapter module；生产 interface 不接收 master / agent override。
const AuthSessionProvider = import.meta.env.DEV
  ? DevWebAuthSessionProvider
  : WebAuthSessionProvider;

/** 全站 React Query 与登录会话的根装配（整壳唯一的 QueryClientProvider，原随 Privy/wagmi provider 一起挂）。 */
export function AppAuthProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthSessionProvider>
        {devAutoAuthEnabled ? <DevAutoOnboard /> : null}
        {children}
      </AuthSessionProvider>
    </QueryClientProvider>
  );
}
