import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import {
  desktopCompanionSchema,
  desktopWorkbench,
  type DesktopCompanionState,
} from "./desktop-workbench.ts";
import { Alert, AlertDescription, Skeleton } from "./ui/index.ts";

// 「账号与设备」页的 Companion 托管状态。没有对应画板：沿用设置页的分节标题和「通用」页的行样式。

const companionKey = ["desktop-companion"] as const;

async function readCompanion() {
  const state = desktopCompanionSchema.safeParse(await desktopWorkbench?.companion.state());
  if (!state.success) throw new Error("Invalid companion state.");
  return state.data;
}

/** 托管状态；主进程通知变化时重读。 */
function useDesktopCompanion() {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      desktopWorkbench?.onCompanionChange(() => {
        void queryClient.invalidateQueries({ queryKey: companionKey });
      }),
    [queryClient],
  );
  return useQuery({
    queryKey: companionKey,
    queryFn: readCompanion,
    enabled: Boolean(desktopWorkbench),
    retry: false,
  });
}

function describe(state: DesktopCompanionState): { title: string; detail: string } {
  switch (state.state) {
    case "running":
      return {
        title: "Companion 正在运行",
        detail: "由桌面托管。关掉窗口后仍在后台运行，手机照常能连上这台电脑。",
      };
    case "restarting":
      return { title: "Companion 重启中", detail: "稍后自动恢复，不用重启 App。" };
    case "stopped":
      return { title: "Companion 已停止", detail: "手机暂时无法连接这台电脑。" };
    case "blocked_by_cli": {
      const { host, pid, startedAt } = state.holder;
      const since = new Date(startedAt).toLocaleString("zh-CN", { hour12: false });
      const where = host === "cli" ? "命令行" : "另一个 Sigo 桌面 App";
      return {
        title: `Companion 已在${where}运行`,
        detail: `${where}（进程 ${pid}，${since} 起）正在为这台电脑运行 Companion，桌面不再启动第二个。它退出后，桌面会自动接管。`,
      };
    }
  }
}

/** Companion 托管状态一节；被命令行 Companion 挡住时写明持有者。 */
export function DesktopCompanion() {
  const companion = useDesktopCompanion();
  const text = companion.data && describe(companion.data);
  return (
    <section aria-labelledby="companion-heading" className="flex flex-col gap-2.5">
      <h2 id="companion-heading" className="m-0 text-[13px] font-semibold">
        Companion
      </h2>
      {companion.isPending && <Skeleton className="h-[62px] w-full" />}
      {companion.isError && (
        <Alert variant="destructive">
          <AlertDescription>读不到 Companion 状态。</AlertDescription>
        </Alert>
      )}
      {text && (
        <div
          role="status"
          className="flex flex-col gap-0.5 rounded-container border border-border px-4 py-3.5"
        >
          <span className="text-[14px] font-medium text-foreground">{text.title}</span>
          <span className="text-[12px] text-muted-foreground">{text.detail}</span>
        </div>
      )}
    </section>
  );
}
