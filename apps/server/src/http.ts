/** 标准 JSON 响应（全服务共用的响应形状；错误体一律 `{ error: string }`）。 */
export function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
