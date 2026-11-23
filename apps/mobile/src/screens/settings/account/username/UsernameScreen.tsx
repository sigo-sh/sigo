// 设名 / 改名屏入口（SIGLA-1632）：身份边界收到组件本身——`identityScope` 一变就重挂表单，
// 旧草稿 / 旧结果 / 旧确认层随 key 一起消失，不依赖调用方记得换 key。
//
// 本阶段不挂路由：真实容器（SIGLA-1631）把 `ports`、`onExit` 与身份状态注入进来。
import type { UsernameFormPorts } from "./username.types";
import { UsernameForm } from "./UsernameForm";

export interface UsernameScreenProps {
  /** `first` = 未设名用户的设名步骤；`rename` = 已设名用户的独立改名。 */
  readonly mode: "first" | "rename";
  /** 当前已设用户名（服务端返回值）；`first` 传 null。 */
  readonly currentUsername: string | null;
  /**
   * 服务端记录的「下次可改名时间」（`UserProfile.usernameChangeAvailableAt`），只用于展示。
   * 资格由服务端在提交时裁决，客户端不按本机时钟推断。
   */
  readonly usernameChangeAvailableAt: string | null;
  /**
   * 身份 / 会话版本 scope（不含 token）：父级切钱包或重登时换 key 重挂本屏，
   * 同时把新 scope 传进来兜住旧请求回包。
   */
  readonly identityScope: string;
  /**
   * 父级身份是否仍有效（默认 true）。切钱包 / 会话失效 / 移除账户时置 false：
   * 旧身份的放弃确认层立即消失，本屏在身份失效已 commit 后的 effect 中调用一次 `onExit`
   * （强制离开，不弹确认）；父级应保证 `onExit` 幂等或随卸载取消。
   */
  readonly identityCurrent?: boolean;
  readonly ports: UsernameFormPorts;
  /** 成功保存后回调（父级刷新本人资料 / 退出设名步骤）。服务端归一的用户名随回调给出。 */
  readonly onDone?: (username: string) => void;
  /** 返回 / 退出：首次设名不删除用户，下次进入继续。 */
  readonly onExit: () => void;
  readonly testID?: string;
}

export function UsernameScreen({
  identityScope,
  identityCurrent = true,
  testID = "username-screen",
  ...formProps
}: UsernameScreenProps) {
  return (
    <UsernameForm
      key={identityScope}
      identityScope={identityScope}
      identityCurrent={identityCurrent}
      testID={testID}
      {...formProps}
    />
  );
}
