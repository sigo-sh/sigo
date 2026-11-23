import { getNotificationSoundUrl } from "@/platform/shell/assets";

// 节流控制：记录上次播放时间
let lastPlayTime: number = 0;
const THROTTLE_INTERVAL: number = 2000; // 2秒节流间隔

/**
 * 播放通知音效；是否启用由调用方（偏好门控）决定。
 * @returns {void}
 */
export const playNotificationSound = (): void => {
  // 节流检查：如果距离上次播放不足2秒，则跳过
  const currentTime: number = Date.now();
  if (currentTime - lastPlayTime < THROTTLE_INTERVAL) {
    return;
  }

  try {
    const audioUrl: string = getNotificationSoundUrl();
    const audio: HTMLAudioElement = new Audio(audioUrl);
    audio
      .play()
      .then(() => {
        // 播放成功后更新最后播放时间
        lastPlayTime = currentTime;
      })
      .catch((error) => {
        console.warn("Failed to play notification sound:", error);
      });
  } catch (error) {
    console.warn("Failed to create audio element:", error);
  }
};

/**
 * 预加载通知音效文件
 * 可以在应用启动时调用，提前加载音频文件以减少播放延迟
 * @returns {Promise<void>}
 */
export const preloadNotificationSound = async (): Promise<void> => {
  try {
    const audioUrl = getNotificationSoundUrl();
    const audio = new Audio(audioUrl);

    // 预加载音频文件
    return new Promise((resolve, reject) => {
      audio.addEventListener("canplaythrough", () => resolve(undefined), { once: true });
      audio.addEventListener("error", reject, { once: true });
      audio.load();
    });
  } catch (error) {
    console.warn("Failed to preload notification sound:", error);
  }
};
