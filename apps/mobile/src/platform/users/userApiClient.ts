import { createUserApi } from "@sigla/users/shell";

import { knownApiOrigins } from "../api/siglaOrigins";
import { loginInstallationInfo } from "./loginInstallationInfo";

/**
 * 用户 API 客户端 provider（SIGLA-1631）。按**会话记录自己的 origin** 取客户端：
 * 环境切换后不会把旧 token 发到新环境；按钱包清所有环境时也逐条路由。
 */
export const userApiProvider = createUserApi({
  knownOrigins: knownApiOrigins,
  loginInstallation: loginInstallationInfo,
});
