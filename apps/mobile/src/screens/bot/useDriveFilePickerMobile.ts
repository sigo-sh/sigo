// mobile 的 Google Drive「添加文件」（SIGLA-2401）：连接详情的 Files 组与聊天里的「去选文件」卡共用。Picker 页在系统认证会话里打开
//（同授权交接），选完页面跳本网络 App 的 `<scheme>://connections/done`，会话截住即关、文件清单刷新。
import type { BotOwnerSession } from "@sigla/bot";
import { useDriveFilePicker } from "@sigla/connectors";

import { MOBILE_CONNECT_AUTH_PORT } from "../../platform/bot/connectAuthSession";

export function useDriveFilePickerMobile(session: BotOwnerSession | null | undefined) {
  const flow = useDriveFilePicker(session, MOBILE_CONNECT_AUTH_PORT);
  const busy = flow.phase.kind === "starting" || flow.phase.kind === "picking";
  return { ...flow, busy };
}
