// 渲染模块的帧节拍：交互图层先攒在窗格里，屏幕 SAB 的新帧只记一个脏标记，都在下一个绘制批次里读进来并绘制；
// 同一批次里有新内容的窗格一起画、一起提交，等 GPU 做完后逐个报耗时。
import type { WebDevice, WebRenderer, WebSurface } from "#wasm";

import type { RendererOverlay } from "./contract.ts";
import { resolvedSharedDevice, sharedDevice } from "./worker-device.ts";
import { fail, messageOf, panes, post, surfaces } from "./worker-panes.ts";
import type { Pane, Surface } from "./worker-panes.ts";
import { pullScreen, screenChanged } from "./worker-screen.ts";

/**
 * 距上次绘制超过这么久（120Hz 的一帧）时，新内容到达就立刻画（下一个宏任务，先收齐同一批消息），不等动画帧：
 * 内容在帧中间到达时要多等将近一整帧（P0 基线里 paint 一跳的「多等一帧」）。连续输出时两次绘制间隔不足这个数，退回动画帧合并，一帧最多画一次。
 */
const IMMEDIATE_AFTER_MS = 1000 / 120;

const NONE = new Uint32Array(0);
const NONE_F32 = new Float32Array(0);

let scheduled = false;
let lastDraw = Number.NEGATIVE_INFINITY;
/** 无 report 帧的异步 GPU 错误监视是否已在途（去重，避免每帧堆叠 onSubmittedWorkDone）。 */
let errorWatchInFlight = false;
/** 监视在途期间又提交了无 report 帧：前一次 gpuIdle() 完成后补查一轮，防止漏检尾帧异步错误。 */
let errorWatchPending = false;

export function nextFrame(callback: () => void): void {
  requestAnimationFrame(callback);
}

function applyOverlay(target: WebRenderer, overlay: RendererOverlay) {
  const { history, selection, link, scrollbar, preedit } = overlay;
  target.setOverlay(
    history?.rows ?? 0,
    history?.cells ?? NONE,
    history?.text ?? "",
    selection
      ? Uint32Array.of(
          selection.startRow,
          selection.startCol,
          selection.endRow,
          selection.endCol,
          selection.rectangle ? 1 : 0,
        )
      : NONE,
    link ? Uint32Array.of(link.row, link.startCol, link.endCol) : NONE,
    scrollbar
      ? Float32Array.of(
          scrollbar.left,
          scrollbar.trackTop,
          scrollbar.trackHeight,
          scrollbar.thumbTop,
          scrollbar.thumbHeight,
          scrollbar.opacity,
          scrollbar.scrolled ? 1 : 0,
        )
      : NONE_F32,
    preedit?.cells ?? NONE,
    preedit?.text ?? "",
  );
  // 亚行滚动与搜索匹配（SIGO-192）：各一个入口，没有时清零 / 清空。
  target.setScroll(overlay.scroll ?? 0);
  target.setMatches(overlay.matches?.spans ?? NONE, overlay.matches?.active ?? -1);
  // 预测回显（SIGO-191）：单独一个入口，没有时清空。
  const prediction = overlay.prediction;
  target.setPrediction(
    prediction?.cells ?? NONE,
    prediction?.text ?? "",
    prediction?.cursor ? Uint32Array.of(prediction.cursor.col, prediction.cursor.row) : NONE,
  );
}

interface Drawn {
  readonly pane: Pane;
  readonly seq: number;
  readonly screen: number;
  readonly frames: number;
  readonly applyMs: number;
  readonly renderMs: number;
}

/** 读屏幕 SAB 里变了的行，再按收到的顺序应用攒下的图层（图层要配合同一时刻的网格尺寸）。 */
function pullContent(pane: Pane, target: WebRenderer) {
  const screen = pane.screen;
  if (screen) {
    if (screenChanged(screen)) {
      const begin = performance.now();
      if (pullScreen(screen, target)) {
        pane.applied += 1;
        pane.applyMs += performance.now() - begin;
        screen.resume?.();
      } else {
        // 写者正写到一半：这一帧先画旧内容，下一帧重读。
        nextFrame(() => {
          if (panes.get(pane.id) === pane) markDirty(pane);
        });
      }
    } else {
      screen.resume?.();
    }
  }
  for (let item = pane.pending.shift(); item; item = pane.pending.shift())
    applyOverlay(target, item);
}

/** 这一帧画完了：记下回执要的数，清零累计。 */
function drawnItem(pane: Pane, renderMs: number): Drawn {
  const drawn = {
    pane,
    seq: pane.received,
    screen: pane.screen?.applied ?? -1,
    frames: pane.applied,
    applyMs: pane.applyMs,
    renderMs,
  };
  pane.applied = 0;
  pane.applyMs = 0;
  return drawn;
}

/** 回读文字请求：网格就是刚画上的那份（有待画内容时 drawAll 画完再回）。 */
export function answerReads(pane: Pane): void {
  for (const id of pane.reads.splice(0))
    post({ kind: "text", pane: pane.id, id, text: pane.renderer?.text() ?? "" });
}

function paneNeedsPrepare(pane: Pane, renderer: WebRenderer, isDirty: boolean): boolean {
  return (
    !pane.prepared ||
    isDirty ||
    pane.pending.length > 0 ||
    (pane.screen !== undefined && screenChanged(pane.screen)) ||
    renderer.glyphsStale()
  );
}

/** 仅对本帧有内容变化、未初始化或图集失效的窗格拉屏并 prepare；未脏的在屏窗格完全跳过。 */
function prepareSurfacePanes(
  surface: Surface,
  placedIds: ReadonlySet<number>,
  dirtySet: ReadonlySet<Pane>,
) {
  const prepared: Pane[] = [];
  let atlasReset = false;
  let placedPrepared = false;
  for (const pane of panes.values()) {
    const renderer = pane.renderer;
    if (pane.surface !== surface.id || !renderer || pane.failed) continue;
    const inLayout = placedIds.has(pane.id);
    const isDirty = dirtySet.has(pane);
    if (!inLayout && !isDirty) continue;
    if (!paneNeedsPrepare(pane, renderer, isDirty)) continue;
    try {
      pullContent(pane, renderer);
      if (renderer.prepare()) atlasReset = true;
      pane.prepared = true;
      prepared.push(pane);
      if (inLayout) placedPrepared = true;
    } catch (error) {
      fail(pane, error);
    }
  }
  if (!atlasReset) return { prepared, placedPrepared };
  // 共用图集在本帧装满并清空过：同一画布上所有受影响窗格须补一次 prepare。
  const preparedSet = new Set(prepared);
  for (const pane of panes.values()) {
    const renderer = pane.renderer;
    if (pane.surface !== surface.id || !renderer || pane.failed) continue;
    const inLayout = placedIds.has(pane.id);
    if (!inLayout && !preparedSet.has(pane)) continue;
    try {
      if (!renderer.glyphsStale()) continue;
      renderer.prepare();
      pane.prepared = true;
      if (!preparedSet.has(pane)) {
        preparedSet.add(pane);
        prepared.push(pane);
      }
      if (inLayout) placedPrepared = true;
    } catch (error) {
      fail(pane, error);
    }
  }
  return { prepared, placedPrepared };
}

/** 录制并提交一块单画布的当前布局；WebGL2 过期返回 false（已排下一帧），异常时标记画布与受影响窗格失败。 */
function presentSurface(
  surface: Surface,
  target: WebSurface,
  placedIds: ReadonlySet<number>,
  dirtySet: ReadonlySet<Pane>,
): boolean {
  try {
    if (!target.begin()) {
      // WebGL2 画布过期：下一帧再画。
      nextFrame(() => markSurfaceDirty(surface));
      return false;
    }
    for (const placement of surface.placements) {
      const pane = panes.get(placement.pane);
      const renderer = pane?.renderer;
      if (!pane || !renderer || pane.failed || pane.surface !== surface.id) continue;
      const { x, y, width, height, originX, originY } = placement;
      target.drawPane(renderer, x, y, width, height, originX, originY);
    }
    target.finish();
    surface.presentedSeq = surface.seq;
    return true;
  } catch (error) {
    surface.failed = true;
    for (const pane of panes.values()) {
      if (pane.surface !== surface.id || pane.failed) continue;
      if (placedIds.has(pane.id) || dirtySet.has(pane)) fail(pane, error);
    }
    console.error(`单画布绘制失败：${messageOf(error)}`);
    return false;
  }
}

/**
 * 画一块单画布（SIGO-286 / SIGO-296 / SIGO-324）：只对本帧脏或图集失效的窗格建场景，跳过未脏在屏窗格的 prepare；
 * 仅后台隐藏窗格脏时照常 prepare 供读屏，跳过前台画布 GPU 提交。
 */
function drawSurface(
  surface: Surface,
  dirtyPanes: readonly Pane[],
  surfaceDirty: boolean,
  drawn: Drawn[],
) {
  const target = surface.target;
  if (!target || surface.failed) return;
  const begin = performance.now();
  const placedIds = new Set(surface.placements.map((placement) => placement.pane));
  const dirtySet = new Set(dirtyPanes);
  const { prepared, placedPrepared } = prepareSurfacePanes(surface, placedIds, dirtySet);
  const needPresent = surfaceDirty || surface.presentedSeq < surface.seq || placedPrepared;
  if (needPresent && !presentSurface(surface, target, placedIds, dirtySet)) return;

  const renderMs = performance.now() - begin;
  const settled = new Set<Pane>(prepared);
  if (surfaceDirty) {
    for (const placement of surface.placements) {
      const pane = panes.get(placement.pane);
      if (pane?.report && pane.renderer && !pane.failed && pane.surface === surface.id)
        settled.add(pane);
    }
  }
  for (const pane of settled)
    if (pane.renderer && !pane.failed) drawn.push(drawnItem(pane, renderMs));
  if (needPresent)
    post({ kind: "presented", surface: surface.id, seq: surface.seq, drawMs: renderMs });
}

/** 一个绘制批次：画全部有新内容的单画布（共用 WebGPU 设备合并单次 submit），再结算错误与耗时。 */
function drawAll() {
  scheduled = false;
  const begin = performance.now();
  lastDraw = begin;
  const drawn: Drawn[] = [];
  const onSurfaces = new Map<number, Pane[]>();
  const answered: Pane[] = [];
  for (const pane of panes.values()) {
    if (!pane.dirty) continue;
    pane.dirty = false;
    const list = onSurfaces.get(pane.surface) ?? [];
    list.push(pane);
    onSurfaces.set(pane.surface, list);
    answered.push(pane);
  }
  const device = resolvedSharedDevice();
  device?.beginBatch();
  try {
    for (const surface of surfaces.values()) {
      const dirtyPanes = onSurfaces.get(surface.id) ?? [];
      if (!surface.dirty && !dirtyPanes.length && surface.presentedSeq >= surface.seq) continue;
      const surfaceDirty = surface.dirty;
      surface.dirty = false;
      drawSurface(surface, dirtyPanes, surfaceDirty, drawn);
    }
  } finally {
    device?.endBatch();
  }
  for (const pane of answered) answerReads(pane);
  if (!drawn.length) return;
  if (drawn.some((item) => item.pane.report)) void settleBatch(drawn, begin);
  else checkNoReportErrors(drawn);
}

function isWebgl2Pane(pane: Pane): boolean {
  return surfaces.get(pane.surface)?.backend === "webgl2";
}

function paneSyncError(pane: Pane, deviceError: string | undefined): string | undefined {
  if (isWebgl2Pane(pane)) return pane.renderer?.takeError();
  return deviceError ?? pane.renderer?.takeError();
}

function watchSharedDeviceError(shared: WebDevice) {
  errorWatchInFlight = true;
  void shared
    .gpuIdle()
    .then(
      () => shared.takeError(),
      (error: unknown) => messageOf(error),
    )
    .then((error) => {
      errorWatchInFlight = false;
      if (error) {
        errorWatchPending = false;
        for (const pane of panes.values())
          if (!pane.failed && !isWebgl2Pane(pane)) fail(pane, new Error(`GPU 报错：${error}`));
        return;
      }
      if (!errorWatchPending) return;
      errorWatchPending = false;
      for (const pane of panes.values()) {
        if (!pane.failed && !isWebgl2Pane(pane)) return watchSharedDeviceError(shared);
      }
    });
}

/** 无 report 窗格时的轻量错误检查：同步检查全部窗格，WebGPU 保持单条去重异步监视并在尾帧补查。 */
function checkNoReportErrors(drawn: readonly Drawn[]) {
  const shared = resolvedSharedDevice();
  const deviceError = shared?.takeError();
  let hasWebgpuPane = false;
  for (const { pane } of drawn) {
    if (!panes.has(pane.id)) continue;
    if (!isWebgl2Pane(pane)) hasWebgpuPane = true;
    const error = paneSyncError(pane, deviceError);
    if (error) fail(pane, new Error(`GPU 报错：${error}`));
  }
  if (!shared || !hasWebgpuPane) return;
  if (errorWatchInFlight) {
    errorWatchPending = true;
    return;
  }
  watchSharedDeviceError(shared);
}

/** 单画布布局变了：整块重画。 */
export function markSurfaceDirty(surface: Surface): void {
  surface.dirty = true;
  schedule();
}

/** 立刻画一个批次（单画布收到新布局：与 DOM 同帧重排，不等动画帧）。 */
export function drawNow(): void {
  drawAll();
}

async function settleBatch(drawn: readonly Drawn[], begin: number) {
  const shared = await sharedDevice()?.catch(() => undefined);
  // WebGPU 窗格共用一个设备，等一次就够；WebGL2 窗格按所在单画布的 GL 设备等（提交即同步，等待立即兑现）。
  // 设备中途丢失时等待会拒绝：这批窗格按 GPU 报错失败，不留一个永远等不到的回执。
  let lost: string | undefined;
  try {
    const waits: Promise<unknown>[] = [];
    if (shared && drawn.some(({ pane }) => !isWebgl2Pane(pane))) waits.push(shared.gpuIdle());
    for (const { pane } of drawn)
      if (!shared || isWebgl2Pane(pane)) waits.push(pane.renderer?.gpuIdle() ?? Promise.resolve());
    await Promise.all(waits);
  } catch (error) {
    lost = messageOf(error);
  }
  const gpuMs = performance.now() - begin;
  const deviceError = lost ?? shared?.takeError();
  for (const item of drawn) {
    const { pane } = item;
    if (!panes.has(pane.id)) continue;
    const error = paneSyncError(pane, deviceError);
    if (error) {
      fail(pane, new Error(`GPU 报错：${error}`));
      continue;
    }
    if (!pane.report) continue;
    post({
      kind: "rendered",
      pane: pane.id,
      seq: item.seq,
      screen: item.screen,
      frames: item.frames,
      applyMs: item.applyMs,
      renderMs: item.renderMs,
      gpuMs,
    });
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  if (performance.now() - lastDraw >= IMMEDIATE_AFTER_MS) setTimeout(drawAll, 0);
  else nextFrame(drawAll);
}

/** 窗格有新内容：排进下一个绘制批次。 */
export function markDirty(pane: Pane): void {
  pane.dirty = true;
  schedule();
}
