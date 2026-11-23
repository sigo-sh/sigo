// 三层 ErrorBoundary（SIGLA-713）共用的默认上报口：`__DEV__` 打 console.error，任何构建都经 Sentry 真上报
// （ADR-0317；未配 DSN 时 SDK 未初始化，上报是 no-op）。换上报通道只改这一处，调用点（各层 boundary）不用动。
import { reportMobileBoundaryError } from "../observability/sentry";

export interface BoundaryErrorInfo {
  readonly componentStack: string | null;
}

export type BoundaryOnError = (error: Error, info: BoundaryErrorInfo) => void;

export function reportBoundaryError(scope: string): BoundaryOnError {
  return (error, info) => {
    if (__DEV__) console.error(`[ErrorBoundary:${scope}]`, error, info.componentStack);
    reportMobileBoundaryError(error, scope);
  };
}
