package pro.sigla.keyvault

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.util.TypedValue
import android.widget.TextView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

// 私钥展示 view（ADR-0213）：凭导出会话 id 从 `BackupSessionStore` 取整串 `0x…`，单块等宽两行；在场期间窗口 FLAG_SECURE。
// 纯 TextView、不可选中——复制只走模块的 `copyKeyExportSession`，私钥不进 JS。与 iOS PrivateKeyDisplayView.swift 同形，
// 版式常量与 iOS 一致（JS 按两行定高）。
internal object PrivateKeyLayout {
  const val LINE_HEIGHT_DP = 22f
  const val LINES = 2
  const val FONT_SIZE_SP = 15f
}

class PrivateKeyDisplayView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onSessionError by EventDispatcher()

  var sessionId: String? = null
    set(value) {
      if (field != value) {
        field = value
        render()
      }
    }
  var textColor: Int = Color.BLACK
    set(value) {
      field = value
      text.setTextColor(value)
    }

  private val text = TextView(context).apply {
    setTextSize(TypedValue.COMPLEX_UNIT_SP, PrivateKeyLayout.FONT_SIZE_SP)
    typeface = Typeface.MONOSPACE
    maxLines = PrivateKeyLayout.LINES
    setTextIsSelectable(false)
    isLongClickable = false
    // 窄屏缩字而不是折第三行（JS 定高按两行算）。
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      setAutoSizeTextTypeUniformWithConfiguration(10, PrivateKeyLayout.FONT_SIZE_SP.toInt(), 1, TypedValue.COMPLEX_UNIT_SP)
    }
  }

  override val shouldUseAndroidLayout: Boolean
    get() = true

  init {
    orientation = VERTICAL
    addView(text, LayoutParams(LayoutParams.MATCH_PARENT, context.dp(PrivateKeyLayout.LINE_HEIGHT_DP * PrivateKeyLayout.LINES)))
  }

  private var secured: android.view.Window? = null

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    secured = SecureWindow.acquire(appContext.currentActivity)
  }

  override fun onDetachedFromWindow() {
    SecureWindow.release(secured)
    secured = null
    super.onDetachedFromWindow()
  }

  private fun render() {
    text.text = ""
    text.contentDescription = null
    val id = sessionId ?: return
    val hex = try {
      BackupSessionStore.privateKeyHex(id)
    } catch (error: Throwable) {
      onSessionError(mapOf("code" to VaultException.wrap(error).code))
      return
    }
    // 对半折成两行（每行 33 字符）。
    text.text = hex.substring(0, hex.length / 2) + "\n" + hex.substring(hex.length / 2)
    // 读屏逐字念十六进制（不念成单词）。
    text.contentDescription = hex.toList().joinToString(" ")
    requestLayout()
  }
}
