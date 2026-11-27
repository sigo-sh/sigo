import { Link, useRouter } from "@tanstack/react-router";

import { Alert, AlertDescription, Button, buttonVariants, cn, Skeleton } from "./ui/index.ts";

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

/** 地址不对应任何页面（打错、链接被截断）：说明原因，给回首页的入口（桌面首页是本机工作台）。 */
export function RouteNotFound() {
  return (
    <main className="flex flex-col items-start gap-3">
      <h1 className="m-0 text-headline font-semibold">找不到这个页面</h1>
      <Alert>
        <AlertDescription>地址可能输错了，或者链接不完整。</AlertDescription>
      </Alert>
      {/* 全局 `a` 的强调色压过按钮文字色，链接按钮显式用按钮前景色、去掉下划线。 */}
      <Link
        to="/"
        className={cn(buttonVariants({ variant: "secondary" }), "text-foreground! no-underline")}
      >
        回到首页
      </Link>
    </main>
  );
}
