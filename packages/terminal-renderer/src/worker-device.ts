// 渲染 Worker 的后端选择：一个 Worker 一个 WebGPU 设备（全部窗格共用）；拿不到适配器时回退 WebGL2，
// GL 上下文跟画布绑定，每个窗格自己一个设备。
import init, { WebDevice, WebRenderer, WebSurface } from "#wasm";

import type { RendererBackendPreference } from "./contract.ts";
import { messageOf, post } from "./worker-panes.ts";

let preference: RendererBackendPreference = "auto";
/** Worker 的后端：WebGPU 时兑现共用设备；WebGL2 时兑现 undefined（窗格各建各的）；都不行时拒绝。 */
let device: Promise<WebDevice | undefined> | undefined;

/** 第一次开窗格时选后端：先试 WebGPU（除非强制 WebGL2），拿不到适配器回退 WebGL2。 */
function ensureDevice(): Promise<WebDevice | undefined> {
  device ??= (async () => {
    await init();
    if (preference === "auto") {
      try {
        const created = await WebDevice.create();
        post({ kind: "backend", backend: "webgpu" });
        return created;
      } catch (error) {
        console.warn(`渲染器拿不到 WebGPU，回退 WebGL2：${messageOf(error)}`);
      }
    }
    if (!webgl2Available()) throw new Error("没有 WebGPU，也没有 WebGL2");
    post({ kind: "backend", backend: "webgl2" });
    return undefined;
  })();
  return device;
}

function webgl2Available() {
  try {
    return new OffscreenCanvas(1, 1).getContext("webgl2") !== null;
  } catch {
    // 取上下文抛错按不可用处理。
    return false;
  }
}

/** 按主线程的偏好建设备、选后端（init 消息）：主线程等后端定了才建画布（WebGPU 换画布、WebGL2 改尺寸）。 */
export function startDevice(chosen: RendererBackendPreference): Promise<WebDevice | undefined> {
  // 主线程提交时渲染模块是页面里的单例（SIGO-286）：换了偏好的宿主重新选后端；已选定的再报一次给新宿主。
  if (device && chosen !== preference) device = undefined;
  preference = chosen;
  const existing = device;
  const chosenDevice = ensureDevice();
  if (existing)
    void existing.then(
      (shared) => post({ kind: "backend", backend: shared ? "webgpu" : "webgl2" }),
      () => undefined,
    );
  return chosenDevice;
}

/** 已经在选（或选定）的共用设备；还没开始选时为 undefined。 */
export function sharedDevice(): Promise<WebDevice | undefined> | undefined {
  return device;
}

/** 给一块画布建窗格渲染器：WebGPU 时开在共用设备上，WebGL2 时自建 GL 设备。 */
export async function createPaneRenderer(canvas: OffscreenCanvas): Promise<WebRenderer> {
  const shared = await ensureDevice();
  return shared ? shared.pane(canvas) : WebRenderer.createWebgl2(canvas);
}

/** 单画布（SIGO-286）：WebGPU 时开在共用设备上；WebGL2 时这块画布自建一个 GL 设备，全部窗格共用这一个上下文。 */
export async function createSurface(
  canvas: OffscreenCanvas | HTMLCanvasElement,
): Promise<WebSurface> {
  const shared = await ensureDevice();
  return shared ? shared.surface(canvas) : WebSurface.createWebgl2(canvas);
}
