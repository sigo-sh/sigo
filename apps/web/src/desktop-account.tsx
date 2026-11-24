import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { PROVIDERS } from "./account-pages.tsx";
import {
  desktopAccountSchema,
  desktopWorkbench,
  type DesktopAccountState,
} from "./desktop-workbench.ts";
import { Alert, AlertDescription, Button } from "./ui/index.ts";

// 桌面登录入口，文案取自 DeskCoreMissing 画板第 2 步。账号会话留在主进程，这里只显示状态并发起登录。

const accountKey = ["desktop-account"] as const;

async function readAccount(): Promise<DesktopAccountState> {
  if (!desktopWorkbench) return { kind: "unavailable" };
  const state = desktopAccountSchema.safeParse(await desktopWorkbench.account());
  if (!state.success) throw new Error("Invalid desktop account state.");
  return state.data;
}

function linkText(state: Extract<DesktopAccountState, { kind: "signed_in" }>) {
  switch (state.link) {
    case "linked":
      return "这台电脑已出现在你所有设备上。";
    case "quota_reached":
      return `账号的电脑已达上限（${state.quota ?? "?"} / ${state.quota ?? "?"} 台），这台电脑没有挂上。手机和浏览器不占名额。`;
    case "environment_taken":
      return "这台电脑已经挂在另一个账号上。";
    case "failed":
      return "这台电脑还没挂到账号：连不上账号服务。";
  }
}

export function DesktopAccount() {
  const queryClient = useQueryClient();
  const account = useQuery({ queryKey: accountKey, queryFn: readAccount });
  useEffect(
    () =>
      desktopWorkbench?.onAccountChange(() => {
        void queryClient.invalidateQueries({ queryKey: accountKey });
      }),
    [queryClient],
  );
  const state = account.data;
  if (!desktopWorkbench || !state || state.kind === "unavailable") return null;

  if (state.kind === "signed_in")
    return (
      <section aria-label="账号" className="flex flex-col gap-1 text-[13px]">
        <span className="font-semibold">已登录 {state.account.name}</span>
        <span className={state.link === "linked" ? "text-muted-foreground" : "text-destructive"}>
          {linkText(state)}
        </span>
      </section>
    );

  if (state.kind === "signing_in")
    return (
      <section aria-label="账号" className="flex items-center gap-3 text-[13px]">
        <span>在浏览器中完成登录…</span>
        <Button type="button" size="small" onClick={() => void desktopWorkbench?.cancelSignIn()}>
          取消
        </Button>
      </section>
    );

  return (
    <section aria-label="账号" className="flex flex-col gap-2 text-[13px]">
      <span className="font-semibold">登录，让手机也能用</span>
      <span className="text-muted-foreground">
        登录后这台电脑会出现在你所有设备上。不用开端口，也不用配 VPN。
      </span>
      {state.failed && (
        <Alert variant="destructive">
          <AlertDescription>
            {state.failed === "sign_in_failed"
              ? "登录没有完成，请重试。"
              : "连不上账号服务，请检查网络后重试。"}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex gap-2">
        {state.providers.map((provider) => {
          const { label, icon, variant } = PROVIDERS[provider];
          return (
            <Button
              key={provider}
              type="button"
              variant={variant}
              leftIcon={icon}
              onClick={() => void desktopWorkbench?.signIn(provider)}
            >
              {label}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
