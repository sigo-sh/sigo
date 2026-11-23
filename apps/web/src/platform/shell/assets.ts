/**
 * 获取静态资源URL的工具函数
 * 在生产环境中，静态资源通过CDN提供
 * @param {string} path - 资源路径，例如 'audio/notification.mp3' 或 '/audio/notification.mp3'
 * @returns {string} 完整的资源URL
 */
export const getAssetUrl = (path: string): string => {
  // 资源 base（ADR-0064）：构建期注入的 VITE_ASSET_BASE 为单一源（与 vite `base` 同值，
  // Cloudflare 同源托管默认 `/`）。vite build 恒注入该值；未注入时同源兜底。
  // （旧 S3/docker 生产已退役，此处不再有 s3.sigla.pro fallback。）
  const rawBase: unknown = import.meta.env["VITE_ASSET_BASE"];
  const assetPrefix = typeof rawBase === "string" ? rawBase : "/";

  // 确保路径不以 / 开头，避免双斜杠
  const cleanPath = path.startsWith("/") ? path.slice(1) : path;

  return `${assetPrefix}${cleanPath}`;
};

/**
 * 预定义的常用资源路径
 */
export const ASSET_PATHS = {
  NOTIFICATION_SOUND: "audio/notification.mp3",
  // 可以在这里添加其他常用的资源路径
} as const;

/**
 * 获取通知音效URL
 * @returns {string} 通知音效的完整URL
 */
export const getNotificationSoundUrl = (): string => {
  return getAssetUrl(ASSET_PATHS.NOTIFICATION_SOUND);
};
