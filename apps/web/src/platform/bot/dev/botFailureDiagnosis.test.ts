import { HTTPError, TimeoutError } from "ky";

import { diagnoseBotFailure } from "./botFailureDiagnosis";

const ORIGIN = "http://localhost:8788";

function httpError(status: number): HTTPError {
  const request = new Request(`${ORIGIN}/me`);
  return new HTTPError(new Response(null, { status }), request, {} as never);
}

describe("diagnoseBotFailure", () => {
  it("fetch 抛 TypeError = 网络或 CORS（浏览器不透明，分不开），修法指向 Worker 有没有起与 CORS", () => {
    const diagnosis = diagnoseBotFailure(new TypeError("Failed to fetch"), ORIGIN);
    expect(diagnosis.kind).toBe("network");
    expect(diagnosis.title).toMatch(/Network \/ CORS/);
    expect(diagnosis.fix).toMatch(/pnpm -F bot dev/);
  });

  it("401 = 会话不被这套后端认", () => {
    const diagnosis = diagnoseBotFailure(httpError(401), ORIGIN);
    expect(diagnosis.kind).toBe("unauthorized");
    expect(diagnosis.title).toBe("HTTP 401");
    expect(diagnosis.fix).toMatch(/log in again/);
  });

  it("5xx = Worker 自身报错，修法指向日志", () => {
    const diagnosis = diagnoseBotFailure(httpError(503), ORIGIN);
    expect(diagnosis.kind).toBe("server");
    expect(diagnosis.title).toBe("HTTP 503");
    expect(diagnosis.fix).toMatch(/Workers Logs/);
  });

  it("超时 / 其他 HTTP / 未知错误各自成类，不冒充网络错误", () => {
    const request = new Request(`${ORIGIN}/me`);
    expect(diagnoseBotFailure(new TimeoutError(request), ORIGIN).kind).toBe("timeout");
    expect(diagnoseBotFailure(httpError(404), ORIGIN)).toMatchObject({
      kind: "http",
      title: "HTTP 404",
    });
    expect(diagnoseBotFailure(new Error("Bot /me: malformed response"), ORIGIN)).toMatchObject({
      kind: "other",
      title: "Bot /me: malformed response",
    });
  });
});
