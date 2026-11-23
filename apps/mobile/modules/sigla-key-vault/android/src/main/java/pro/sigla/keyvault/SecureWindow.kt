package pro.sigla.keyvault

import android.app.Activity
import android.view.Window
import android.view.WindowManager

// 助记词 view 在场期间给当前 Activity 窗口挂 FLAG_SECURE（SIGLA-1483）：系统截屏 / 录屏 / 投屏与最近任务缩略图都得到黑图。
// 按窗口引用计数：同一窗口上多个 view 在场时最后一个离场才摘掉；离场时摘的是 attach 时挂上的那个窗口
// （不读离场那一刻的 currentActivity——Activity 换过就会摘错窗口或漏摘）。只在主线程调用。
object SecureWindow {
  private val holders = HashMap<Window, Int>()

  /** 挂上保护，返回之后要 `release` 的窗口（无前台 Activity ⇒ null）。 */
  fun acquire(activity: Activity?): Window? {
    val window = activity?.window ?: return null
    holders[window] = (holders[window] ?: 0) + 1
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    return window
  }

  fun release(window: Window?) {
    if (window == null) return
    val remaining = (holders[window] ?: 1) - 1
    if (remaining > 0) {
      holders[window] = remaining
      return
    }
    holders.remove(window)
    window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
  }
}
