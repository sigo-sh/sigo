import type { AccountProvider } from "@herdbeat/accounts/contract";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { pendingUserCode, probeService, readAccount, signInHref } from "./account-api.ts";
import { Brand, LaptopIcon, LockIcon } from "./account-chrome.tsx";
import type { AccountLaunch } from "./account-launch.ts";
import { AppleMark, GitHubMark, GoogleMark } from "./brand-icons.tsx";
import { DeviceConfirmPage } from "./device-confirm.tsx";
import { EnvironmentsPage } from "./environments-page.tsx";
import { ServiceFooter, serviceProblemMessage } from "./service-switch.tsx";
import { Alert, AlertDescription, Button, Skeleton } from "./ui/index.ts";

// 账号路径的页面：登录（WebPair 画板）、`herdbeat login` 确认页与「我的电脑」（WebEnvironments 画板）。

export const PROVIDERS = {
  github: { label: "使用 GitHub 继续", icon: <GitHubMark />, variant: "primary" },
  google: { label: "使用 Google 继续", icon: <GoogleMark />, variant: "outline" },
  // 服务配置了 Apple 时 Web 也提供（HERD-45）；设计稿 README 只在 iOS 上列 Apple，桌面不提供。
  apple: { label: "使用 Apple 继续", icon: <AppleMark />, variant: "outline" },
} as const satisfies Record<
  AccountProvider,
  { label: string; icon: ReactNode; variant: "primary" | "outline" }
>;

function SignInPage({
  service,
  signInFailed,
  accountDeleted,
}: {
  service: URL;
  signInFailed: boolean;
  accountDeleted: boolean;
}) {
  const metadata = useQuery({
    queryKey: ["service-metadata", service.origin],
    queryFn: ({ signal }) => probeService(service, signal),
    retry: false,
  });
  const probe = metadata.data;
  return (
    <div className="flex min-h-dvh flex-col">
      <header data-layout="plain">
        <Brand />
      </header>
      <main data-layout="sign-in" className="flex w-full flex-1 flex-col gap-7">
        <div className="flex flex-col gap-2 text-center">
          <h1 className="m-0 text-[22px] leading-7 font-semibold">登录 Herdbeat</h1>
          <p className="m-0 text-[14px] leading-[21px]">
            登录后能看到你账号里的所有电脑，打开终端接着干活。
          </p>
        </div>
        {accountDeleted && (
          <Alert role="status">
            <AlertDescription>
              账号已删除。电脑上已信任的设备仍能访问，可以在电脑上撤销。
            </AlertDescription>
          </Alert>
        )}
        {signInFailed && (
          <Alert variant="destructive">
            <AlertDescription>登录没有完成，请重试。</AlertDescription>
          </Alert>
        )}
        {probe && !probe.ok && (
          <Alert variant="destructive">
            <AlertDescription>{serviceProblemMessage(probe, service)}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col gap-2">
          {metadata.isPending && <Skeleton className="h-10 w-full" />}
          {probe?.ok &&
            probe.metadata.providers.map((provider) => {
              const { label, icon, variant } = PROVIDERS[provider];
              return (
                <Button
                  key={provider}
                  type="button"
                  variant={variant}
                  size="large"
                  leftIcon={icon}
                  onClick={() => window.location.assign(signInHref(service, provider))}
                >
                  {label}
                </Button>
              );
            })}
        </div>
        <ul className="m-0 flex list-none flex-col gap-2.5 border-t border-border pt-4 pl-0 text-[12px] leading-[18px] text-muted-foreground">
          <li className="flex gap-2.5">
            <LockIcon />
            终端内容端到端加密，中继和我们都看不到。
          </li>
          <li className="flex gap-2.5">
            <LaptopIcon className="mt-0.5 flex-none" />
            还没有电脑？在电脑上装 Herdbeat 并登录同一账号。
          </li>
        </ul>
      </main>
      <ServiceFooter service={service} />
    </div>
  );
}

export function AccountApp({ service, launch }: { service: URL; launch: AccountLaunch }) {
  // 带短码打开时先确认；确认页处理完会清掉短码，刷新或「查看我的电脑」回到列表。
  const [userCode] = useState(() => pendingUserCode(service, launch.userCode));
  const state = useQuery({
    queryKey: ["account", service.origin],
    queryFn: ({ signal }) => readAccount(service, launch.handoff, signal),
    retry: false,
  });
  if (state.isPending)
    return (
      <main role="status">
        <Skeleton className="h-4 w-48" />
        <span className="sr-only">正在读取账号…</span>
      </main>
    );
  if (state.isError)
    return (
      <main className="flex flex-col items-start gap-3">
        <Alert variant="destructive">
          <AlertDescription>连不上账号服务，请稍后重试。</AlertDescription>
        </Alert>
        <Button type="button" variant="secondary" onClick={() => void state.refetch()}>
          重试
        </Button>
      </main>
    );
  const { account, signInFailed, accountDeleted = false } = state.data;
  if (account && userCode)
    return (
      <DeviceConfirmPage service={service} userCode={userCode} accountName={account.user.name} />
    );
  return account ? (
    <EnvironmentsPage service={service} name={account.user.name} />
  ) : (
    <SignInPage service={service} signInFailed={signInFailed} accountDeleted={accountDeleted} />
  );
}
