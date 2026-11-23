/**
 * Resend 发信适配器（ADR-0369 §7）：只实现 `MailSender` 端口，HTTP API 出站 ACL 关在本文件。
 * 供应商失败（非 2xx / 网络）一律抛错，由用例吞掉——发信状态不可被探测。
 */
import type { MailSender, OpsMail } from "../../domain/operators/mailSender";

const RESEND_ENDPOINT = "https://api.resend.com/emails";

export interface ResendMailSenderOptions {
  readonly apiKey: string;
  readonly from: string;
}

export function createResendMailSender(options: ResendMailSenderOptions): MailSender {
  return {
    async send(mail: OpsMail) {
      const response = await fetch(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: options.from,
          to: [mail.to],
          subject: mail.subject,
          text: mail.text,
        }),
      });
      if (!response.ok) throw new Error(`resend ${response.status}`);
    },
  };
}
