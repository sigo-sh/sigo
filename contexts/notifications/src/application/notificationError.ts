/** 推送端点的业务拒绝：壳按 `status` 映射 HTTP（错误体 `{ error: message }`）。 */
export class NotificationError extends Error {
  readonly status: 400 | 401 | 404 | 409 | 503;
  constructor(status: NotificationError["status"], message: string) {
    super(message);
    this.status = status;
  }
}
