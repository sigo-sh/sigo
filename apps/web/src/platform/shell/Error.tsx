import { Trans } from "@lingui/react/macro";
import { twMerge } from "tailwind-merge";

import { Button } from "@sigla/uikit/ui/button";

import { getErrorMessage } from "./errorMessage";

// TanStack route errorComponent 签名：{ error }（替代 react-router useRouteError）
function RouteError({ error }: { error?: unknown }) {
  return (
    <div
      className={twMerge(
        "flex h-full min-h-[50vh] w-full flex-1 flex-col items-center justify-center gap-6",
      )}
    >
      <h1 className="text-display-sm">
        <Trans>Something went wrong</Trans>
      </h1>
      <div className="mx-6">
        <code className="break-all">{getErrorMessage(error, String(error))}</code>
      </div>
      <div className="flex gap-4">
        <Button className="min-w-[160px]" variant="secondary" onClick={() => (location.href = "/")}>
          <Trans>Return to Home</Trans>
        </Button>
        <Button
          className="min-w-[160px]"
          onClick={() => {
            location.reload();
          }}
        >
          <Trans>Reload Page</Trans>
        </Button>
      </div>
    </div>
  );
}

function CommonError(props: { error?: unknown }) {
  const err = props?.error;
  // fallback 仅用于非 object 的原始值错误（getErrorMessage 已处理 Error/object），收窄为原始值后再字符串化
  const propError = getErrorMessage(
    err,
    typeof err === "string" ||
      typeof err === "number" ||
      typeof err === "boolean" ||
      typeof err === "bigint"
      ? String(err || "")
      : "",
  );
  return (
    <div
      // 稳定判据：已部署冒烟（e2e/deployed-smoke）靠它断言「页面没有掉进 AppRoot 的错误边界」
      data-testid="error-boundary"
      className={twMerge(
        "flex h-full min-h-[50vh] w-full flex-1 flex-col items-center justify-center gap-6",
      )}
    >
      <h1 className="text-display-sm">
        <Trans>Something went wrong</Trans>
      </h1>
      <div className="mx-6">
        <code className="break-all">{propError}</code>
      </div>
      <div className="flex gap-4">
        <Button className="min-w-[160px]" variant="secondary" onClick={() => (location.href = "/")}>
          <Trans>Return to Home</Trans>
        </Button>
        <Button
          className="min-w-[160px]"
          onClick={() => {
            location.reload();
          }}
        >
          <Trans>Reload Page</Trans>
        </Button>
      </div>
    </div>
  );
}

export { CommonError, RouteError };
