package pro.sigla.keyvault

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.TextView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

// 抽查校验 view（SIGLA-1483）：JS 给位置（0 起，非秘密）与本地化提示句，本 view 凭备份会话 id 取词，每个位置列 4 个候选
// （正确词 + 同一助记词里另外 3 个不同的词，随机顺序）——不弹键盘、不进剪贴板。全部选完即发 `onResult { passed }` 并锁定。
// 在场期间窗口 FLAG_SECURE。与 iOS MnemonicVerifyView.swift 同形、版式常量一致。
internal object VerifyLayout {
  const val PROMPT_HEIGHT_DP = 20f
  const val PROMPT_SPACING_DP = 8f
  const val CHIP_HEIGHT_DP = 44f
  const val SECTION_SPACING_DP = 20f
  const val CHOICES_PER_POSITION = 4
}

class MnemonicVerifyView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onResult by EventDispatcher()
  private val onSessionError by EventDispatcher()

  var sessionId: String? = null
    set(value) { if (field != value) { field = value; rebuild() } }
  var positions: List<Int> = emptyList()
    set(value) { if (field != value) { field = value; rebuild() } }
  var prompts: List<String> = emptyList()
    set(value) { if (field != value) { field = value; rebuild() } }
  var textColor: Int = Color.BLACK
    set(value) { field = value; restyle() }
  var mutedColor: Int = Color.GRAY
    set(value) { field = value; restyle() }
  var surfaceColor: Int = Color.LTGRAY
    set(value) { field = value; restyle() }
  var accentColor: Int = Color.BLUE
    set(value) { field = value; restyle() }
  var accentTextColor: Int = Color.WHITE
    set(value) { field = value; restyle() }

  private class Question(val choices: List<String>, val answer: String, var selected: Int? = null)

  private val stack = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
  private val questions = mutableListOf<Question>()
  private val chips = mutableListOf<List<TextView>>()
  private val promptLabels = mutableListOf<TextView>()
  private var finished = false

  // 子树由 Android 布局系统量排（RN 的 Yoga 只给外框），见 ExpoView.shouldUseAndroidLayout。
  override val shouldUseAndroidLayout: Boolean
    get() = true

  init {
    orientation = VERTICAL
    addView(stack, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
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

  private fun rebuild() {
    stack.removeAllViews()
    questions.clear()
    chips.clear()
    promptLabels.clear()
    finished = false
    val id = sessionId ?: return
    if (positions.isEmpty() || prompts.size != positions.size) return
    val words = try {
      BackupSessionStore.words(id)
    } catch (error: Throwable) {
      onSessionError(mapOf("code" to VaultException.wrap(error).code))
      return
    }
    if (positions.any { it !in words.indices }) {
      onSessionError(mapOf("code" to VaultErrorCode.INVALID_REQUEST.code))
      return
    }
    positions.forEachIndexed { offset, position ->
      val answer = words[position]
      val decoys = words.filter { it != answer }.distinct().shuffled().take(VerifyLayout.CHOICES_PER_POSITION - 1)
      val choices = (decoys + answer).shuffled()
      questions.add(Question(choices, answer))
      stack.addView(
        section(offset, prompts[offset], choices),
        LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
          if (offset > 0) topMargin = context.dp(VerifyLayout.SECTION_SPACING_DP)
        },
      )
    }
    restyle()
    requestLayout()
  }

  private fun section(index: Int, prompt: String, choices: List<String>): LinearLayout {
    val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    val label = TextView(context).apply {
      text = prompt
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      gravity = Gravity.CENTER_VERTICAL
    }
    promptLabels.add(label)
    column.addView(label, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, context.dp(VerifyLayout.PROMPT_HEIGHT_DP)))
    val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
    val buttons = choices.mapIndexed { choiceIndex, word ->
      TextView(context).apply {
        text = word
        gravity = Gravity.CENTER
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        isClickable = true
        isLongClickable = false
        setTextIsSelectable(false)
        contentDescription = word
        tag = "mnemonic-verify-choice-$index-$choiceIndex"
        setOnClickListener { choose(index, choiceIndex) }
        row.addView(
          this,
          LinearLayout.LayoutParams(0, context.dp(VerifyLayout.CHIP_HEIGHT_DP), 1f).apply {
            if (choiceIndex > 0) marginStart = context.dp(8f)
          },
        )
      }
    }
    chips.add(buttons)
    column.addView(row, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
      topMargin = context.dp(VerifyLayout.PROMPT_SPACING_DP)
    })
    return column
  }

  private fun choose(questionIndex: Int, choiceIndex: Int) {
    if (finished) return
    val question = questions.getOrNull(questionIndex) ?: return
    question.selected = choiceIndex
    restyle()
    if (questions.any { it.selected == null }) return
    finished = true
    val passed = questions.all { q -> q.selected?.let { q.choices[it] == q.answer } ?: false }
    onResult(mapOf("passed" to passed))
  }

  private fun restyle() {
    promptLabels.forEach { it.setTextColor(mutedColor) }
    chips.forEachIndexed { questionIndex, buttons ->
      val selected = questions.getOrNull(questionIndex)?.selected
      buttons.forEachIndexed { choiceIndex, button ->
        val isSelected = selected == choiceIndex
        button.background = GradientDrawable().apply {
          setColor(if (isSelected) accentColor else surfaceColor)
          cornerRadius = context.dp(MnemonicLayout.CORNER_RADIUS_DP).toFloat()
        }
        button.setTextColor(if (isSelected) accentTextColor else textColor)
        button.isSelected = isSelected
      }
    }
  }

}
