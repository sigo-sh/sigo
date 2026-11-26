import type { ReactNode } from "react";

/** 状态列表行的内容：标题行、请求摘要、说明行。行骨架（方块、分隔、淡化）归 ListItem。 */
export interface StatusEntryContentProps {
  /** 标题元素（通常是 UnreadTitle），占满标题行剩余宽度。 */
  title: ReactNode;
  /** 状态点；放标题行还是说明行由平台决定。 */
  status: ReactNode;
  /** 已过时长；空串不显示。 */
  time: string;
  /** 等你处理的请求摘要，最多两行；没有时传 null。 */
  request: string | null;
  /** 说明行前的标签（等你处理 / 出错的种类）。 */
  tag?: ReactNode;
  /** 说明行文字（目录、helper、进度、电脑）。 */
  meta: string;
}
