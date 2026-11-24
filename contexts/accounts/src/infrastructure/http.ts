// 账号服务与中继同一个 Worker 共用的 HTTP 边界：只给配置的 Web origin 开 CORS，按上限读 JSON 请求体。

/** 解析 JSON 文本；不是 JSON 时返回 undefined，交给调用方的 schema 判定为非法输入。 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // 不是 JSON：调用方的 schema 会拒绝 undefined。
    return undefined;
  }
}

/** 读请求体并解析 JSON；超过 `maxLength` 个字符或不是 JSON 时返回 undefined。 */
export async function readJsonBody(request: Request, maxLength: number): Promise<unknown> {
  const text = await request.text();
  return text.length > maxLength ? undefined : parseJson(text);
}

/** 预检放行的方法与请求头。 */
export interface CorsPreflight {
  methods: string;
  headers: string;
}

/**
 * Web 跨源策略：只有来自 `webOrigin` 的请求带上 `Access-Control-Allow-Origin`，其他来源（含手机、Companion）
 * 不带 CORS 头，照常处理。预检只放行 Web origin，其他来源 403。
 */
export class WebCors {
  readonly #webOrigin: string;

  constructor(webOrigin: string) {
    this.#webOrigin = webOrigin;
  }

  /** 这次请求是否来自配置的 Web origin。 */
  fromWeb(request: Request): boolean {
    return request.headers.get("Origin") === this.#webOrigin;
  }

  /** 回复要带的 CORS 头（不是 Web 来源时为空）。 */
  headers(request: Request): Record<string, string> {
    return this.fromWeb(request)
      ? { "Access-Control-Allow-Origin": this.#webOrigin, Vary: "Origin" }
      : {};
  }

  /** OPTIONS 预检：Web origin 回 204 与放行的方法、请求头，其他来源 403。 */
  preflight(request: Request, allow: CorsPreflight): Response {
    if (!this.fromWeb(request)) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 204,
      headers: {
        ...this.headers(request),
        "Access-Control-Allow-Methods": allow.methods,
        "Access-Control-Allow-Headers": allow.headers,
        "Access-Control-Max-Age": "600",
      },
    });
  }

  /** 给已有回复加上 CORS 头（不是 Web 来源时原样返回）；`expose` 是 Web 要读的响应头。 */
  apply(request: Request, response: Response, expose?: string): Response {
    if (!this.fromWeb(request)) return response;
    const headers = new Headers(response.headers);
    headers.set("Access-Control-Allow-Origin", this.#webOrigin);
    if (expose) headers.set("Access-Control-Expose-Headers", expose);
    headers.append("Vary", "Origin");
    return new Response(response.body, { status: response.status, headers });
  }
}
