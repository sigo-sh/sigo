/**
 * 顶层错误边界（SIGLA-2320 review B5）：渲染期抛错（坏数据、未覆盖的分支）不再整页白屏，
 * 给一句说明和重新加载；错误照常进 console 方便排查。
 */
import { Component, type ErrorInfo, type ReactNode } from "react";

import { Button } from "@sigla/uikit/ui/button";

import { OpsIcon } from "./OpsIcon";

interface State {
  readonly error: Error | null;
}

export class OpsErrorBoundary extends Component<{ readonly children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[ops] render failed", error, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.error === null) return this.props.children;
    return (
      <main className="bg-background text-foreground flex h-screen items-center justify-center">
        <div className="flex w-[400px] flex-col items-center gap-3 text-center">
          <span
            aria-hidden="true"
            className="bg-fill-2 text-muted-foreground flex size-10 items-center justify-center rounded-full"
          >
            <OpsIcon name="warning" size={20} />
          </span>
          <h1 className="text-title-lg m-0 font-semibold">Something went wrong</h1>
          <p className="text-body-lg text-muted-foreground m-0">
            This page failed to render. Reload to try again.
          </p>
          <Button variant="secondary" onClick={() => window.location.assign("/")}>
            Back to Reports
          </Button>
        </div>
      </main>
    );
  }
}
