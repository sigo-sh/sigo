import { describeCompanionHolder, type CompanionStatus } from "@sigo/environment/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { Alert, AlertDescription, Skeleton } from "../../ui/index.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { useCompanionStatus } from "../environment/use-local-environment.ts";

// 「账号与设备」页的 Companion 状态（桌面与本机浏览器共用）：读本机 Companion 的 `/api/companion`，写明由谁运行。
// 没有对应画板：沿用设置页的分节标题和「通用」页的行样式。

function describe({ host, ...holder }: CompanionStatus): { title: string; detail: string } {
  const { detail } = describeCompanionHolder({ host, ...holder });
  if (host === "desktop")
    return {
      title: "Companion 正在运行",
      detail: `由${detail}托管。关掉窗口后仍在后台运行，手机照常能连上这台电脑。`,
    };
  return {
    title: "Companion 由命令行运行",
    detail: `${detail}正在为这台电脑运行 Companion。在那个终端里停掉它，这台电脑就离线了。`,
  };
}

/** Companion 状态一节：由桌面托管还是命令行运行；读不到时说明重启中会自动恢复。 */
export function DesktopCompanion() {
  const companion = useCompanionStatus();
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  // 桌面：宿主报告 Companion 生命周期变化（重启、被命令行挡住）时重读本机状态。
  useEffect(
    () =>
      desktop?.onCompanionChange(() => {
        void queryClient.invalidateQueries({ queryKey: ["local-environment"] });
      }),
    [desktop, queryClient],
  );
  const text = companion.data && describe(companion.data);
  return (
    <section aria-labelledby="companion-heading" className="flex flex-col gap-2.5">
      <h2 id="companion-heading" className="m-0 text-body font-semibold">
        Companion
      </h2>
      {companion.isPending && <Skeleton className="h-15.5 w-full" />}
      {companion.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            读不到 Companion 状态：它可能正在重启，稍后自动恢复；手机暂时无法连接这台电脑。
          </AlertDescription>
        </Alert>
      )}
      {text && (
        <div
          role="status"
          className="flex flex-col gap-0.5 rounded-container border border-line px-4 py-3.5"
        >
          <span className="text-body-lg font-medium text-fg">{text.title}</span>
          <span className="text-body-sm text-fg-muted">{text.detail}</span>
        </div>
      )}
    </section>
  );
}
