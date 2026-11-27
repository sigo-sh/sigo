import { Check, Lock } from "lucide-react";
import type { ReactNode } from "react";

import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { SigoMark } from "../account/brand-icons.tsx";
import { officialService } from "../account/service-choice.ts";
import { linkText, DesktopSignIn } from "./desktop-account.tsx";
import { DesktopCoreCard } from "./desktop-core.tsx";
import { useCompleteOnboarding, useDesktopAccount, useDesktopCore } from "./use-desktop.ts";

// DeskCoreMissing 画板：桌面首次启动的引导。第 1 步是本机 core（已连上与「更改」，没找到时提示启动），
// 第 2 步是登录；「暂不登录」或登录后「进入工作台」都记为走完，之后的启动直接进工作台，改 core 去设置页「通用」。

function StepMark({ done, index }: { done: boolean; index: number }) {
  return done ? (
    <span className="grid size-6 flex-none place-items-center rounded-full bg-status-done-dim text-status-done">
      <Check aria-hidden="true" className="size-3" strokeWidth={2.2} />
    </span>
  ) : (
    <span className="grid size-6 flex-none place-items-center rounded-full bg-primary text-body-sm font-semibold text-primary-foreground">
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
        {!last && <span aria-hidden="true" className="my-1.5 w-px flex-1 bg-hair" />}
      </span>
      <div className={`flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5 ${last ? "" : "pb-7"}`}>
        {children}
      </div>
    </li>
  );
}

/** 第 1 步：连上了就是「已连上本机 herdr-core」卡片；没找到时提示先启动 core 再重新查找。 */
function CoreStep() {
  const core = useDesktopCore();
  const reachable = core.data?.current.state === "reachable";
  return (
    <Step done={reachable} index={1} label="本机 core">
      {core.isPending && <Skeleton className="h-15.5 w-full" />}
      {reachable && <DesktopCoreCard />}
      {(core.isError || (core.data && !reachable)) && (
        <section aria-label="本机 core" className="flex flex-col gap-2 text-body">
          <h2 className="m-0 text-body-lg font-semibold">还没找到本机 herdr-core</h2>
          <p className="m-0 text-muted-foreground">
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

/** 第 2 步：登录，让手机也能用；已登录时显示账号与这台电脑的挂靠结果。 */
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
          <span className="text-muted-foreground">{linkText(state)}</span>
        </section>
      )}
      {(account.isError || state?.kind === "unavailable") && (
        <p className="m-0 text-muted-foreground">账号服务暂不可用，可以先只在这台电脑上用。</p>
      )}
      <span className="flex items-start gap-2 text-body-sm text-text-3">
        <Lock aria-hidden="true" className="mt-0.5 size-3.5 flex-none" />
        终端内容端到端加密，中继只转发密文。
      </span>
    </Step>
  );
}

export function DesktopWelcome() {
  const account = useDesktopAccount().data;
  const complete = useCompleteOnboarding();
  const signedIn = account?.kind === "signed_in" ? account : undefined;
  return (
    <div className="min-h-dvh text-body">
      {/* 窗口没有系统标题栏时，顶部 44px 留作拖动区（样式只在 macOS 桌面生效）。 */}
      <div className="window-drag" aria-hidden="true" />
      <main
        data-layout="welcome"
        aria-labelledby="welcome-heading"
        className="mx-auto flex max-w-115 flex-col gap-8 px-6 pt-27 pb-8"
      >
        <div className="flex flex-col gap-2.5 [&_svg]:size-9">
          <SigoMark />
          <h1 id="welcome-heading" className="m-0 mt-2 text-headline font-semibold">
            欢迎使用 Sigo
          </h1>
          <p className="m-0 text-body-lg text-muted-foreground">
            在这台电脑上看终端，离开时用手机接着回。
          </p>
        </div>
        <ol aria-label="开始使用" className="m-0 flex list-none flex-col p-0">
          <CoreStep />
          <AccountStep />
        </ol>
        {complete.isError && (
          <Alert variant="destructive">
            <AlertDescription>没有记下，请重试。</AlertDescription>
          </Alert>
        )}
        <div className="flex items-center justify-between gap-4 border-t border-hair pt-4 text-body-sm">
          {signedIn ? (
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
              className="px-0 text-muted-foreground"
              disabled={complete.isPending}
              onClick={() => complete.mutate()}
            >
              暂不登录，只在这台电脑上用
            </Button>
          )}
          {signedIn && (
            <span className="text-text-3">
              服务器 · {officialService?.host === signedIn.server ? "官方" : signedIn.server}
            </span>
          )}
        </div>
      </main>
    </div>
  );
}
