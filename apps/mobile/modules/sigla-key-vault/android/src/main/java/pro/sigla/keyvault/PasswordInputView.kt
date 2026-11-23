package pro.sigla.keyvault

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

// 云备份密码的原生输入 view（SIGLA-1486，与 iOS PasswordInputView.swift 同形）：密码只在这两只 EditText 与
// `SecretInputStore` 里，JS 只收强度档与布尔，提交时调视图函数 `stage` 换一次性句柄。
// - `create`：密码 + 确认两框，强度由 Rust（≥ 9 字符 + zxcvbn ≥ 3，同封装时的判官）逐键评估，两框一致才合法。
// - `enter`：一框，非空即可提交（对错只有打开信封时才知道，且不区分原因）。
// - 密码输入类型 + 不联想不学习；自动填充 / 内容捕获不收（免得密码管理器另存一份——「密码不落盘」）；菜单只留「粘贴」；
//   在场期间窗口 FLAG_SECURE。
class PasswordInputView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onPasswordState by EventDispatcher()

  enum class Mode(val wire: String) {
    CREATE("create"),
    ENTER("enter");

    companion object {
      fun fromWire(value: String) = entries.firstOrNull { it.wire == value }
    }
  }

  var mode: Mode = Mode.ENTER
    set(value) {
      if (field == value) return
      field = value
      confirmField.visibility = if (value == Mode.CREATE) View.VISIBLE else View.GONE
      passwordField.imeOptions = imeOptionsFor(passwordField)
      reset()
    }
  var placeholder: String = ""
    set(value) { field = value; passwordField.hint = value }
  var confirmPlaceholder: String = ""
    set(value) { field = value; confirmField.hint = value }
  var textColor: Int = Color.BLACK
    set(value) { field = value; fields.forEach { it.setTextColor(value) } }
  var placeholderColor: Int = Color.GRAY
    set(value) { field = value; fields.forEach { it.setHintTextColor(value) } }
  var surfaceColor: Int = Color.LTGRAY
    set(value) { field = value; surfaces.forEach { it.setColor(value) } }

  private val surfaces = List(2) { GradientDrawable().apply { cornerRadius = context.dp(12f).toFloat() } }
  private val passwordField = passwordEditText(surfaces[0])
  private val confirmField = passwordEditText(surfaces[1]).apply { visibility = View.GONE }
  private val fields = listOf(passwordField, confirmField)
  private var lastState: Map<String, Any>? = null

  override val shouldUseAndroidLayout: Boolean
    get() = true

  init {
    val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    val height = context.dp(FIELD_HEIGHT_DP)
    column.addView(passwordField, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, height))
    column.addView(
      confirmField,
      LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, height).apply { topMargin = context.dp(GAP_DP) },
    )
    addView(column, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    passwordField.imeOptions = imeOptionsFor(passwordField)
    confirmField.imeOptions = imeOptionsFor(confirmField)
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

  /** 视图函数：当前密码 → 一次性句柄，并清空输入框。不合法（create：不够强 / 不一致；enter：空）⇒ 抛错，不留句柄。 */
  fun stage(): String {
    val password = bytesOf(passwordField)
    try {
      when (mode) {
        Mode.CREATE -> {
          val confirm = bytesOf(confirmField)
          try {
            if (!pro.sigla.keyvault.core.assessBackupPassword(String(password, Charsets.UTF_8)).acceptable) {
              throw VaultException(VaultErrorCode.WEAK_PASSWORD, "backup password too weak")
            }
            if (!password.contentEquals(confirm)) {
              throw VaultException(VaultErrorCode.INVALID_REQUEST, "passwords do not match", "PasswordMismatch")
            }
          } finally {
            confirm.fill(0)
          }
        }
        Mode.ENTER -> if (password.isEmpty()) {
          throw VaultException(VaultErrorCode.INVALID_REQUEST, "password is empty", "EmptyPassword")
        }
      }
      val handle = SecretInputStore.stage(SecretInputStore.Kind.BACKUP_PASSWORD, password.copyOf())
      reset()
      return handle
    } finally {
      password.fill(0)
    }
  }

  fun reset() {
    fields.forEach { it.text?.clear() }
    publishState()
  }

  private fun imeOptionsFor(field: EditText): Int {
    val action = if (field === passwordField && mode == Mode.CREATE) EditorInfo.IME_ACTION_NEXT else EditorInfo.IME_ACTION_DONE
    return EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_EXTRACT_UI or action
  }

  private fun passwordEditText(surface: GradientDrawable) = EditText(context).apply {
    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    isSingleLine = true
    textSize = 16f
    background = surface
    val pad = context.dp(14f)
    setPadding(pad, 0, pad, 0)
    importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      importantForContentCapture = IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
    }
    customSelectionActionModeCallback = PasteOnly
    customInsertionActionModeCallback = PasteOnly
    addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
      override fun afterTextChanged(s: Editable?) = publishState()
    })
  }

  private fun bytesOf(field: EditText): ByteArray {
    val text = field.text ?: return ByteArray(0)
    val chars = CharArray(text.length)
    android.text.TextUtils.getChars(text, 0, text.length, chars, 0)
    val buffer = Charsets.UTF_8.encode(java.nio.CharBuffer.wrap(chars))
    val bytes = ByteArray(buffer.remaining()).also { buffer.get(it) }
    if (buffer.hasArray()) buffer.array().fill(0)
    chars.fill('\u0000')
    return bytes
  }

  private fun publishState() {
    val password = passwordField.text?.toString().orEmpty()
    val state: Map<String, Any> = when (mode) {
      Mode.CREATE -> {
        val assessment = pro.sigla.keyvault.core.assessBackupPassword(password)
        val confirm = confirmField.text?.toString().orEmpty()
        mapOf(
          "empty" to password.isEmpty(),
          "longEnough" to assessment.longEnough,
          "score" to assessment.score.toInt(),
          "strong" to assessment.acceptable,
          "confirmEmpty" to confirm.isEmpty(),
          "matches" to (confirm.isNotEmpty() && confirm == password),
          "valid" to (assessment.acceptable && confirm == password),
        )
      }
      Mode.ENTER -> mapOf("empty" to password.isEmpty(), "valid" to password.isNotEmpty())
    }
    if (lastState == state) return
    lastState = state
    onPasswordState(state)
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

  private companion object {
    const val FIELD_HEIGHT_DP = 52f
    const val GAP_DP = 12f
  }
}
