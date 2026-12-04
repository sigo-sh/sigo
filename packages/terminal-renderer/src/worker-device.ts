// 渲染模块的后端选择：页面里一个 WebGPU 设备（全部单画布共用）；拿不到适配器（或宿主强制）时回退 WebGL2。
// GL 上下文跟画布绑定：单画布（SIGO-286/292）一块画布一个 GL 上下文，主区全部窗格与共用图集都在上面。
// 渲染模块是页面里的单例（主线程提交，ADR-0028），各渲染宿主共用：后端按宿主选（init 带宿主号），画面按建它的
// 宿主选定的后端建。
import init, { WebDevice, WebSurface } from "#wasm";

import type { RendererBackend, RendererBackendPreference } from "./contract.ts";
import { messageOf } from "./worker-panes.ts";

let loaded: Promise<unknown> | undefined;
/** 共用的 WebGPU 设备：第一个不强制 WebGL2 的宿主来选后端时建；拿不到适配器时拒绝（之后的宿主直接回退）。 */
let webgpu: Promise<WebDevice> | undefined;
/** 已就绪的共用 WebGPU 设备同步引用（帧批次合并提交与同步错误检查用）。 */
let resolvedWebgpu: WebDevice | undefined;

function webgpuDevice(): Promise<WebDevice> {
  webgpu ??= (async () => {
    loaded ??= init();
    await loaded;
    const device = await WebDevice.create();
    await probePresent(device);
    resolvedWebgpu = device;
    return device;
  })();
  return webgpu;
}

/**
 * 拿到设备不等于画得上画布：Linux 无 GPU 时 Chromium 给的 SwiftShader 回退适配器一往画布上提交，设备就丢失
 * （onSubmittedWorkDone 拒绝「A valid external Instance reference no longer exists」），之后每帧都等不到 GPU
 * 做完。选后端时先在一块 1×1 的探测画布上画一帧并等它做完，画不上就当没有 WebGPU（调用方回退 WebGL2）。
 */
async function probePresent(device: WebDevice) {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const surface = device.surface(canvas);
  try {
    if (surface.begin()) surface.finish();
    await device.gpuIdle();
  } catch (error) {
    throw new Error(`WebGPU 画不上画布：${messageOf(error)}`, { cause: error });
  } finally {
    surface.free();
  }
  const error = device.takeError();
  if (error) throw new Error(`WebGPU 画不上画布：${error}`);
}

/**
 * 有没有 WebGL2：只看接口在不在，不取上下文（SIGO-292）。取一个 1×1 的探测上下文会让单画布之外多一个 GL 上下文；
 * 接口在但取不到上下文（GPU 被拉黑等）时，建画面那一步失败，窗格照样按渲染器不可用处理。
 */
function webgl2Available() {
  return typeof WebGL2RenderingContext !== "undefined";
}

/** 按宿主的偏好选后端（init 消息）：先试 WebGPU（除非强制 WebGL2），拿不到适配器回退 WebGL2；都不行时拒绝。 */
export async function chooseBackend(
  preference: RendererBackendPreference,
): Promise<RendererBackend> {
  loaded ??= init();
  await loaded;
  if (preference === "auto") {
    try {
      await webgpuDevice();
      return "webgpu";
    } catch (error) {
      console.warn(`渲染器拿不到 WebGPU，回退 WebGL2：${messageOf(error)}`);
    }
  }
  if (!webgl2Available()) throw new Error("没有 WebGPU，也没有 WebGL2");
  return "webgl2";
}

/** 已经建好（或正在建）的共用 WebGPU 设备；没有时为 undefined。 */
export function sharedDevice(): Promise<WebDevice> | undefined {
  return webgpu;
}

/** 已经兑现的共用 WebGPU 设备同步引用；未就绪或走 WebGL2 时为 undefined。 */
export function resolvedSharedDevice(): WebDevice | undefined {
  return resolvedWebgpu;
}

/** 单画布（SIGO-286）：WebGPU 时开在共用设备上；WebGL2 时这块画布自建一个 GL 设备，全部窗格共用这一个上下文。 */
export async function createSurface(
  canvas: HTMLCanvasElement,
  backend: RendererBackend,
): Promise<WebSurface> {
  if (backend === "webgpu") return (await webgpuDevice()).surface(canvas);
  loaded ??= init();
  await loaded;
  return WebSurface.createWebgl2(canvas);
}
