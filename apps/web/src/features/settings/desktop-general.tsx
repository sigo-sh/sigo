import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { Alert, AlertDescription, Skeleton, Switch } from "../../ui/index.ts";
import { DesktopCoreCard } from "../desktop/desktop-core.tsx";
import { desktopLoginItemSchema, type DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { DesktopCompanion } from "./desktop-companion.tsx";

// 「通用」设置页（桌面与本机浏览器）。没有对应画板（DeskAppearance 的导航里有「通用」项）：沿用设置页的分节和
// 「新设备需批准」那一行的开关样式。

const loginItemKey = ["desktop-login-item"] as const;

async function readLoginItem(desktop: DesktopWorkbench | undefined) {
  const state = desktopLoginItemSchema.safeParse(await desktop?.loginItem.state());
  if (!state.success) throw new Error("Invalid login item state.");
  return state.data;
}

/** 开机启动开关；登录或退出登录让主进程自动改了它时重读。 */
function useLoginItem() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      desktop?.onLoginItemChange(() => {
        void queryClient.invalidateQueries({ queryKey: loginItemKey });
      }),
    [desktop, queryClient],
  );
  return useQuery({
    queryKey: loginItemKey,
    queryFn: () => readLoginItem(desktop),
    enabled: Boolean(desktop),
    retry: false,
  });
}

function useSetLoginItem() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (openAtLogin: boolean) => {
      const state = desktopLoginItemSchema.safeParse(await desktop?.loginItem.set(openAtLogin));
      if (!state.success) throw new Error("Invalid login item state.");
      return state.data;
    },
    onSuccess: (state) => queryClient.setQueryData(loginItemKey, state),
    onSettled: () => queryClient.invalidateQueries({ queryKey: loginItemKey }),
  });
}

/**
 * 「通用」页：开机时在后台启动 Sigo（只有桌面）；本机 core（工作台不再放 core 卡片，改 core 在这里）。
 * 本机浏览器没有 Host：没有开机启动，Companion 状态放在这里（桌面在「账号与设备」）。
 */
export function DesktopGeneral() {
  const desktop = useDesktopBridge();
  return (
    <>
      {desktop ? <LoginItemSection /> : <DesktopCompanion />}
      <DesktopCoreCard />
    </>
  );
}

function LoginItemSection() {
  const loginItem = useLoginItem();
  const setLoginItem = useSetLoginItem();
  return (
    <section aria-labelledby="startup-heading" className="flex flex-col gap-2.5">
      <h2 id="startup-heading" className="m-0 text-body font-semibold">
        Startup
      </h2>
      {loginItem.isPending && <Skeleton className="h-15.5 w-full" />}
      {loginItem.isError && (
        <Alert variant="destructive">
          <AlertDescription>Could not read launch-at-login setting.</AlertDescription>
        </Alert>
      )}
      {loginItem.data && (
        <div className="flex items-center gap-3.5 rounded-card border border-line px-4 py-3.5">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body-lg font-medium text-fg">
              Start Sigo in the background at login
            </span>
            <span className="text-body-sm text-fg-muted">
              Starts without opening a window so this computer stays online for your phone. Enabled
              by default after signing in.
            </span>
          </span>
          <Switch
            aria-label="Start Sigo in the background at login"
            checked={loginItem.data.openAtLogin}
            disabled={setLoginItem.isPending}
            onCheckedChange={(checked) => setLoginItem.mutate(checked)}
          />
        </div>
      )}
      {setLoginItem.isError && (
        <Alert variant="destructive">
          <AlertDescription>Failed to update setting. Please try again.</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
