import { readAccountEnvironments, readAccountToken } from "./features/account/account-api.ts";

// 远程环境的连接材料，都来自账号服务：环境公钥（核对端到端握手里的环境签名）和账号 JWT（中继放行隧道）。
// 默认模式下浏览器信任所链接服务给出的环境公钥（ADR-0002「后果」）。

/** 经中继打开的电脑：所选服务（账号 + 中继同一个 Worker）上的环境 id。 */
export interface RemoteEnvironment {
  readonly service: URL;
  readonly environmentId: string;
}

/** 账号 JWT 15 分钟过期；提前换新，避免隧道握手时恰好过期。 */
const TOKEN_REFRESH_MS = 10 * 60 * 1000;

/** 账号里没有这台电脑（已解除或属于别的账号）。 */
export class EnvironmentNotInAccountError extends Error {
  override name = "EnvironmentNotInAccountError";
}

export interface RemoteConnection {
  /** 账号里登记的这台电脑：名称与环境公钥。 */
  environment(): Promise<{ name: string; publicKey: string }>;
  pin(): Promise<string>;
  credential(): Promise<string>;
}

export function remoteConnection({ service, environmentId }: RemoteEnvironment): RemoteConnection {
  let environment: Promise<{ name: string; publicKey: string }> | undefined;
  let token: { value: Promise<string>; issuedAt: number } | undefined;
  function readEnvironment() {
    environment ??= readAccountEnvironments(service).then(({ environments }) => {
      const found = environments.find(({ id }) => id === environmentId);
      if (!found) throw new EnvironmentNotInAccountError("Environment is not in this account.");
      return { name: found.name, publicKey: found.publicKey };
    });
    // 失败时不缓存，下次重试重新读取。
    environment.catch(() => {
      environment = undefined;
    });
    return environment;
  }
  return {
    environment: readEnvironment,
    async pin() {
      return (await readEnvironment()).publicKey;
    },
    credential() {
      if (!token || Date.now() - token.issuedAt > TOKEN_REFRESH_MS) {
        const value = readAccountToken(service);
        token = { value, issuedAt: Date.now() };
        value.catch(() => {
          if (token?.value === value) token = undefined;
        });
      }
      return token.value;
    },
  };
}
