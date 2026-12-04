import { skipToken, useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Check, Lock } from "lucide-react";
import type { ReactNode } from "react";

import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { accountSessionQuery } from "../account/account-session.ts";
import { SigoMark } from "../account/brand-icons.tsx";
import { officialService } from "../account/service-choice.ts";
import { LocalAccountLink } from "../environment/local-account-link.tsx";
import { useCompleteOnboarding, useLocalCore } from "../environment/use-local-environment.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { linkText, DesktopSignIn } from "./desktop-account.tsx";
import { DesktopCoreCard } from "./desktop-core.tsx";
import { useDesktopAccount } from "./use-desktop.ts";

// DeskCoreMissing 画板：桌面首次启动的引导。第 1 步是本机 core（已连上与「更改」，没找到时提示启动），
// 第 2 步是登录；「暂不登录」或登录后「进入工作台」都记为走完，之后的启动直接进工作台，改 core 去设置页。
// 完成标记在本机环境里（`/api/onboarding`）：桌面窗口与本机浏览器谁先走完，另一边都不再出现。
// 本机浏览器没有 Host：第 2 步去登录页登录所选服务，登录后在这里把这台电脑挂到账号（与「账号与设备」同一组件）。

function StepMark({ done, index }: { done: boolean; index: number }) {
  return done ? (
    <span className="grid size-6 flex-none place-items-center rounded-capsule bg-status-done-dim text-status-done">
      <Check aria-hidden="true" className="size-3" strokeWidth={2.2} />
    </span>
  ) : (
    <span className="grid size-6 flex-none place-items-center rounded-capsule bg-fill-primary text-body-sm font-semibold text-fg-on-primary">
      {index}
    </span>
  );
}

function Step({
  done,
  index,
  last,
  label,
  children,
}: {
  done: boolean;
  index: number;
  last?: boolean;
  label: string;
  children: ReactNode;
}) {
  return (
    <li aria-label={label} className="flex gap-3.5">
      <span className="flex flex-col items-center">
        <StepMark done={done} index={index} />
        {!last && <span aria-hidden="true" className="my-1.5 w-px flex-1 bg-line-hair" />}
      </span>
      <div className={`flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5 ${last ? "" : "pb-7"}`}>
        {children}
      </div>
    </li>
  );
}

/** 第 1 步：连上了就是「已连上本机 herdr-core」卡片；没找到时提示先启动 core 再重新查找。 */
function CoreStep() {
  const core = useLocalCore();
  const reachable = core.data?.current.state === "reachable";
  return (
    <Step done={reachable} index={1} label="本机 core">
      {core.isPending && <Skeleton className="h-15.5 w-full" />}
      {reachable && <DesktopCoreCard />}
      {(core.isError || (core.data && !reachable)) && (
        <section aria-label="本机 core" className="flex flex-col gap-2 text-body">
          <h2 className="m-0 text-body-lg font-semibold">还没找到本机 herdr-core</h2>
          <p className="m-0 text-fg-muted">
            Sigo 在 herdr-core 里看终端。先在终端里运行 <code>hc server start</code>
            ，再点「重新查找」。也可以先进工作台，core 启动后会自动连上。
          </p>
          <span>
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={core.isFetching}
              onClick={() => void core.refetch()}
            >
              重新查找
            </Button>
          </span>
        </section>
      )}
    </Step>
  );
}

/** 本机浏览器：当前账号会话；没有所选服务时为 undefined。 */
function useBrowserAccount(service: URL | undefined) {
  const options = service && accountSessionQuery(service);
  return useQuery({
    queryKey: options?.queryKey ?? ["account", "none"],
    queryFn: options?.queryFn ?? skipToken,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

/** 第 2 步（本机浏览器）：去登录页登录所选服务；已登录时把这台电脑挂到账号。 */
function BrowserAccountStep({ service }: { service: URL | undefined }) {
  const session = useBrowserAccount(service);
  const navigate = useNavigate();
  const location = useLocation();
  const account = session.data;
  return (
    <Step done={Boolean(account)} index={2} last label="登录">
      {service && session.isPending && <Skeleton className="h-20 w-full" />}
      {service && account && (
        <section aria-label="账号" className="flex flex-col gap-2 text-body">
          <span className="text-body-lg font-semibold">已登录 {account.user.email}</span>
          <LocalAccountLink service={service} />
        </section>
      )}
      {service && account === null && (
        <section aria-label="账号" className="flex flex-col items-start gap-2 text-body">
          <span className="text-fg-muted">
            登录后把这台电脑挂到账号，手机和别处的浏览器就能经中继打开它。
          </span>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void navigate({ to: "/login", search: { redirect: location.href } })}
          >
            登录
          </Button>
        </section>
      )}
      {(!service || session.isError) && (
        <p className="m-0 text-fg-muted">账号服务暂不可用，可以先只在这台电脑上用。</p>
      )}
      <span className="flex items-start gap-2 text-body-sm text-fg-subtle">
        <Lock aria-hidden="true" className="mt-0.5 size-3.5 flex-none" />
        终端内容端到端加密，中继只转发密文。
      </span>
    </Step>
  );
}

/** 第 2 步（桌面）：登录，让手机也能用；已登录时显示账号与这台电脑的挂靠结果。 */
function AccountStep() {
  const account = useDesktopAccount();
  const state = account.data;
  const signedIn = state?.kind === "signed_in";
  return (
    <Step done={signedIn} index={2} last label="登录">
      {account.isPending && <Skeleton className="h-20 w-full" />}
      {(state?.kind === "signed_out" || state?.kind === "signing_in") && (
        <DesktopSignIn state={state} />
      )}
      {state?.kind === "signed_in" && (
        <section aria-label="账号" className="flex flex-col gap-1 text-body">
          <span className="text-body-lg font-semibold">已登录 {state.account.email}</span>
          <span className="text-fg-muted">{linkText(state)}</span>
        </section>
      )}
      {(account.isError || state?.kind === "unavailable") && (
        <p className="m-0 text-fg-muted">账号服务暂不可用，可以先只在这台电脑上用。</p>
      )}
      <span className="flex items-start gap-2 text-body-sm text-fg-subtle">
        <Lock aria-hidden="true" className="mt-0.5 size-3.5 flex-none" />
        终端内容端到端加密，中继只转发密文。
      </span>
    </Step>
  );
}

export function DesktopWelcome() {
  const { host, service } = useWorkbench();
  const account = useDesktopAccount().data;
  const browserAccount = useBrowserAccount(host ? undefined : service).data;
  const complete = useCompleteOnboarding();
  const signedIn = account?.kind === "signed_in" ? account : undefined;
  const browserSignedIn = Boolean(browserAccount);
  return (
    <div className="min-h-dvh text-body">
      {/* 窗口没有系统标题栏时，顶部 44px 留作拖动区（样式只在 macOS 桌面生效）。 */}
      <div className="window-drag" aria-hidden="true" />
      <main
        data-layout="welcome"
        aria-labelledby="welcome-heading"
        className="mx-auto flex max-w-132 flex-col gap-8 px-6 pt-23 pb-8"
      >
        <div className="flex flex-col gap-2.5 [&_svg]:size-9">
          <SigoMark />
          <h1 id="welcome-heading" className="m-0 mt-2 text-headline font-semibold">
            欢迎使用 Sigo
          </h1>
          <p className="m-0 text-body-lg text-fg-muted">在这台电脑上看终端，离开时用手机接着回。</p>
        </div>
        <ol aria-label="开始使用" className="m-0 flex list-none flex-col p-0">
          <CoreStep />
          {host ? <AccountStep /> : <BrowserAccountStep service={service} />}
        </ol>
        {complete.isError && (
          <Alert variant="destructive">
            <AlertDescription>没有记下，请重试。</AlertDescription>
          </Alert>
        )}
        <div className="flex items-center justify-between gap-4 border-t border-line-hair pt-4 text-body-sm">
          {signedIn || browserSignedIn ? (
            <Button
              type="button"
              variant="primary"
              disabled={complete.isPending}
              onClick={() => complete.mutate()}
            >
              进入工作台
            </Button>
          ) : (
            <Button
              type="button"
              variant="link"
              size="small"
              className="px-0 text-fg-muted"
              disabled={complete.isPending}
              onClick={() => complete.mutate()}
            >
              暂不登录，只在这台电脑上用
            </Button>
          )}
          {signedIn && (
            <span className="text-fg-subtle">
              服务器 · {officialService?.host === signedIn.server ? "官方" : signedIn.server}
            </span>
          )}
        </div>
      </main>
    </div>
  );
}
