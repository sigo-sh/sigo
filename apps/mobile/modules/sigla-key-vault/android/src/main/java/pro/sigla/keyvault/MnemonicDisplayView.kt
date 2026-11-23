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

// 助记词展示 view（SIGLA-1483）：凭备份会话 id 从 `BackupSessionStore` 取词，两列编号格；在场期间窗口 FLAG_SECURE。
// 纯 TextView、不可选中、无复制入口——词不进剪贴板、不进 JS。会话无效时发 `onSessionError`。与 iOS MnemonicDisplayView.swift 同形，
// 版式常量与 iOS 一致（JS 按词数算 view 高度）。
internal object MnemonicLayout {
  const val ROW_HEIGHT_DP = 44f
  const val ROW_SPACING_DP = 8f
  const val COLUMN_SPACING_DP = 8f
  const val CORNER_RADIUS_DP = 10f
}

internal fun Context.dp(value: Float): Int =
  TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).toInt()

class MnemonicDisplayView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onSessionError by EventDispatcher()

  var sessionId: String? = null
    set(value) {
      if (field != value) {
        field = value
        render()
      }
    }
  // 换色只重着色、不重取词（取词要过 Rust 且会对过期会话报错）。
  var textColor: Int = Color.BLACK
    set(value) { field = value; restyle() }
  var mutedColor: Int = Color.GRAY
    set(value) { field = value; restyle() }
  var surfaceColor: Int = Color.LTGRAY
    set(value) { field = value; restyle() }

  private class Cell(val box: LinearLayout, val number: TextView, val word: TextView)
  private val cells = mutableListOf<Cell>()

  private val grid = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

  // 子树由 Android 布局系统量排（RN 的 Yoga 只给外框），见 ExpoView.shouldUseAndroidLayout。
  override val shouldUseAndroidLayout: Boolean
    get() = true

  init {
    orientation = VERTICAL
    addView(grid, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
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
    grid.removeAllViews()
    cells.clear()
    val id = sessionId ?: return
    val words = try {
      BackupSessionStore.words(id)
    } catch (error: Throwable) {
      onSessionError(mapOf("code" to VaultException.wrap(error).code))
      return
    }
    val rows = (words.size + 1) / 2
    for (row in 0 until rows) {
      val line = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
      // 先列后行：左列 1…n/2、右列 n/2+1…n，与纸面抄写顺序一致。
      for (column in 0 until 2) {
        val index = column * rows + row
        val cell = if (index < words.size) cell(index + 1, words[index]) else LinearLayout(context)
        line.addView(
          cell,
          LinearLayout.LayoutParams(0, context.dp(MnemonicLayout.ROW_HEIGHT_DP), 1f).apply {
            if (column == 1) marginStart = context.dp(MnemonicLayout.COLUMN_SPACING_DP)
          },
        )
      }
      grid.addView(
        line,
        LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
          if (row > 0) topMargin = context.dp(MnemonicLayout.ROW_SPACING_DP)
        },
      )
    }
    restyle()
    // RN 的布局不会替原生子树触发 measure/layout：走 ExpoView 的 Android 布局（requestLayout 后自动量排）。
    requestLayout()
  }

  private fun cell(number: Int, word: String): LinearLayout {
    val numberView = TextView(context).apply {
      text = number.toString()
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      gravity = Gravity.END
      importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    val wordView = TextView(context).apply {
      text = word
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
      setTextIsSelectable(false)
      isLongClickable = false
      importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    val box = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(context.dp(8f), 0, context.dp(8f), 0)
      // 读屏用户也要能抄下助记词：整格念「序号. 词」。
      contentDescription = "$number. $word"
      addView(numberView, LinearLayout.LayoutParams(context.dp(22f), LayoutParams.WRAP_CONTENT))
      addView(
        wordView,
        LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
          marginStart = context.dp(8f)
        },
      )
    }
    cells.add(Cell(box, numberView, wordView))
    return box
  }

  private fun restyle() {
    for (cell in cells) {
      cell.box.background = GradientDrawable().apply {
        setColor(surfaceColor)
        cornerRadius = context.dp(MnemonicLayout.CORNER_RADIUS_DP).toFloat()
      }
      cell.number.setTextColor(mutedColor)
      cell.word.setTextColor(textColor)
    }
  }
}
