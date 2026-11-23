// 两壳共用的「读偏好 + 投影」薄 hook（SIGLA-501）——平台中立（无 JSX、无 DOM、无 RN），
// web 与 mobile 各自只负责渲染 `{ summary, detail? }`，不再各自持有一份 `useDisplayVerboseErrors() + project`
// 的接线，也就不存在「一壳改了投影调用、另一壳没跟上」的分叉面。
import { useDisplayVerboseErrors } from "../store/tradeSettingsStore";
import { projectPresentationError, type PresentationError } from "./presentationError";

interface UsePresentationErrorInput {
  /** 已本地化、恒非空的稳定摘要，由各壳的业务分类给出。 */
  readonly summary: string;
  /** 原始错误对象；只用于命中 allowlist，永不透传。 */
  readonly cause: unknown;
}

export function usePresentationError({
  summary,
  cause,
}: UsePresentationErrorInput): PresentationError {
  const displayVerboseErrors = useDisplayVerboseErrors();
  return projectPresentationError({ summary, cause, displayVerboseErrors });
}
