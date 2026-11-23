import { useState } from "react";

import { SheetSession, type SheetController, type SheetOutcome } from "./sheetSession";

/** 创建功能持有的 sheet 控制器（交给同组件里的 `<Sheet controller>`）；生命周期跟随调用组件。 */
export function useSheet<T = void>(): SheetController<T> {
  const [session] = useState(() => new SheetSession<T>());
  return session.controller;
}

/** 带主体的 sheet：body 渲染 `subject`（如某条待签请求），`present(subject)` 呈现它。 */
export interface SubjectSheet<S, T> {
  readonly controller: SheetController<T>;
  /** 当前 / 最近一次呈现的主体；从未呈现为 `null`。 */
  readonly subject: S | null;
  /**
   * 呈现 `subject`。主体只在本请求被接纳、轮到它呈现时才提交（早于 body 挂载）：sheet 在场时的新请求
   * 被 `declined`，正在看的内容不会被换掉（所见即所签）；关闭中的请求排队，接续呈现时才换主体。
   */
  readonly present: (subject: S) => Promise<SheetOutcome<T>>;
}

export function useSheetWith<S, T = void>(): SubjectSheet<S, T> {
  const [session] = useState(() => new SheetSession<T>());
  const [subject, setSubject] = useState<S | null>(null);
  // 引用稳定：调用方可把 `present` 放进 effect 依赖（自动弹出类）。这不是手写 memo——它是建一次就永不变的
  // 命令句柄（同 `useSheet` 的 session），不依赖任何渲染值，React Compiler 不保证跨重挂 / 跨模块调用点也稳定。
  const [present] = useState(() => (next: S) => session.request(() => setSubject(() => next)));
  return { controller: session.controller, subject, present };
}
