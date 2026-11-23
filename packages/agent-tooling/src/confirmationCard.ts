// 出确认卡的写 tool 共用的描述片段（SIG-87 从 bot 的审批线上契约下沉：bot 的写 tool 与 trade-execution 的 HL 写 tool 共用）。

/**
 * 出确认卡的写 tool 描述共用的一句：卡渲染在用户此刻所在的会话（web / 桌面 / 手机都能直接点），真实模型曾在 web 上
 * 说「需在手机卡片上批准」（SIGLA-1832 实测）。
 */
export const CONFIRMATION_CARD_GUIDANCE =
  "The confirmation card appears in the conversation the user is in right now (web, desktop or phone) and they confirm it right there; never tell them they must approve it on their phone.";
