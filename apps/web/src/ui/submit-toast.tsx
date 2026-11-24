import { toast } from "sonner";

/**
 * 写操作的「loading → 落地」反馈生命周期原语。
 *
 * 提交瞬间起 `toast.loading`，请求返回时原地（同 toast id）落地成 success / error / warning。
 * 用手动 id 替换而非 `toast.promise`：`run()` resolve 出的“逻辑失败结果”是
 * “promise 成功但业务失败”，`toast.promise` 会误判成功；手动 id 让调用方按结果分支 tone。
 *
 * 文案与 i18n 无关：loading 与 resolve().message 由调用方传入已本地化串。
 */
export type SubmitToastTone = "success" | "error" | "warning";

export interface SubmitToastResolution {
  readonly tone: SubmitToastTone;
  readonly message: string;
}

export interface SubmitToastOptions<T> {
  /** loading 态文案（已本地化）。 */
  readonly loading: string;
  /** 实际写操作（通常 `mutation.mutateAsync(...)`）。 */
  readonly run: () => Promise<T>;
  /** 把成功 resolve 的结果分类成落地 tone + 文案。 */
  readonly resolve: (result: T) => SubmitToastResolution;
  /**
   * 把抛出的异常映射成错误文案（网络 / 认证等）。缺省取 `err.message`。
   * 返回 `null` = 该异常不展示错误 toast（静默清掉 loading toast）。
   */
  readonly resolveError?: (err: unknown) => string | null;
}

/**
 * 跑一次「loading → 落地」反馈。返回 `run()` 的结果（成功）或 `undefined`（抛异常）。
 * `resolve` 判为 error tone 的结果仍会原样返回：逻辑失败不等于抛异常。
 */
export async function submitToast<T>(options: SubmitToastOptions<T>): Promise<T | undefined> {
  const id = toast.loading(options.loading);
  try {
    const result = await options.run();
    const { tone, message } = options.resolve(result);
    if (tone === "error") {
      toast.error(message, { id });
    } else if (tone === "warning") {
      toast.warning(message, { id });
    } else {
      toast.success(message, { id });
    }
    return result;
  } catch (err) {
    const message = options.resolveError
      ? options.resolveError(err)
      : err instanceof Error
        ? err.message
        : String(err);
    if (message === null) {
      toast.dismiss(id);
    } else {
      toast.error(message, { id });
    }
    return undefined;
  }
}
