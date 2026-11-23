import { DEVICE_AGENT_NAME_PATTERN } from "./deviceSession";

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
/** mobile 那把 agent 的名字也符合 `sigla-<6 位 base32>`，电脑绝不能抽到它（同名重批会顶掉手机）。 */
const RESERVED = new Set(["sigla-mobile"]);

/**
 * 每次登录新抽一个设备 agent 名 `sigla-<6 位 base32>`（ADR-0207 §5；HL agent 名 16 字符内）。
 * `randomIndex(32)` 返回 [0, 32) 的整数，生产注入 CSPRNG。
 */
export function randomDeviceAgentName(randomIndex: (bound: number) => number): string {
  for (;;) {
    let suffix = "";
    for (let i = 0; i < 6; i += 1) suffix += BASE32[randomIndex(BASE32.length) % BASE32.length];
    const name = `sigla-${suffix}`;
    if (!RESERVED.has(name) && DEVICE_AGENT_NAME_PATTERN.test(name)) return name;
  }
}
