/**
 * 山脊线地形 canvas（客户端岛的渲染体）。
 *
 * canvas 是外部命令式系统，动画循环 / ResizeObserver / 指针监听都属「与外部系统同步」，
 * 住 effect 是合法的；React 侧只负责挂载点。报价由行情岛写进 `labelsRef`，每帧读取（不重建循环）。
 * 颜色每帧从主题 token 的计算样式读，浅 / 深色与切换主题天然跟随。
 */
import { useEffect, useRef, type RefObject } from "react";

import {
  createTerrainRenderer,
  TERRAIN_INTRO_MS,
  TERRAIN_NARROW,
  TERRAIN_STILL_TIME,
  type TerrainLabel,
  type TerrainPointer,
} from "./terrainRenderer";

const FRAME_MS = 33;
const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";

interface TerrainCanvasProps {
  /** 文案块——窄屏下山脊要躲到它的底边之下。 */
  readonly copyRef: RefObject<HTMLElement | null>;
  /** 峰顶标签（行情岛写入，每帧读取；没到时是空数组，峰上不画标签）。 */
  readonly labelsRef: RefObject<readonly (TerrainLabel | undefined)[]>;
}

export function TerrainCanvas({ copyRef, labelsRef }: TerrainCanvasProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const longRef = useRef<HTMLSpanElement>(null);
  const shortRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const longEl = longRef.current;
    const shortEl = shortRef.current;
    const ctx = canvas?.getContext("2d");
    if (!root || !canvas || !longEl || !shortEl || !ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const renderer = createTerrainRenderer();
    const pointer: TerrainPointer = { x: 0, y: 0, k: 0 };
    const pointerTarget: TerrainPointer = { x: 0, y: 0, k: 0 };
    const introStart = performance.now();
    let dpr = 1;
    let mouseX = 0;
    let parallax = 0;
    let elapsed = 0;
    let lastDraw = 0;
    let frameId = 0;

    const draw = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const cs = getComputedStyle(root);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pointer.x += (pointerTarget.x - pointer.x) * 0.1;
      pointer.y += (pointerTarget.y - pointer.y) * 0.1;
      pointer.k += (pointerTarget.k - pointer.k) * 0.05;
      parallax += (mouseX - parallax) * 0.06;
      const copy = copyRef.current;
      renderer.draw(ctx, w, h, {
        time: reduced ? TERRAIN_STILL_TIME : TERRAIN_STILL_TIME + elapsed / 1000,
        fg: cs.color,
        bg: cs.backgroundColor,
        long: getComputedStyle(longEl).color,
        short: getComputedStyle(shortEl).color,
        mono: MONO,
        labels: labelsRef.current,
        shift: parallax * 14,
        intro: reduced ? 1 : (performance.now() - introStart) / TERRAIN_INTRO_MS,
        still: reduced,
        pointer,
        copyBottom: copy
          ? copy.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top
          : 0,
      });
    };

    const measure = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      draw();
    };

    const tick = (now: number) => {
      frameId = requestAnimationFrame(tick);
      if (reduced || now - lastDraw < FRAME_MS) return;
      lastDraw = now;
      elapsed = now;
      draw();
    };

    const onMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (reduced || rect.width < TERRAIN_NARROW) return;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      mouseX = (x / rect.width) * 2 - 1;
      // 刚进入时直接落到光标处，只淡入强度，避免线条被从旧位置扯过来
      if (pointerTarget.k === 0) {
        pointer.x = x;
        pointer.y = y;
      }
      pointerTarget.x = x;
      pointerTarget.y = y;
      pointerTarget.k = 1;
    };
    const onLeave = () => {
      mouseX = 0;
      pointerTarget.k = 0;
    };

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(canvas);
    // reduced-motion 没有循环，主题切换要靠它补画一帧。
    const themeObserver = new MutationObserver(draw);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    window.addEventListener("pointermove", onMove);
    document.documentElement.addEventListener("pointerleave", onLeave);
    measure();
    frameId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      themeObserver.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [copyRef, labelsRef]);

  return (
    <div ref={rootRef} className="bg-background text-foreground absolute inset-0">
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-testid="landing-terrain"
        className="absolute inset-0 block size-full"
      />
      <span ref={longRef} hidden className="text-long" />
      <span ref={shortRef} hidden className="text-short" />
    </div>
  );
}
