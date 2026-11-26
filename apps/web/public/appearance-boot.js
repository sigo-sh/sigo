// 首帧外观预置：bundle 执行前先按存下的偏好设好根元素的 `.dark` 与 `data-density`，
// 系统是深色时首帧不闪白。这是 `src/appearance.ts` 规则的一份刻意重复：bundle 是 module 脚本，
// 要等解析完才执行；Web（public/_headers）和桌面的 CSP 都是 `script-src 'self'`，内联脚本会被拦，
// 所以放成同源的普通阻塞脚本。键名、取值、默认值改动时两处一起改；bundle 启动后由 appearance.ts 接管。
(function () {
  var theme = "system";
  var density = "comfortable";
  try {
    var stored = JSON.parse(localStorage.getItem("sigo:appearance") || "null");
    if (stored && typeof stored === "object") {
      if (stored.theme === "dark" || stored.theme === "light") theme = stored.theme;
      if (stored.density === "compact") density = "compact";
    }
  } catch {
    // 存储不可用或不是 JSON：按默认外观（跟随系统、舒适），与 appearance.ts 一致。
  }
  var root = document.documentElement;
  var systemLight =
    typeof window.matchMedia === "function" &&
    !window.matchMedia("(prefers-color-scheme: dark)").matches;
  var dark = theme === "dark" || (theme === "system" && !systemLight);
  root.classList.toggle("dark", dark);
  if (density === "compact") root.dataset.density = "compact";
})();
