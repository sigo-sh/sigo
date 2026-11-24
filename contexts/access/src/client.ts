import {
  challengeResponseSchema,
  environmentKeyFingerprint,
  formatVerificationCode,
  grantCommitmentMessage,
  proofMessage,
  verificationCodeMessage,
  type AddDeviceCode,
  type DeviceLabel,
  type DeviceProof,
} from "./contract.ts";

// 扫码设备一侧的「添加设备」流程（React-free，手机与 Seam 2 测试共用）：
// 一次性登录交接换账号会话 → 读账号服务给的环境公钥并与二维码里的指纹核对 → 只有一致才用这把公钥
// 开端到端加密隧道，出示 AddDeviceTicket 与持钥证明。二维码是在电脑前直接拿到的，服务换掉公钥做中间人时这里拒绝。

export type AddDeviceRefusal =
  /** 一次性登录交接凭据无效、已用过或已过期。 */
  | "login_rejected"
  /** 登录后的账号里没有二维码上的这台电脑。 */
  | "not_in_account"
  /** 账号服务给的环境公钥与二维码里的指纹不一致：不连接。 */
  | "key_mismatch"
  /** 环境拒绝了 ticket（已用过、已过期或被作废）。 */
  | "invalid_ticket"
  /** 这台设备在电脑上被撤销过。 */
  | "device_revoked";

export class AddDeviceRefused extends Error {
  override name = "AddDeviceRefused";
  readonly reason: AddDeviceRefusal;
  constructor(reason: AddDeviceRefusal) {
    super(`Adding this device was refused: ${reason}.`);
    this.reason = reason;
  }
}

export interface AddDeviceReply {
  status: number;
  body: unknown;
}

/** 平台相关的能力：账号服务、哈希、经中继的环境请求和本设备的签名钥。 */
export interface AddDevicePort {
  /** 用一次性登录交接凭据登录账号；凭据被拒时返回 false。 */
  signIn(login: string, signal: AbortSignal): Promise<boolean>;
  /** 账号服务列出的这台电脑的环境公钥（pin）；账号里没有它时返回 undefined。 */
  environmentKey(signal: AbortSignal): Promise<string | undefined>;
  sha256(bytes: Uint8Array): Uint8Array | Promise<Uint8Array>;
  /** 用（已核对的）pin 经中继发一个环境 `/api/*` 请求，读完 JSON 响应。 */
  post(pin: string, path: string, body: object, signal: AbortSignal): Promise<AddDeviceReply>;
  device: { key: DeviceProof["key"]; sign(message: Uint8Array): Promise<Uint8Array> };
  /** 兑换时自报的名称与类型，电脑上的设备列表和「已连接」据此显示。 */
  label?: DeviceLabel;
}

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** 平台的 SHA-256：Web 用 `crypto.subtle`，手机用 noble。 */
export type Sha256 = (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>;

/** 设备一侧的 grant 握手：随机数在兑换时揭示，承诺随 `grant` 挑战请求交给环境。 */
export interface GrantHandshake {
  nonce: string;
  commitment: string;
}

/**
 * 设备锁定环境公钥（pin）之后、取 grant 挑战之前调用：生成 32 字节随机数并算出承诺。
 * 每次 grant 都要新生成，不要复用。
 */
export async function commitGrant(
  key: DeviceProof["key"],
  sha256: Sha256,
): Promise<GrantHandshake> {
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await sha256(new TextEncoder().encode(grantCommitmentMessage(key, nonce)));
  return { nonce, commitment: base64url(digest) };
}

/**
 * 设备一侧的核对码：账号给出的环境公钥（隧道 pin）、本设备公钥、它签过的 grant 挑战和自己揭示的随机数。
 * 绝不采用环境回的码：中间人换了 pin，两侧的码就对不上。
 */
export async function deviceVerificationCode(
  pin: string,
  proof: Pick<DeviceProof, "key" | "challenge">,
  nonce: string,
  sha256: Sha256,
): Promise<string> {
  const message = verificationCodeMessage(pin, proof.key, proof.challenge, nonce);
  return formatVerificationCode(await sha256(new TextEncoder().encode(message)));
}

function errorCode(body: unknown) {
  return typeof body === "object" && body && "error" in body ? body.error : undefined;
}

/**
 * 按二维码登录并让本设备成为这台电脑的受信设备。成功后返回核对过的环境公钥；
 * 被拒时抛 AddDeviceRefused，网络或协议错误照常抛出。
 */
export async function addDeviceWithCode(
  code: AddDeviceCode,
  port: AddDevicePort,
  signal: AbortSignal,
): Promise<{ pin: string }> {
  if (!(await port.signIn(code.login, signal))) throw new AddDeviceRefused("login_rejected");
  const pin = await port.environmentKey(signal);
  if (!pin) throw new AddDeviceRefused("not_in_account");
  if ((await environmentKeyFingerprint(pin, (bytes) => port.sha256(bytes))) !== code.fingerprint)
    throw new AddDeviceRefused("key_mismatch");

  const challenged = await port.post(pin, "/api/challenge", { purpose: "ticket" }, signal);
  if (challenged.status !== 200) throw new Error(`Environment returned HTTP ${challenged.status}.`);
  const { challenge } = challengeResponseSchema.parse(challenged.body);
  const signature = await port.device.sign(
    new TextEncoder().encode(proofMessage("ticket", challenge)),
  );
  const redeemed = await port.post(
    pin,
    "/api/ticket",
    {
      challenge,
      key: port.device.key,
      signature: base64url(signature),
      ticket: code.ticket,
      ...(port.label && { device: port.label }),
    },
    signal,
  );
  if (redeemed.status === 403)
    throw new AddDeviceRefused(
      errorCode(redeemed.body) === "device_revoked" ? "device_revoked" : "invalid_ticket",
    );
  if (redeemed.status !== 200) throw new Error(`Environment returned HTTP ${redeemed.status}.`);
  return { pin };
}
