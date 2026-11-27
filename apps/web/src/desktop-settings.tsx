import type { AccountProvider } from "@sigo/accounts/contract";
import { terminalDirectorySchema } from "@sigo/terminals/contract";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { DesktopSignIn, linkText } from "./desktop-account.tsx";
import { DesktopAppearance } from "./desktop-appearance.tsx";
import { DesktopCompanion } from "./desktop-companion.tsx";
import { DesktopDevices } from "./desktop-devices.tsx";
import { DesktopGeneral } from "./desktop-general.tsx";
import {
  desktopWorkbench,
  type DesktopAccountState,
  type DesktopEnvironments,
} from "./desktop-workbench.ts";
import { officialService } from "./features/account/service-choice.ts";
import { useWorkbench } from "./features/workbench/workbench-context.ts";
import { settingsLink, workbenchLink } from "./features/workbench/workbench-links.ts";
import { Alert, AlertDescription, Button, cn, Skeleton } from "./ui/index.ts";
import { useDesktopAccount, useDesktopEnvironments, useDesktopSignOut } from "./use-desktop.ts";
import { WebSettingsAccount } from "./web-settings-account.tsx";

// 桌面「账号与设备」设置页：DeskDevices 画板。账号与「我的电脑」来自账号服务（主进程持 Bearer），
// 设备、批准请求与「新设备需批准」开关来自环境本机（主进程转给托管的 Companion），不登录也能管理。

const PROVIDER_NAMES: Partial<Record<AccountProvider, string>> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

type Environment = DesktopEnvironments["environments"][number];

function day(date: Date) {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function offlineFor(since: Date, now: number) {
  const minutes = Math.max(0, Math.floor((now - since.getTime()) / 60_000));
  if (minutes < 60) return minutes < 1 ? "离线" : `离线 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `离线 ${hours} 小时`;
  return `离线 ${Math.floor(hours / 24)} 天`;
}

/** 这台电脑的本机规模：「2 个 core · 14 个终端」。 */
function useLocalScale() {
  const directory = useQuery({
    queryKey: ["desktop-directory-scale"],
    queryFn: async () => terminalDirectorySchema.parse(await desktopWorkbench?.discover()),
    enabled: Boolean(desktopWorkbench),
    retry: false,
  });
  if (!directory.data) return undefined;
  const { cores } = directory.data;
  // 目录里也有已结束的终端（窗格显示退出码用），规模只数运行中的。
  const terminals = cores.reduce(
    (sum, core) => sum + core.terminals.filter(({ state }) => state === "live").length,
    0,
  );
  return `${cores.length} 个 core · ${terminals} 个终端`;
}

function describe(environment: Environment, now: number, scale: string | undefined) {
  if (environment.online)
    return {
      status: "在线",
      meta:
        (environment.self && scale) ||
        (environment.latencyMs === null ? "在线" : `延迟 ${environment.latencyMs} ms`),
    };
  const { lastSeenAt } = environment;
  return {
    status: lastSeenAt ? offlineFor(lastSeenAt, now) : "离线",
    meta: lastSeenAt ? `上次在线 ${day(lastSeenAt)}` : `${day(environment.linkedAt)}挂到账号`,
  };
}

function ComputerRow({
  environment,
  now,
  scale,
}: {
  environment: Environment;
  now: number;
  scale: string | undefined;
}) {
  const { status, meta } = describe(environment, now, scale);
  return (
    <li
      aria-label={environment.name}
      className="flex items-center gap-3.5 px-4 py-3.5 not-first:border-t not-first:border-hair"
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.75 flex-none rounded-full",
          environment.online ? "bg-status-done" : "border border-status-idle",
        )}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium text-foreground">{environment.name}</span>
          {environment.self && (
            <span className="flex h-4.5 items-center rounded-mark bg-accent-dim px-1.5 text-caption font-medium text-accent">
              这台电脑
            </span>
          )}
        </span>
        <span className="text-body-sm text-text-3">{meta}</span>
      </span>
      <span className="text-body-sm text-muted-foreground">{status}</span>
    </li>
  );
}

function Computers() {
  const environments = useDesktopEnvironments(true);
  const scale = useLocalScale();
  const data = environments.data;
  return (
    <section aria-labelledby="computers-heading" className="flex flex-col gap-2.5">
      <div className="flex items-baseline gap-3">
        <h2 id="computers-heading" className="m-0 flex-1 text-body font-semibold">
          我的电脑
        </h2>
        {data && (
          <span className="text-body-sm text-text-3">
            {data.environments.length} / {data.quota} 台 · 手机和浏览器不占名额
          </span>
        )}
      </div>
      {environments.isPending && <Skeleton className="h-15.5 w-full" />}
      {!data && environments.isError && (
        <div className="flex flex-col items-start gap-2">
          <Alert variant="destructive">
            <AlertDescription>读不到账号里的电脑，请检查网络后重试。</AlertDescription>
          </Alert>
          <Button type="button" variant="secondary" onClick={() => void environments.refetch()}>
            重试
          </Button>
        </div>
      )}
      {data && (
        <ul className="m-0 flex list-none flex-col overflow-hidden rounded-container border border-hair p-0 text-body">
          {data.environments.map((environment) => (
            <ComputerRow
              key={environment.id}
              environment={environment}
              now={environments.dataUpdatedAt}
              scale={scale}
            />
          ))}
        </ul>
      )}
      <p className="m-0 text-body-sm text-text-3">
        在别的电脑装 Sigo 并登录同一账号，它会自动出现在这里。没有图形界面的服务器运行{" "}
        <code className="font-mono text-foreground">sigo login</code>。
      </p>
    </section>
  );
}

function SignedInAccount({
  state,
}: {
  state: Extract<DesktopAccountState, { kind: "signed_in" }>;
}) {
  const signOut = useDesktopSignOut();
  const provider = state.provider && PROVIDER_NAMES[state.provider];
  return (
    <section aria-label="账号" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3.5">
        <span
          aria-hidden="true"
          className="grid size-10 flex-none place-items-center rounded-full bg-accent-dim text-title font-semibold text-accent"
        >
          {state.account.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="flex min-w-50 flex-1 flex-col gap-0.5">
          <span className="text-title font-semibold">{state.account.name}</span>
          <span className="text-body-sm text-text-3">
            {provider ? `${provider} 登录` : state.account.email} ·{" "}
            {officialService?.host === state.server ? "官方服务器" : state.server} · 端到端加密
          </span>
        </span>
        <Button
          type="button"
          variant="outline"
          size="small"
          loading={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          退出登录
        </Button>
      </div>
      {state.link !== "linked" && (
        <Alert variant="destructive">
          <AlertDescription>{linkText(state)}</AlertDescription>
        </Alert>
      )}
      {signOut.isError && (
        <Alert variant="destructive">
          <AlertDescription>退出没有成功，请重试。</AlertDescription>
        </Alert>
      )}
    </section>
  );
}

function AccountSections() {
  const state = useDesktopAccount().data;
  if (!state) return <Skeleton className="h-10 w-full" />;
  if (state.kind === "unavailable")
    return (
      <section aria-label="账号" className="text-body text-muted-foreground">
        没有配置账号服务：这台电脑只在本机使用，其他设备无法经账号连接。
      </section>
    );
  if (state.kind !== "signed_in") return <DesktopSignIn state={state} />;
  return (
    <>
      <SignedInAccount state={state} />
      <Computers />
    </>
  );
}

function BackIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M10 3L5 8l5 5" />
    </svg>
  );
}

/** 设置页：`general` 是「通用」，`appearance` 是「外观」，`account` 是「账号与设备」。 */
export type DesktopSettingsPage = "general" | "appearance" | "account";

const DESKTOP_PAGES: { page: DesktopSettingsPage; label: string }[] = [
  { page: "general", label: "通用" },
  { page: "appearance", label: "外观" },
  { page: "account", label: "账号与设备" },
];

const WEB_PAGES: { page: DesktopSettingsPage; label: string }[] = [
  { page: "appearance", label: "外观" },
  { page: "account", label: "账号与设备" },
];

/**
 * 设置整页：左侧设置导航，右侧当前页。桌面有「通用」「外观」「账号」「我的电脑」与设备；
 * Web 经底栏齿轮进入同一个壳，只有「外观」和「账号与设备」（core 选择只属于桌面）。
 */
export function SettingsShell({
  page,
  platform,
  service,
}: {
  page: DesktopSettingsPage;
  platform: "desktop" | "web";
  /** Web 设置页所属的账号服务（用于账号与设备一节和返回链接）。 */
  service?: URL;
}) {
  const pages = platform === "desktop" ? DESKTOP_PAGES : WEB_PAGES;
  // 设置页挂在这台电脑的工作台下（过渡：SIGO-124 改成 `/settings/$section`）。
  const { environmentId } = useWorkbench();
  return (
    <div className="flex min-h-dvh flex-wrap text-body">
      {/* 窗口没有系统标题栏时，顶部 44px 留作拖动区（样式只在 macOS 桌面生效）。 */}
      <div className="window-drag" aria-hidden="true" />
      <aside
        data-layout="settings"
        data-platform={platform}
        className="flex max-w-60 shrink grow basis-55 flex-col gap-px border-r border-hair bg-sidebar px-2 pt-13 pb-2"
      >
        <Link
          {...workbenchLink(environmentId)}
          className="mb-2.5 flex h-7.5 items-center gap-2 rounded-control px-2 hover:bg-hover"
        >
          <span className="flex items-center gap-2 text-muted-foreground">
            <BackIcon />
            {platform === "desktop" ? "返回工作台" : "全部终端"}
          </span>
        </Link>
        <nav aria-label="设置" className="flex flex-col gap-px">
          {pages.map((item) => (
            <Link
              key={item.page}
              {...settingsLink(environmentId, item.page)}
              {...(item.page === page && { "aria-current": "page" as const })}
              className={cn(
                "flex h-7.5 items-center rounded-control px-2.5",
                item.page === page ? "bg-selected" : "hover:bg-hover",
              )}
            >
              <span
                className={cn(
                  item.page === page ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {item.label}
              </span>
            </Link>
          ))}
        </nav>
      </aside>
      <main
        data-layout="settings"
        data-platform={platform}
        className="flex min-w-0 shrink grow-999 basis-140 flex-col gap-7"
      >
        {page === "general" ? (
          <DesktopGeneral />
        ) : page === "appearance" ? (
          <DesktopAppearance />
        ) : platform === "web" ? (
          service ? (
            <WebSettingsAccount service={service} />
          ) : null
        ) : (
          <>
            <AccountSections />
            <DesktopCompanion />
            <DesktopDevices />
          </>
        )}
      </main>
    </div>
  );
}
