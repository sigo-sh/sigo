import { useRouter } from "@tanstack/react-router";

import { Alert, AlertDescription, Button, Skeleton } from "./ui/index.ts";

// 路由级的默认加载态与错误态（路由工厂里设为默认值）：路由 loader 预取页面数据时显示，各路由可以按需覆盖。

export function RoutePending() {
  return (
    <main role="status" className="flex items-center gap-3">
      <Skeleton className="h-4 w-48" />
      <span className="sr-only">正在加载…</span>
    </main>
  );
}

/** 重试时让路由重新跑守卫和 loader。 */
export function RouteError() {
  const router = useRouter();
  return (
    <main className="flex flex-col items-start gap-3">
      <Alert variant="destructive">
        <AlertDescription>页面没有加载出来，请重试。</AlertDescription>
      </Alert>
      <Button type="button" variant="secondary" onClick={() => void router.invalidate()}>
        重试
      </Button>
    </main>
  );
}
