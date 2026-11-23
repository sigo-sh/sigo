// 壳级渲染期 ErrorBoundary 的通用底座（SIGLA-713）——tab 屏层 / sheet 宿主层共用；根层走
// expo-router 自己的 `Try` 机制（真身另见 `RootErrorFallback.tsx`），不经过本类。
//
// 只接渲染期异常：写路径（下单/平仓/提现）的 reject 已有 toast + inline error 通道
// （SIGLA-623/679），不归这里管，也不应该被这层吞掉。
//
// class 组件是刻意的——渲染期异常只有 `getDerivedStateFromError`/`componentDidCatch` 能接住，
// hooks 没有等价物。`retry` 只是把 `error` state 清空重渲：抛出时 React 已经把那棵子树连同
// 全部组件实例一起卸载了，下一帧渲染 `children` 就是全新挂载（不需要额外的 remount key）。
import { Component, type ComponentType, type ReactNode } from "react";

import { reportBoundaryError, type BoundaryOnError } from "./reportBoundaryError";

export interface ErrorFallbackProps {
  readonly error: Error;
  readonly retry: () => void;
}

interface AppErrorBoundaryProps {
  readonly children: ReactNode;
  /** 组件而非渲染函数：回退 UI 常要用 hook（useLingui/useRouter），必须走真实组件实例。 */
  readonly Fallback: ComponentType<ErrorFallbackProps>;
  /** 上报 scope（如 `screen:trade`），未传 onError 时用它拼默认上报的 tag。 */
  readonly scope: string;
  readonly onError?: BoundaryOnError;
}

interface AppErrorBoundaryState {
  readonly error: Error | null;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack: string | null }): void {
    (this.props.onError ?? reportBoundaryError(this.props.scope))(error, info);
  }

  private retry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error !== null) {
      const { Fallback } = this.props;
      return <Fallback error={error} retry={this.retry} />;
    }
    return this.props.children;
  }
}
