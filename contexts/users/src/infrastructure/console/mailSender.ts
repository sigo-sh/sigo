/**
 * 本地开发的发信适配器（ADR-0369 §7）：没有 Resend key 时把邮件打到终端，验证码仍走同一条生成 / 校验路径，
 * 不提供绕过开关。`SIGLA_ENV=local` 之外不会选到它（`apps/server` 的注入点负责）。
 */
import type { MailSender, OpsMail } from "../../domain/operators/mailSender";

export type ConsoleMailSink = (line: string) => void;

export function createConsoleMailSender(sink: ConsoleMailSink): MailSender {
  return {
    send(mail: OpsMail) {
      sink(`[ops-mail] to=${mail.to} subject=${mail.subject}\n${mail.text}`);
      return Promise.resolve();
    },
  };
}
