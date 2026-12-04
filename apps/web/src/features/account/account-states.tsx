import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { Alert, AlertDescription, Button } from "../../ui/index.ts";

// 账号路径的整页状态：地址里没有可用的服务，或读不到账号服务（路由守卫、loader 失败时的错误态）。

/** 没带服务地址、或 `service` 不合法，且构建期没配官方服务：Web 只经账号和中继打开电脑，引导用户从服务的登录链接进入。 */
export function MissingService() {
  return (
    <main data-layout="sign-in" className="flex w-full flex-1 flex-col gap-3">
      <h1 className="m-0 text-headline font-semibold">Open Sigo</h1>
      <p className="m-0 text-body-lg">
        This link is missing a valid service parameter. Open Sigo from your service link, or run
        sigo login on a computer and open the URL it prints.
      </p>
    </main>
  );
}

/** Shown on desktop when opening another computer without a configured Sigo service. */
export function DesktopMissingService() {
  return (
    <main data-layout="sign-in" className="flex w-full flex-1 flex-col gap-3">
      <h1 className="m-0 text-headline font-semibold">Can't open this computer</h1>
      <p className="m-0 text-body-lg">
        Sigo on this computer has no service configured and can only open this computer. Other
        computers on your account open through a Sigo service relay.
      </p>
    </main>
  );
}

/**
 * Error state for account routes. Retrying clears the cached session, marks other queries stale,
 * and invalidates the router so guards re-check the session against the service.
 */
export function AccountLoadError() {
  const router = useRouter();
  const queryClient = useQueryClient();
  async function retry() {
    queryClient.removeQueries({ queryKey: ["account"] });
    await queryClient.invalidateQueries();
    await router.invalidate();
  }
  return (
    <main className="flex flex-col items-start gap-3">
      <Alert variant="destructive">
        <AlertDescription>
          Could not reach the account service. Please try again later.
        </AlertDescription>
      </Alert>
      <Button type="button" variant="secondary" onClick={() => void retry()}>
        Retry
      </Button>
    </main>
  );
}
