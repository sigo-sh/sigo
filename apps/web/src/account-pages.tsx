import type { AccountProvider } from "@herdbeat/accounts/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import {
  readAccount,
  readServiceMetadata,
  signInHref,
  signOut,
  type AccountState,
} from "./account-api.ts";
import { GitHubMark, GoogleMark, HerdbeatMark } from "./brand-icons.tsx";
import { Alert, AlertDescription, Button, Skeleton } from "./ui/index.ts";

// 账号路径的页面：登录（WebPair 画板）与「我的电脑」（WebEnvironments 画板）。

const PROVIDERS = {
  github: { label: "使用 GitHub 继续", icon: <GitHubMark />, variant: "primary" },
  google: { label: "使用 Google 继续", icon: <GoogleMark />, variant: "outline" },
} as const satisfies Record<
  AccountProvider,
  { label: string; icon: ReactNode; variant: "primary" | "outline" }
>;

function Brand() {
  return (
    <span className="flex items-center gap-2.5 text-[14px] font-semibold">
      <HerdbeatMark />
      Herdbeat
    </span>
  );
}

function SignInPage({ service, signInFailed }: { service: URL; signInFailed: boolean }) {
  const metadata = useQuery({
    queryKey: ["service-metadata", service.origin],
    queryFn: ({ signal }) => readServiceMetadata(service, signal),
    retry: false,
  });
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
        {signInFailed && (
          <Alert variant="destructive">
            <AlertDescription>登录没有完成，请重试。</AlertDescription>
          </Alert>
        )}
        {metadata.isError && (
          <Alert variant="destructive">
            <AlertDescription>连不上这台服务器，请检查服务地址后重试。</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col gap-2">
          {metadata.isPending && <Skeleton className="h-10 w-full" />}
          {metadata.data?.providers.map((provider) => {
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
            <LaptopIcon />
            还没有电脑？在电脑上装 Herdbeat 并登录同一账号。
          </li>
        </ul>
      </main>
      <footer className="flex justify-center gap-1.5 p-5 text-[12px] text-muted-foreground">
        服务器 · {service.host}
      </footer>
    </div>
  );
}

function EnvironmentsPage({
  service,
  account,
}: {
  service: URL;
  account: NonNullable<AccountState["account"]>;
}) {
  const client = useQueryClient();
  const leave = useMutation({
    mutationFn: () => signOut(service),
    onSuccess: () =>
      client.setQueryData<AccountState>(["account", service.origin], {
        account: null,
        signInFailed: false,
      }),
  });
  const { name } = account.user;
  return (
    <>
      <header>
        <Brand />
        <span className="flex-1" />
        <span className="flex items-center gap-2 text-[12px] font-normal text-muted-foreground">
          <span
            aria-hidden="true"
            className="grid size-6 place-items-center rounded-full bg-fill-2 text-[11px] font-semibold text-foreground"
          >
            {name.slice(0, 1).toUpperCase()}
          </span>
          {name}
        </span>
        <Button
          type="button"
          variant="outline"
          size="small"
          loading={leave.isPending}
          onClick={() => leave.mutate()}
        >
          退出登录
        </Button>
      </header>
      <main data-layout="environments" className="flex flex-col gap-6">
        {leave.isError && (
          <Alert variant="destructive">
            <AlertDescription>退出没有成功，请重试。</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 text-[22px] leading-7 font-semibold">我的电脑</h1>
          <p className="m-0">通过中继连接，内容端到端加密，中继看不到终端里的字。</p>
        </div>
        <section
          aria-label="电脑列表"
          className="rounded-container border border-border px-[18px] py-8 text-center text-muted-foreground"
        >
          还没有电脑挂到这个账号。
        </section>
        <p className="m-0 text-[12px] leading-[18px]">
          在电脑上装 Herdbeat 并登录 {name}，它会自动出现在这里。没有图形界面的服务器运行{" "}
          <code className="font-mono">herdbeat login</code>。
        </p>
      </main>
    </>
  );
}

export function AccountApp({ service }: { service: URL }) {
  const state = useQuery({
    queryKey: ["account", service.origin],
    queryFn: ({ signal }) => readAccount(service, signal),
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
  const { account, signInFailed } = state.data;
  return account ? (
    <EnvironmentsPage service={service} account={account} />
  ) : (
    <SignInPage service={service} signInFailed={signInFailed} />
  );
}

function LockIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      className="mt-0.5 flex-none"
      aria-hidden="true"
    >
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

function LaptopIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      className="mt-0.5 flex-none"
      aria-hidden="true"
    >
      <rect x="2.5" y="3" width="11" height="7.5" rx="1.2" />
      <path d="M1 13h14" />
    </svg>
  );
}
