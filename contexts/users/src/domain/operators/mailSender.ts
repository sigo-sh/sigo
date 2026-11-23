/**
 * 运营台登录信件的出站 ACL 端口（ADR-0369 §7）：应用层只说「给谁发什么」，不认 Resend / SMTP / 其它供应商。
 * 适配器住 `infrastructure/`（Resend 在 `infrastructure/resend/mailSender.ts`，本地终端打印在
 * `infrastructure/console/mailSender.ts`），`apps/server` 只按绑定选一个注入。发信失败由调用方吞掉（防探测）。
 */
export interface OpsMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface MailSender {
  send(mail: OpsMail): Promise<void>;
}
