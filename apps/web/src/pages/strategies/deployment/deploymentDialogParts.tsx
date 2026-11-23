// 部署页弹窗共用的两小件（SIGLA-1882）：键值行（版本 / 仓位 / 下一根收盘…）与写失败的一句。
import type { ReactNode } from "react";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";

/** 弹窗里的键值行（版本 / 仓位 / 下一根收盘…）。 */
export function DialogRows({
  rows,
}: {
  readonly rows: readonly { readonly label: string; readonly value: ReactNode }[];
}) {
  return (
    <div className="bg-fill-3 rounded-container text-label flex flex-col px-3 py-1">
      {rows.map((row) => (
        <div
          key={row.label}
          className="border-hair flex justify-between gap-3 border-t py-1.5 first:border-t-0"
        >
          <span className="text-muted-foreground">{row.label}</span>
          <span className="text-right">{row.value}</span>
        </div>
      ))}
    </div>
  );
}

export function FailureAlert({ failure }: { readonly failure: string | null }) {
  if (failure === null) return null;
  return (
    <Alert variant="destructive" data-testid="deployment-dialog-failure">
      <AlertDescription>{failure}</AlertDescription>
    </Alert>
  );
}
