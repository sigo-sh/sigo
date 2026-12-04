import { Link, useRouter } from "@tanstack/react-router";

import { Alert, AlertDescription, Button, buttonVariants, cn, Skeleton } from "./ui/index.ts";

// 路由级的默认加载态与错误态（路由工厂里设为默认值）：路由 loader 预取页面数据时显示，各路由可以按需覆盖。

export function RoutePending() {
  return (
    <main role="status" className="flex items-center gap-3">
      <Skeleton className="h-4 w-48" />
      <span className="sr-only">Loading…</span>
    </main>
  );
}

/** Retrying re-runs route guards and loaders. */
export function RouteError() {
  const router = useRouter();
  return (
    <main className="flex flex-col items-start gap-3">
      <Alert variant="destructive">
        <AlertDescription>Failed to load page. Please try again.</AlertDescription>
      </Alert>
      <Button type="button" variant="secondary" onClick={() => void router.invalidate()}>
        Retry
      </Button>
    </main>
  );
}

/** URL does not match any route: explain why and provide a link back home. */
export function RouteNotFound() {
  return (
    <main className="flex flex-col items-start gap-3">
      <h1 className="m-0 text-headline font-semibold">Page not found</h1>
      <Alert>
        <AlertDescription>The URL may be mistyped or the link may be incomplete.</AlertDescription>
      </Alert>
      {/* Override global `a` accent color so link-styled button keeps button foreground and no underline. */}
      <Link
        to="/"
        className={cn(buttonVariants({ variant: "secondary" }), "text-fg! no-underline")}
      >
        Back to home
      </Link>
    </main>
  );
}
