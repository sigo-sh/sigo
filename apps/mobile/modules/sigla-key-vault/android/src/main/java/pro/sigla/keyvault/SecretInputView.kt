package pro.sigla.keyvault

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.ActionMode
import android.view.Gravity
import android.view.Menu
import android.view.MenuItem
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

// 导入助记词 / 私钥的原生输入 view（SIGLA-1485）：秘密只在这只 EditText 与 `SecretInputStore` 里，JS 只收两个布尔
// （空 / 格式合法），提交时调视图函数 `stage` 换一次性句柄。与 iOS SecretInputView.swift 同形。
// - 关掉会把输入送出 App 进程或留痕的通道：`TYPE_TEXT_FLAG_NO_SUGGESTIONS` + 可见密码变体（输入法不联想不学习）、
//   `IME_FLAG_NO_PERSONALIZED_LEARNING`、自动填充 / 内容捕获不收；选择菜单只留「粘贴」（无复制 / 剪切 / 全选 / 共享）。
// - 在场期间窗口 FLAG_SECURE（截屏 / 录屏 / 最近任务缩略图得到黑图）。
// - `stage` 把文字转成字节交给暂存后立即清空 Editable（`Editable.clear()` 清得到底层 char 数组，但 IME 侧副本不在本进程管辖）。
class SecretInputView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onInputState by EventDispatcher()

  var kind: SecretInputStore.Kind = SecretInputStore.Kind.MNEMONIC
    set(value) {
      if (field != value) {
        field = value
        reset()
      }
    }
  var placeholder: String = ""
    set(value) { field = value; editText.hint = value }  // hint 兼作读屏名（输入框没有可见 label）
  var textColor: Int = Color.BLACK
    set(value) { field = value; editText.setTextColor(value) }
  var placeholderColor: Int = Color.GRAY
    set(value) { field = value; editText.setHintTextColor(value) }
  var surfaceColor: Int = Color.LTGRAY
    set(value) { field = value; surface.setColor(value) }

  private val surface = GradientDrawable().apply { cornerRadius = context.dp(12f).toFloat() }
  private var lastState: Pair<Boolean, Boolean>? = null

  private val editText = EditText(context).apply {
    // 不带 MULTI_LINE：换行键换成「完成」收键盘（助记词 / 私钥都不含换行）；靠不横滚 + 行数上限照样折行显示。
    inputType = InputType.TYPE_CLASS_TEXT or
      InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
      InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
    imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or
      EditorInfo.IME_FLAG_NO_EXTRACT_UI or
      EditorInfo.IME_ACTION_DONE
    setHorizontallyScrolling(false)
    minLines = 3
    maxLines = 6
    gravity = Gravity.TOP or Gravity.START
    typeface = Typeface.MONOSPACE
    textSize = 15f
    background = surface
    val pad = context.dp(14f)
    setPadding(pad, pad, pad, pad)
    isLongClickable = true
    importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      importantForContentCapture = IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
    }
    customSelectionActionModeCallback = PasteOnly
    customInsertionActionModeCallback = PasteOnly
  }

  override val shouldUseAndroidLayout: Boolean
    get() = true

  init {
    addView(editText, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    editText.setOnEditorActionListener { view, actionId, _ ->
      if (actionId != EditorInfo.IME_ACTION_DONE) return@setOnEditorActionListener false
      view.clearFocus()
      (context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
        .hideSoftInputFromWindow(view.windowToken, 0)
      true
    }
    editText.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
      override fun afterTextChanged(s: Editable?) = publishState()
    })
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

  /** 视图函数：当前输入 → 一次性句柄，并清空输入框。格式不合法 ⇒ 对应的 invalid 错误码（不回显输入）。 */
  fun stage(): String {
    val input = currentBytes()
    try {
      if (!KeyVaultService.isWellFormed(kind, input)) {
        throw if (kind == SecretInputStore.Kind.MNEMONIC) {
          VaultException(VaultErrorCode.INVALID_MNEMONIC, "invalid mnemonic")
        } else {
          VaultException(VaultErrorCode.INVALID_PRIVATE_KEY, "invalid private key")
        }
      }
      val handle = SecretInputStore.stage(kind, input.copyOf())
      reset()
      return handle
    } finally {
      input.fill(0)
    }
  }

  fun reset() {
    editText.text?.clear()
    publishState()
  }

  private fun currentBytes(): ByteArray {
    val text = editText.text ?: return ByteArray(0)
    val chars = CharArray(text.length)
    android.text.TextUtils.getChars(text, 0, text.length, chars, 0)
    val buffer = Charsets.UTF_8.encode(java.nio.CharBuffer.wrap(chars))
    val bytes = ByteArray(buffer.remaining()).also { buffer.get(it) }
    // 编码器分配的堆缓冲也装着秘密：取完即清零。
    if (buffer.hasArray()) buffer.array().fill(0)
    chars.fill('\u0000')
    return bytes
  }

  private fun publishState() {
    val input = currentBytes()
    val state = (input.isEmpty()) to KeyVaultService.isWellFormed(kind, input)
    input.fill(0)
    if (lastState == state) return
    lastState = state
    onInputState(mapOf("empty" to state.first, "valid" to state.second))
  }

  /** 选择 / 插入菜单只留「粘贴」。 */
  private object PasteOnly : ActionMode.Callback {
    override fun onCreateActionMode(mode: ActionMode?, menu: Menu?): Boolean = true
    override fun onPrepareActionMode(mode: ActionMode?, menu: Menu?): Boolean {
      if (menu == null) return false
      for (i in menu.size() - 1 downTo 0) {
        val item = menu.getItem(i)
        if (item.itemId != android.R.id.paste) menu.removeItem(item.itemId)
      }
      return true
    }
    override fun onActionItemClicked(mode: ActionMode?, item: MenuItem?): Boolean = false
    override fun onDestroyActionMode(mode: ActionMode?) = Unit
  }
}
