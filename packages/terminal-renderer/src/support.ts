// 环境探测：在挂视图之前判断本环境能不能用新渲染器（画布一旦转给 Worker 就收不回来）。

interface Gpu {
  requestAdapter(): Promise<unknown>;
}

/** `navigator.gpu` 的运行时收窄：DOM lib 不一定带 WebGPU 类型，只认有 requestAdapter 的对象。 */
function isGpu(value: unknown): value is Gpu {
  return (
    typeof value === "object" &&
    value !== null &&
    "requestAdapter" in value &&
    typeof value.requestAdapter === "function"
  );
}

let support: Promise<boolean> | undefined;

async function webgpuAdapter(): Promise<boolean> {
  const gpu = "gpu" in navigator ? navigator.gpu : undefined;
  if (!isGpu(gpu)) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    // 探测失败按没有适配器处理。
    return false;
  }
}

function webgl2Context(): boolean {
  if (typeof OffscreenCanvas === "undefined") return false;
  try {
    return new OffscreenCanvas(1, 1).getContext("webgl2") !== null;
  } catch {
    // 取上下文抛错按不可用处理。
    return false;
  }
}

/**
 * 本环境能不能用新渲染器：有 OffscreenCanvas 转移，且有 WebGPU 适配器或 WebGL2（回退）。在挂视图之前先问，
 * 拿不到时工作台报「终端渲染器不可用」（画布一旦转给 Worker 就收不回来）。结果缓存。
 */
export function terminalRendererSupported(): Promise<boolean> {
  support ??= (async () => {
    if (typeof HTMLCanvasElement === "undefined") return false;
    if (!("transferControlToOffscreen" in HTMLCanvasElement.prototype)) return false;
    return (await webgpuAdapter()) || webgl2Context();
  })();
  return support;
}
