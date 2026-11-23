// SocialDirectConversation DO SQLite schema 版本 4（ADR-0252 §3 / §22，SIGLA-2137）：消息请求的「一条限制」落到库层。
// 会话里还有成员处于 request（对他是待接受的消息请求）时，另一方（发起请求的陌生人）至多发一条纯文本、不带附件。
// 收件人回复即接受（处理器先插消息再把他改成 accepted），他自己发言不受限。用例层先判一遍给出 REQUEST_PENDING，
// 触发器是兜底：处理器写漏了也写不进第二条。🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动。

export const SCHEMA_V4_STATEMENTS: readonly string[] = [
  `CREATE TRIGGER messages_request_single_text BEFORE INSERT ON messages
WHEN EXISTS (SELECT 1 FROM members WHERE status = 'request' AND user_id <> NEW.sender_id)
  AND (NEW.kind <> 'text' OR EXISTS (SELECT 1 FROM messages WHERE sender_id = NEW.sender_id))
BEGIN
  SELECT RAISE(ABORT, 'messages: a pending request allows the sender one plain text message');
END`,
  // 附件挂在已插入的消息上：请求未接受时发送者的消息不准带附件（请求里只有纯文本）。
  `CREATE TRIGGER message_attachments_request_text_only BEFORE INSERT ON message_attachments
WHEN EXISTS (
  SELECT 1 FROM members WHERE status = 'request'
    AND user_id <> (SELECT sender_id FROM messages WHERE seq = NEW.seq)
)
BEGIN
  SELECT RAISE(ABORT, 'message_attachments: a pending request allows plain text only');
END`,
];
