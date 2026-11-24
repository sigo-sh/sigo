import { addDeviceWithCode, type AddDevicePort } from "@herdbeat/access/client";
import type { AddDeviceCode } from "@herdbeat/access/contract";
import { sha256 } from "@noble/hashes/sha2.js";

import { readJson } from "../environment/connection.ts";
import { loadOrCreateDevice } from "../environment/device-key.ts";
import { mobileDeviceLabel } from "../environment/device-label.ts";
import { pinnedRelayConnection } from "../environment/relay.ts";
import { accountApi, AccountSessionExpired } from "./account-api.ts";
import { signInWithAddDeviceLogin } from "./account-client.ts";

// 扫「添加手机」二维码：手机这一侧的平台能力接到共用流程（@herdbeat/access/client）上。
// 登录交接经 expoClient 存下会话；环境公钥先与二维码里的指纹核对，一致后才用它建中继连接、兑换 ticket。
// 设备钥与平常打开这台电脑时同一把（作用域 `relay:<服务>|<环境>`），之后直接凭它连接。

/** 按二维码登录并信任本机；成功后这台电脑的连接已换成核对过公钥的那条。被拒时抛 AddDeviceRefused。 */
export async function addThisPhone(code: AddDeviceCode, signal: AbortSignal): Promise<void> {
  const service = new URL(code.service);
  const scope = `relay:${service.origin}|${code.environmentId}`;
  const signer = await loadOrCreateDevice(scope);
  let connection: ReturnType<typeof pinnedRelayConnection> | undefined;
  const port: AddDevicePort = {
    signIn: (login) => signInWithAddDeviceLogin(service, login),
    async environmentKey(keySignal) {
      try {
        const { environments } = await accountApi(service).readEnvironments(keySignal);
        return environments.find(({ id }) => id === code.environmentId)?.publicKey;
      } catch (error) {
        // 刚兑换的会话不在了：按账号里没有这台电脑处理。
        if (error instanceof AccountSessionExpired) return undefined;
        throw error;
      }
    },
    sha256: (bytes) => sha256(bytes),
    async post(pin, path, body, postSignal) {
      connection ??= pinnedRelayConnection(service, code.environmentId, pin);
      const reply = await connection.post(path, body, postSignal);
      return { status: reply.status, body: await readJson(reply) };
    },
    device: { key: signer.key, sign: (message) => signer.sign(message) },
    label: mobileDeviceLabel(),
  };
  await addDeviceWithCode(code, port, signal);
}
