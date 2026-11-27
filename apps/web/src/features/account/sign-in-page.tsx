import type { AccountProvider } from "@sigo/accounts/contract";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { probeService, signInHref } from "./account-api.ts";
import { Brand, LaptopIcon, LockIcon } from "./account-chrome.tsx";
import { readAccountNotice, saveReturnPath, type AccountNotice } from "./account-session.ts";
import { MissingService } from "./account-states.tsx";
import { AppleMark, GitHubMark, GoogleMark } from "./brand-icons.tsx";
import { leaveApp } from "./page-location.ts";
import { selectedService } from "./service-choice.ts";
import { ServiceFooter, serviceProblemMessage } from "./service-switch.tsx";

// 登录页（WebPair 画板，路由 `/login`）。登录后回到 `returnPath`（守卫带来的原地址），没有时回「我的电脑」。

export const PROVIDERS = {
  github: { label: "使用 GitHub 继续", icon: <GitHubMark />, variant: "primary" },
  google: { label: "使用 Google 继续", icon: <GoogleMark />, variant: "outline" },
  // 服务配置了 Apple 时 Web 也提供（SIGO-45）；设计稿 README 只在 iOS 上列 Apple，桌面不提供。
  apple: { label: "使用 Apple 继续", icon: <AppleMark />, variant: "outline" },
} as const satisfies Record<
  AccountProvider,
  { label: string; icon: ReactNode; variant: "primary" | "outline" }
>;

function SignInPage({
  service,
  notice,
  returnPath,
}: {
  service: URL;
  notice: AccountNotice | undefined;
  returnPath: string | undefined;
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
          <h1 className="m-0 text-headline font-semibold">登录 Sigo</h1>
          <p className="m-0 text-body-lg">登录后能看到你账号里的所有电脑，打开终端接着干活。</p>
        </div>
        {notice === "account-deleted" && (
          <Alert role="status">
            <AlertDescription>
              账号已删除。电脑上已信任的设备仍能访问，可以在电脑上撤销。
            </AlertDescription>
          </Alert>
        )}
        {notice === "sign-in-failed" && (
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
                  onClick={() => {
                    // 第三方登录离开本站，落点固定是 Web 首页：先记下原地址，交接回来后守卫跳回去。
                    saveReturnPath(service, returnPath);
                    leaveApp(signInHref(service, provider));
                  }}
                >
                  {label}
                </Button>
              );
            })}
        </div>
        <ul className="m-0 flex list-none flex-col gap-2.5 border-t border-border pt-4 pl-0 text-body-sm text-muted-foreground">
          <li className="flex gap-2.5">
            <LockIcon />
            终端内容端到端加密，中继和我们都看不到。
          </li>
          <li className="flex gap-2.5">
            <LaptopIcon className="mt-0.5 flex-none" />
            还没有电脑？在电脑上装 Sigo 并登录同一账号。
          </li>
        </ul>
      </main>
      <ServiceFooter service={service} />
    </div>
  );
}

const route = getRouteApi("/login");

/** `/login` 路由的页面：提示经 history state 带来，原地址在 search 的 `redirect` 里。 */
export function LoginPage() {
  const search = route.useSearch();
  const service = selectedService(search);
  const notice = useLocation({
    select: (location) => readAccountNotice(location.state.accountNotice),
  });
  if (!service) return <MissingService />;
  return <SignInPage service={service} notice={notice} returnPath={search.redirect} />;
}
