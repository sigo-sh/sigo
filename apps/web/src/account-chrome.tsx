import { useMutation, useQueryClient } from "@tanstack/react-query";

import { signOut, type AccountState } from "./account-api.ts";
import { HerdbeatMark } from "./brand-icons.tsx";
import { Alert, AlertDescription, Button } from "./ui/index.ts";

// 账号页共用的外框：品牌、已登录账号与退出（WebEnvironments 画板的顶栏）以及线框图标。

export function Brand() {
  return (
    <span className="flex items-center gap-2.5 text-[14px] font-semibold">
      <HerdbeatMark />
      Herdbeat
    </span>
  );
}

export function AccountHeader({ service, name }: { service: URL; name: string }) {
  const client = useQueryClient();
  const leave = useMutation({
    mutationFn: () => signOut(service),
    onSuccess: () =>
      client.setQueryData<AccountState>(["account", service.origin], {
        account: null,
        signInFailed: false,
      }),
  });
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
      {leave.isError && (
        <Alert variant="destructive-banner">
          <AlertDescription>退出没有成功，请重试。</AlertDescription>
        </Alert>
      )}
    </>
  );
}

export function LaptopIcon({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      className={className}
      aria-hidden="true"
    >
      <rect x="2.5" y="3" width="11" height="7.5" rx="1.2" />
      <path d="M1 13h14" />
    </svg>
  );
}

export function LockIcon() {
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
