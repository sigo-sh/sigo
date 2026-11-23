import type { JSX, ReactNode } from "react";

import { AccountActivityInset } from "./AccountActivityInset";

export function AccountActivityEmptyRows({
  children,
  testId,
}: {
  readonly children: ReactNode;
  readonly testId: string;
}): JSX.Element {
  return (
    <AccountActivityInset
      className="text-muted-foreground text-label py-6 text-center"
      data-testid={testId}
    >
      {children}
    </AccountActivityInset>
  );
}
