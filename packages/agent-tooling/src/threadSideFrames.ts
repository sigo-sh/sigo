// 线程 WS 上的旁路帧（ADR-0327 §2，SIG-234）：能力 context 自己的推送（云电脑实时输出 / 机器状态 / 桌面动作确认 / 连接草稿结论）走同一条线程连接，
// 但不进线程消息。持有它的 context 在自己的门里发布处理器，两壳把它们交给核心的线程同步；核心只按帧的 `type` 路由，不认识具体能力。

export interface ThreadSideFrame {
  /** wire 帧 JSON 的 `type`。 */
  readonly type: string;
  /**
   * 帧解得开就处理（坏形状丢，不抛）。`thread` = 这条线程的会话 store，只当键用：各能力的旁路短期状态按它挂，随会话同生共死（不落副本、断线不回放）。
   */
  handle(frame: unknown, thread: object): void;
}
