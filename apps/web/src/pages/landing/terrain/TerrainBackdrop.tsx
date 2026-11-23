/**
 * 首页背景：山脊线地形。
 *
 * SSG 产物里只有一块纯底色（server-safe）；canvas 与行情是客户端岛——要打 HL `/info`、碰
 * `window`，那条闭包不能进服务端模块图（ADR-0098），故 `ClientOnly` + `lazy`。
 *
 * 两个岛分开拆包、各自一个 Suspense：canvas 岛只有纯渲染器，先到先画；行情岛（shared-kernel +
 * React Query）晚到只是标签晚出，不拖山体首帧。
 */
import { lazy, Suspense, useRef, type RefObject } from "react";
import { ClientOnly } from "@tanstack/react-router";

import type { TerrainLabel } from "./terrainRenderer";

const loadCanvas = () => import("./TerrainCanvas");
const loadQuotes = () => import("./TerrainQuotesIsland");

// 本模块一求值就开始下两个岛，不等水合完 `ClientOnly` 才渲染 lazy 时再下（省一段串行等待）。
// 服务端 prerender 不发：浏览器闭包不进服务端模块图。重复 import() 命中同一模块记录，不会重下。
if (typeof window !== "undefined") {
  void loadCanvas();
  void loadQuotes();
}

// named export（no-default-export 护栏）→ lazy 适配。
const TerrainCanvas = lazy(() => loadCanvas().then((m) => ({ default: m.TerrainCanvas })));
const TerrainQuotesIsland = lazy(() =>
  loadQuotes().then((m) => ({ default: m.TerrainQuotesIsland })),
);

const NO_LABELS: readonly (TerrainLabel | undefined)[] = [];

interface TerrainBackdropProps {
  readonly copyRef: RefObject<HTMLElement | null>;
}

export function TerrainBackdrop({ copyRef }: TerrainBackdropProps) {
  const labelsRef = useRef<readonly (TerrainLabel | undefined)[]>(NO_LABELS);

  return (
    <div aria-hidden="true" className="bg-background absolute inset-0">
      <ClientOnly>
        <Suspense>
          <TerrainCanvas copyRef={copyRef} labelsRef={labelsRef} />
        </Suspense>
        <Suspense>
          <TerrainQuotesIsland labelsRef={labelsRef} />
        </Suspense>
      </ClientOnly>
    </div>
  );
}
