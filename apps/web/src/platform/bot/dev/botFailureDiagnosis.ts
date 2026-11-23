// DEV-only：Bot 请求失败的归类与修法（SIGLA-1844）。生产文案仍是一句「Couldn't reach Bot」，诊断只给本地开发者看，
// 故文案不走 i18n（进了 catalog 就进了生产包），直接写英文。消费方用 `import.meta.env.DEV` 守住，生产构建整段摇掉。
//
// 结构判别而非 `instanceof`：抛错的是 contexts/bot 的 ky 1，壳装的是 ky 2，两份类互不认。

export interface BotFailureDiagnosis {
  readonly kind: "network" | "timeout" | "unauthorized" | "server" | "http" | "other";
  readonly title: string;
  readonly fix: string;
}

function httpStatusOf(error: unknown): number | null {
  // eslint-disable-next-line wallet-error-shape/no-raw-wallet-error-shape -- ky 的 HTTP 错误不是钱包错误；跨 ky 版本只能按 name 认
  if (!(error instanceof Error) || error.name !== "HTTPError") return null;
  const { response } = error as Error & { response?: { status?: unknown } };
  return typeof response?.status === "number" ? response.status : null;
}

export function diagnoseBotFailure(error: unknown, origin: string): BotFailureDiagnosis {
  const status = httpStatusOf(error);
  if (status === 401) {
    return {
      kind: "unauthorized",
      title: "HTTP 401",
      fix: `${origin} rejected the session (issued by another backend, revoked or expired). After switching SIGLA_DEV_BACKEND, log out and log in again.`,
    };
  }
  if (status !== null && status >= 500) {
    return {
      kind: "server",
      title: `HTTP ${status}`,
      fix: `The Worker at ${origin} failed. local: check the wrangler dev terminal; remote: check staging Workers Logs.`,
    };
  }
  if (status !== null) {
    return {
      kind: "http",
      title: `HTTP ${status}`,
      fix: `${origin} refused the request; check the Worker has this endpoint deployed.`,
    };
  }
  // eslint-disable-next-line wallet-error-shape/no-raw-wallet-error-shape -- ky 的超时错误，同上
  if (error instanceof Error && error.name === "TimeoutError") {
    return {
      kind: "timeout",
      title: "Timeout",
      fix: `${origin} did not answer before the request timeout; check the Worker logs.`,
    };
  }
  // fetch 层失败：连不上与 CORS 拒绝在浏览器里是同一个不透明 TypeError，DevTools Console 才看得出是哪种。
  if (error instanceof TypeError) {
    return {
      kind: "network",
      title: "Network / CORS error (opaque to the page; DevTools Console shows which)",
      fix:
        `${origin} is unreachable or blocked by CORS. local: make sure the bot Worker is running ` +
        "(pnpm -F bot dev, or SIGLA_DEV_BACKEND=local pnpm dev); remote: make sure staging is deployed and its CORS allows this origin.",
    };
  }
  return {
    kind: "other",
    title: error instanceof Error ? error.message : String(error),
    fix: "Not a network / HTTP failure; see the full stack in the Console.",
  };
}
