/**
 * Cloudflare Turnstile 的显式渲染加载器（SIG-262）：登录页第一因子之前过一次人机校验。
 * site key 是构建期变量 `VITE_TURNSTILE_SITE_KEY`；本地缺省用官方恒通过测试 key，线上缺失则登录页 fail closed。
 */

export interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark" | "auto";
      size?: "normal" | "flexible" | "compact";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

export function turnstileSiteKey(): string | null {
  const configured = import.meta.env["VITE_TURNSTILE_SITE_KEY"] as string | undefined;
  if (configured !== undefined && configured !== "") return configured;
  // 本地开发用官方「恒通过」测试 sitekey（配 `wrangler.local.jsonc` 里的测试 secret）。
  return import.meta.env.DEV ? "1x00000000000000000000AA" : null;
}

export function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile !== undefined) return Promise.resolve(window.turnstile);
  if (loading !== null) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.turnstile === undefined) reject(new Error("TURNSTILE_UNAVAILABLE"));
      else resolve(window.turnstile);
    };
    script.onerror = () => reject(new Error("TURNSTILE_UNAVAILABLE"));
    document.head.append(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}
