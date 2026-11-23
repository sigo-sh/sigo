package pro.sigla.keyvault

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import java.util.UUID

// 导出私钥的剪贴板写入（ADR-0213）：只在原生侧取秘密，标敏感（13+ 系统复制提示不回显、键盘不做建议），60 秒后清。
// Android 没有系统级过期：清除靠进程内定时器，进程被杀即不保证（ADR-0213 接受此残余风险）。与 iOS SecretClipboard.swift 同表。
object SecretClipboard {
  private const val LIFETIME_MS = 60_000L
  private val handler = Handler(Looper.getMainLooper())

  /** 只认私钥会话（`privateKeyHex` 对助记词会话抛 `ERR_VAULT_POLICY_REJECTED`）。 */
  fun copyPrivateKey(context: Context, sessionId: String) {
    val hex = BackupSessionStore.privateKeyHex(sessionId)
    val clipboard = context.getSystemService(ClipboardManager::class.java)
    // 每次一个随机 label：到期时只清自己写的那条，用户之后复制的别的内容不动。
    val label = "sigla-private-key-${UUID.randomUUID()}"
    val clip = ClipData.newPlainText(label, hex)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    }
    clipboard.setPrimaryClip(clip)
    handler.postDelayed({ clearIfStillOurs(clipboard, label) }, LIFETIME_MS)
  }

  private fun clearIfStillOurs(clipboard: ClipboardManager, label: String) {
    // App 在后台时 10+ 读不到剪贴板描述（返回 null）：读不到就按「仍是我们的」清——宁可误清，不留私钥。
    val current = clipboard.primaryClipDescription?.label?.toString()
    if (current != null && current != label) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      clipboard.clearPrimaryClip()
    } else {
      clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
    }
  }
}
