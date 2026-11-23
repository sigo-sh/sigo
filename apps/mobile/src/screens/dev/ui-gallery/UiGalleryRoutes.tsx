// 组件 Gallery 两条路由的守门容器（ADR-0185 决策 7，SIGLA-1592）：`app/dev/ui/*` 薄 wrapper 只 re-export 这里。
// mainnet 包：两条路由都重定向回首页，Gallery 屏连同故事注册表不进产物；testnet 包：懒加载真屏。
import { lazy, Suspense } from "react";
import { Redirect } from "expo-router";

import { LoadingPanel, Screen } from "../../../ui";

// 🔒 必须是字面量 `process.env.EXPO_PUBLIC_HL_NETWORK === "testnet"` 的三元（不能调 `isGalleryVisible`）：
// release 构建期 Expo 先把 env 内联成字符串，metro 常量折叠再把 mainnet 分支折成 `null`、剪掉 `import()`
// 后才收集依赖——故事注册表与全部 `*.gallery.tsx` 因此不进 mainnet bundle。别改成静态 import。
const GalleryListScreen =
  process.env.EXPO_PUBLIC_HL_NETWORK === "testnet"
    ? lazy(() => import("./GalleryListScreen").then((m) => ({ default: m.GalleryListScreen })))
    : null;
const GalleryComponentScreen =
  process.env.EXPO_PUBLIC_HL_NETWORK === "testnet"
    ? lazy(() =>
        import("./GalleryComponentScreen").then((m) => ({ default: m.GalleryComponentScreen })),
      )
    : null;

function Loading() {
  return (
    <Screen surface="plain">
      <LoadingPanel fill />
    </Screen>
  );
}

export function UiGalleryListRoute() {
  if (GalleryListScreen === null) return <Redirect href="/" />;
  return (
    <Suspense fallback={<Loading />}>
      <GalleryListScreen />
    </Suspense>
  );
}

export function UiGalleryComponentRoute() {
  if (GalleryComponentScreen === null) return <Redirect href="/" />;
  return (
    <Suspense fallback={<Loading />}>
      <GalleryComponentScreen />
    </Suspense>
  );
}
