/** 满额时这一单顶掉的旧电脑（server 在扫码时定的默认顶替对象 = 最久未活跃的那台，ADR-0208 §4）。 */
export interface PairingReplace {
  readonly sessionId: string;
  readonly deviceLabel: string | null;
  /** 新设备沿用它的 agent 名同名重批。 */
  readonly agentName: string;
}

/** 手机扫码后拿到的确认面信息（server `/pairings/:id/scan`）。设备信息取自 Web 发起那一跳的请求头。 */
export interface PairingScan {
  /** 只有扫码的这台手机持有：后续签批 / 取消都凭它。 */
  readonly scanTicket: string;
  readonly device: {
    readonly client: "web" | "desktop";
    readonly label: string;
    readonly ua: string;
    readonly city: string | null;
  };
  /** Web 本地生成的设备 agent；手机据此签 approveAgent。 */
  readonly agent: { readonly address: string; readonly name: string };
  /** 与这台手机同一出口 IP。 */
  readonly sameNetwork: boolean;
  /** 满额时顶掉的旧电脑；不满额为 null。 */
  readonly replace: PairingReplace | null;
  /** 满额但名额全被 Sigla 以外的 agent 占着：这一单登录不了（壳出例外页）。 */
  readonly noRoom: boolean;
  readonly expiresAt: string;
}
