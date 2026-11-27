import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { Alert, AlertDescription, Button } from "../../ui/index.ts";

// 账号路径的整页状态：地址里没有可用的服务，或读不到账号服务（路由守卫、loader 失败时的错误态）。

/** 没带服务地址、或 `service` 不合法，且构建期没配官方服务：Web 只经账号和中继打开电脑，引导用户从服务的登录链接进入。 */
export function MissingService() {
  return (
    <main data-layout="sign-in" className="flex w-full flex-1 flex-col gap-3">
      <h1 className="m-0 text-headline font-semibold">打开 Sigo</h1>
      <p className="m-0 text-body-lg">
        这个地址缺少有效的服务参数。请从你的 Sigo 服务给出的链接打开，或在电脑上运行 sigo login
        后按提示的地址登录。
      </p>
    </main>
  );
}

/**
 * 账号路由的错误态。重试时丢掉缓存的会话、标记其余查询过期，再让路由重跑守卫和 loader：
 * 守卫重新向服务确认会话，不会因为缓存里还是「已登录」而一直停在这里。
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
        <AlertDescription>连不上账号服务，请稍后重试。</AlertDescription>
      </Alert>
      <Button type="button" variant="secondary" onClick={() => void retry()}>
        重试
      </Button>
    </main>
  );
}
