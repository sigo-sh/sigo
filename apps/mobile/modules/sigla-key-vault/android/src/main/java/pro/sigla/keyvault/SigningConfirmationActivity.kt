package pro.sigla.keyvault

import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewOutlineProvider
import android.view.WindowInsets
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import java.util.UUID
import javax.crypto.Cipher
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

// 原生 WYSIWYS 确认面（SIGLA-1503，父票 SIGLA-1492 决策 1 / 9 / 16；与 iOS SigningConfirmationWindow.swift 同契约）：
// 确认档整批签名的唯一放行口。
// - 独立 Activity（不是 RN 视图树里的 view）：RN 的 Modal / Alert / 视图都挂在 MainActivity 的窗口上，在本窗口之下。
// - FLAG_SECURE：截屏 / 录屏 / 投屏 / 最近任务缩略图得到黑图。
// - 防覆盖（tapjacking）：根视图 `filterTouchesWhenObscured`（被别的窗口整体盖住时丢弃触摸）+ 确认键另拒「部分遮挡」
//   （API 29+ `FLAG_WINDOW_IS_PARTIALLY_OBSCURED`）+ API 31+ `setHideOverlayWindows(true)`（其他 App 的悬浮窗在本窗口
//   在场期间被系统隐藏）。
// - 内容只来自 `ConfirmationContent`（Rust preview × 编译期文案）；Intent 里只有一个一次性 token。通用样式（ADR-0250）先显示
//   意图摘要：问句标题 / 主数额 / 流向 / 目的地址 / 能·不能·期限 / 警示 / 批次步骤，原始字段全部收在默认折叠的「Signature details」里；
//   电脑发来的请求多一张标「Reported by the computer」的发起方卡。配对登录批（ADR-0208 §3）换配对样式一屏，账户 / 范围由 Rust 摘要推出。
// - 按钮：主操作全宽在上，Cancel（ghost）在下；防误触等待期在主按钮底部用进度条示意；认证进行中 Cancel 置灰。
// - 系统字号 / 显示大小 / 深浅色在窗口开着时变化：不重建 Activity（会丢请求），原地重建版式。
// - 确认按钮出现 1 s 后才可点（每次回到前台 / 重新拿到窗口焦点都重新计时），防止上一屏的点按落进来。
// - user presence 由这个 view 发起：点确认 ⇒ BiometricPrompt + CryptoObject(cipher)，把认证过的 cipher 交回调用方解包 key。
// - 呈现不了（无前台 Activity / 起不来 / 已有一个在亮 / 被系统销毁）⇒ 抛错，失败关闭，无任何回落。
internal object SigningConfirmation {
  /** Activity 必须在这个时间内起来并认领请求，否则按呈现失败收尾（后台启动被系统拦下时不会有任何回调）。 */
  private const val LAUNCH_TIMEOUT_MS = 5_000L
  const val EXTRA_TOKEN = "pro.sigla.keyvault.signing-confirmation"

  class Request(val content: ConfirmationContent, val cipher: Cipher) {
    val attached = CompletableDeferred<Unit>()
    val result = CompletableDeferred<Cipher>()
    /** 认领请求的 Activity（只在主线程读写）：调用方放弃等待时据此收回确认面。 */
    var activity: SigningConfirmationActivity? = null
  }

  private var pending: Pair<String, Request>? = null

  /**
   * 呈现确认面并挂起，直到用户确认且通过 user presence（返回认证过的 cipher）或取消 / 认证失败（抛错）。
   * 同一时刻只允许一个确认面（第二个 ⇒ `ConfirmationBusy`）。
   */
  suspend fun confirm(host: Activity, content: ConfirmationContent, cipher: Cipher): Cipher {
    val token = UUID.randomUUID().toString()
    val request = Request(content, cipher)
    synchronized(this) {
      if (pending != null) {
        throw VaultException(VaultErrorCode.INVALID_REQUEST, "another signing confirmation is in progress", "ConfirmationBusy")
      }
      pending = token to request
    }
    try {
      withContext(Dispatchers.Main) {
        try {
          host.startActivity(Intent(host, SigningConfirmationActivity::class.java).putExtra(EXTRA_TOKEN, token))
          @Suppress("DEPRECATION")
          host.overridePendingTransition(0, 0)
        } catch (error: RuntimeException) {
          throw unavailable("signing confirmation could not be started")
        }
      }
      withTimeoutOrNull(LAUNCH_TIMEOUT_MS) { request.attached.await() }
        ?: throw unavailable("signing confirmation did not appear")
      return request.result.await()
    } finally {
      synchronized(this) { if (pending?.first == token) pending = null }
      // 协程被取消（JS 放弃等待 / 模块销毁）或任何异常：确认面不得独自留在屏上
      withContext(Dispatchers.Main + NonCancellable) { request.activity?.dismiss() }
    }
  }

  /** Activity 起来时凭 token 认领请求；token 不对 / 已被认领 / 已收尾 ⇒ null（Activity 自行退出）。只在主线程调用。 */
  fun attach(token: String?, activity: SigningConfirmationActivity): Request? {
    val request = synchronized(this) { pending?.takeIf { it.first == token }?.second } ?: return null
    if (request.activity != null || request.result.isCompleted) return null
    request.activity = activity
    request.attached.complete(Unit)
    return request
  }

  fun unavailable(message: String) = VaultException(VaultErrorCode.INTERNAL, message, "ConfirmationUnavailable")
}

class SigningConfirmationActivity : Activity() {
  private companion object {
    /** 确认按钮出现后多久才可点。 */
    const val ARM_DELAY_MS = 1_000L
    /** 与 Rust `PREPARED_BATCH_TTL_MS`（5 min）同值：到点句柄已签不出，确认面自行收回。 */
    const val LIFETIME_MS = 5 * 60 * 1_000L
  }

  private var request: SigningConfirmation.Request? = null
  private val handler = Handler(Looper.getMainLooper())
  private val scope: CoroutineScope = MainScope()
  private lateinit var confirmButton: Button
  private lateinit var cancelButton: Button
  /** 防误触进度条：主按钮底部 3dp，宽度在 `ARM_DELAY_MS` 内线性涨满。 */
  private var armFill: View? = null
  private var countdownLabel: TextView? = null
  private var detailsOpen = false
  private val shownAt = SystemClock.elapsedRealtime()
  private var authenticating = false
  private val arm = Runnable {
    if (!authenticating && request != null) {
      setConfirmEnabled(true)
      armFill?.alpha = 0f
    }
  }
  private val tick = object : Runnable {
    override fun run() {
      updateCountdown()
      handler.postDelayed(this, 1_000L)
    }
  }
  private val expire = Runnable {
    complete(Result.failure(VaultException(VaultErrorCode.INVALID_REQUEST, "prepared batch expired", "BatchExpired")))
  }
  private var backCallback: OnBackInvokedCallback? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    // 先于任何内容上屏：第一帧就受保护
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) window.setHideOverlayWindows(true)
    super.onCreate(savedInstanceState)
    val claimed = SigningConfirmation.attach(intent.getStringExtra(SigningConfirmation.EXTRA_TOKEN), this)
    if (claimed == null) {
      finishWithoutAnimation()
      return
    }
    request = claimed
    setContentView(buildLayout(claimed.content))
    handler.postDelayed(expire, LIFETIME_MS)
    handler.post(tick)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val callback = OnBackInvokedCallback { cancel() }
      onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback)
      backCallback = callback
    }
  }

  @Deprecated("API 33+ 走 OnBackInvokedCallback")
  override fun onBackPressed() = cancel()

  override fun onResume() {
    super.onResume()
    rearm()
  }

  override fun onPause() {
    super.onPause()
    disarm()
  }

  /** 失去窗口焦点（通知栏下拉、系统对话框盖上来）即锁确认键；拿回焦点重新计时。 */
  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) rearm() else disarm()
  }

  override fun onDestroy() {
    // 被系统收走（不保留活动 / 任务被移除）而用户没给出结论：按呈现失败收尾，调用方不会挂到 TTL
    complete(Result.failure(SigningConfirmation.unavailable("signing confirmation was destroyed")))
    handler.removeCallbacksAndMessages(null)
    scope.cancel()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      backCallback?.let { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) }
    }
    super.onDestroy()
  }

  /** 调用方放弃等待（协程取消 / 已出错）时收回确认面：若还没给出结论，按取消收尾后关窗；调用方已不再读这个结果。 */
  internal fun dismiss() {
    complete(Result.failure(VaultException(VaultErrorCode.USER_CANCELED, "signing confirmation dismissed")))
  }

  private fun rearm() {
    disarm()
    if (!authenticating && request != null) {
      handler.postDelayed(arm, ARM_DELAY_MS)
      armFill?.apply {
        alpha = 1f
        animate().scaleX(1f).setDuration(ARM_DELAY_MS).setInterpolator(LinearInterpolator()).start()
      }
    }
  }

  private fun disarm() {
    handler.removeCallbacks(arm)
    // 归零：回到前台重新计时时进度条从头走
    armFill?.apply {
      animate().cancel()
      scaleX = 0f
    }
    if (::confirmButton.isInitialized) setConfirmEnabled(false)
  }

  /**
   * 窗口开着时系统字号 / 显示大小 / 深浅色变了：版式（字号 / 间距 / 轴向）全是构建期按当前度量定的，原地重建一遍才不会截断或残留。
   * 请求与按钮状态保留（认证中仍置灰）；非认证中重新计 1 s 防误触。详情折叠态保留。
   */
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    val current = request ?: return
    handler.removeCallbacks(arm)
    setContentView(buildLayout(current.content))
    if (authenticating) {
      setConfirmEnabled(false)
      setCancelEnabled(false)
    } else if (window.decorView.hasWindowFocus()) {
      rearm()
    }
    // 窗口没焦点时不重新计时：等 onWindowFocusChanged(true) 再 arm，不绕过失焦锁
    // 重建发生在配置回调里，不立刻布局会沿用旧字号时的尺寸
    window.decorView.requestLayout()
  }

  private fun updateCountdown() {
    val remaining = maxOf(0L, (LIFETIME_MS - (SystemClock.elapsedRealtime() - shownAt) + 999L) / 1_000L)
    countdownLabel?.text = "%d:%02d".format(remaining / 60, remaining % 60)
  }

  private fun setConfirmEnabled(enabled: Boolean) {
    confirmButton.isEnabled = enabled
    confirmButton.alpha = if (enabled) 1f else 0.4f
  }

  private fun setCancelEnabled(enabled: Boolean) {
    cancelButton.isEnabled = enabled
    cancelButton.alpha = if (enabled) 1f else 0.4f
  }

  private fun cancel() {
    if (authenticating) return
    complete(Result.failure(VaultException(VaultErrorCode.USER_CANCELED, "user canceled signing")))
  }

  private fun confirmTapped() {
    val current = request ?: return
    if (!confirmButton.isEnabled || authenticating) return
    authenticating = true
    disarm()
    armFill?.alpha = 0f
    setCancelEnabled(false)
    // 一次确认只换一次认证尝试：系统面板内可重试比对，面板以错误 / 取消结束即整次收尾
    scope.launch {
      val outcome = try {
        Result.success(BiometricGate.authenticate(this@SigningConfirmationActivity, current.cipher, current.content.presenceReason))
      } catch (cancelled: CancellationException) {
        // 确认面已收尾（onDestroy 取消了 scope）：结果已定，不再回填
        throw cancelled
      } catch (error: Throwable) {
        // BiometricPrompt 可能同步抛 IllegalArgument / IllegalState / Security：一律映射成码表，不让它打崩进程
        Result.failure(VaultException.wrap(error))
      }
      complete(outcome)
    }
  }

  private fun complete(outcome: Result<Cipher>) {
    val current = request ?: return
    request = null
    handler.removeCallbacksAndMessages(null)
    outcome.fold({ current.result.complete(it) }, { current.result.completeExceptionally(it) })
    if (!isFinishing) finishWithoutAnimation()
  }

  private fun finishWithoutAnimation() {
    finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }

  // ───────── 布局 ─────────

  private val night get() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
  private val backgroundColor get() = if (night) Color.rgb(0x10, 0x10, 0x12) else Color.WHITE
  private val primaryText get() = if (night) Color.rgb(0xF2, 0xF2, 0xF5) else Color.rgb(0x11, 0x11, 0x14)
  private val secondaryText get() = if (night) Color.rgb(0xA0, 0xA0, 0xA8) else Color.rgb(0x5F, 0x5F, 0x68)
  private val warningColor get() = if (night) Color.rgb(0xFF, 0x6B, 0x60) else Color.rgb(0xD0, 0x24, 0x1A)
  /** 主按钮底 / 字：design-tokens 的 primary / primary-foreground（mobile 两档；Sigla 无品牌主色，ADR-0118）。 */
  private val accentColor get() = if (night) Color.rgb(0xF2, 0xF2, 0xF2) else Color.rgb(0x1F, 0x1F, 0x1F)
  private val accentOnColor get() = if (night) Color.rgb(0x0F, 0x0F, 0x14) else Color.WHITE
  /** danger 主按钮：design-tokens 的 short-wash 底（rgba(246,70,93,0.2)，两档同值）+ short 字（暗 #f6465d / 亮 #d62144），同设计稿 MobileButton danger。 */
  private val dangerFill get() = Color.argb(0x33, 0xF6, 0x46, 0x5D)
  private val dangerText get() = if (night) Color.rgb(0xF6, 0x46, 0x5D) else Color.rgb(0xD6, 0x21, 0x44)
  private val cautionColor get() = if (night) Color.rgb(0xFF, 0xB0, 0x40) else Color.rgb(0xB2, 0x5E, 0x00)
  private val positiveColor get() = if (night) Color.rgb(0x3F, 0xD0, 0x7A) else Color.rgb(0x1A, 0x8A, 0x45)
  private val tertiaryText get() = if (night) Color.rgb(0x74, 0x74, 0x7C) else Color.rgb(0x8E, 0x8E, 0x96)
  private val dividerColor get() = if (night) Color.rgb(0x38, 0x38, 0x3E) else Color.rgb(0xDD, 0xDD, 0xE2)
  private val surfaceColor get() = if (night) Color.rgb(0x26, 0x26, 0x2B) else Color.rgb(0xEF, 0xEF, 0xF3)

  private fun withAlpha(color: Int, alpha: Int) = Color.argb(alpha, Color.red(color), Color.green(color), Color.blue(color))

  /** 系统字号放大到辅助功能档：横排的「标签 + 值」改上下排，不挤截断。 */
  private val largeText get() = resources.configuration.fontScale >= 1.3f

  private fun dp(value: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  private fun buildLayout(content: ConfirmationContent): View {
    val body = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(20), dp(16), dp(20), dp(16))
    }
    val title = text(content.title, 22f, bold = true).apply { tag = "signing-confirmation-title" }
    val pairing = content.pairing
    val intent = content.intent
    when {
      pairing != null -> {
        body.addView(title, spaced(0))
        addPairing(body, content, pairing)
      }
      intent != null -> addIntent(body, content, intent, title)
    }

    val scroll = ScrollView(this).apply { addView(body) }
    val danger = intent?.risk == IntentSummary.Risk.GRANT_OR_IRREVERSIBLE
    cancelButton = button(content.cancel).apply {
      tag = "signing-cancel"
      setOnClickListener { cancel() }
    }
    confirmButton = ObscuredTouchRejectingButton(this).apply {
      styleButton(this, content.confirm, fill = if (danger) dangerFill else accentColor, textColor = if (danger) dangerText else accentOnColor, bold = true)
      tag = "signing-confirm"
      setOnClickListener { confirmTapped() }
    }
    // 主按钮在上、全宽；进度条画在按钮底边（按钮是胶囊，裁到圆角里）
    val fill = View(this).apply {
      // 进度条取按钮字色的 85%：任何底色上都可见
      setBackgroundColor((if (danger) dangerText else accentOnColor) and 0x00FFFFFF or (0xD9 shl 24))
      pivotX = 0f
      scaleX = 0f
      isClickable = false
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    armFill = fill
    val confirmHost = FrameLayout(this).apply {
      clipToOutline = true
      outlineProvider = object : ViewOutlineProvider() {
        override fun getOutline(view: View, outline: android.graphics.Outline) {
          outline.setRoundRect(0, 0, view.width, view.height, dp(25).toFloat())
        }
      }
      addView(confirmButton, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
      addView(fill, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, dp(3), Gravity.BOTTOM or Gravity.START))
    }
    setConfirmEnabled(false)
    val buttons = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(20), dp(8), dp(20), dp(12))
      addView(confirmHost, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
      addView(cancelButton, spaced(6))
    }

    return LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(backgroundColor)
      // 被别的窗口盖住时整棵树丢弃触摸（ViewGroup 自己先过 onFilterTouchEventForSecurity）
      filterTouchesWhenObscured = true
      // 内容放不下时让滚动区收缩（权重 1），按钮区永远整块在屏内（大字号下也不被挤出）
      addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
      addView(buttons, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
      // targetSdk 35 强制 edge-to-edge：按系统栏 inset 让开，内容不钻进状态栏 / 手势条下面
      setOnApplyWindowInsetsListener { view, insets ->
        val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
        insets
      }
    }
  }

  // ───────── 通用意图样式（ADR-0250） ─────────

  private fun addIntent(body: LinearLayout, content: ConfirmationContent, intent: IntentScreen, title: TextView) {
    val danger = intent.risk == IntentSummary.Risk.GRANT_OR_IRREVERSIBLE
    body.addView(vaultHeader(intent), spaced(0))

    // 意图区：图标底（danger 红底）→ 问句标题 → 主数额 → 流向
    val hero = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
    }
    val badge = FrameLayout(this).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(if (danger) withAlpha(warningColor, 0x24) else surfaceColor)
      }
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      addView(
        text(glyph(intent.intent), 22f, bold = true, color = if (danger) warningColor else primaryText).apply { gravity = Gravity.CENTER },
        FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER),
      )
    }
    hero.addView(badge, LinearLayout.LayoutParams(dp(52), dp(52)))
    title.gravity = Gravity.CENTER
    hero.addView(title, spaced(10))
    intent.amount?.let { amount ->
      val value = text(amount.value, 34f, bold = true).apply { tag = "signing-intent-amount" }
      val unit = text(amount.unit, 20f, bold = true, color = secondaryText).apply { tag = "signing-intent-unit" }
      val row = LinearLayout(this).apply {
        gravity = Gravity.CENTER_HORIZONTAL
        if (largeText) {
          orientation = LinearLayout.VERTICAL
          unit.gravity = Gravity.CENTER
          value.gravity = Gravity.CENTER
          addView(value, spaced(0))
          addView(unit, spaced(0))
        } else {
          orientation = LinearLayout.HORIZONTAL
          addView(value, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
          addView(unit, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(6) })
        }
      }
      hero.addView(row, spaced(10))
    }
    intent.flow?.let { flow ->
      val pill = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        tag = "signing-intent-flow"
        setPadding(dp(12), dp(6), dp(12), dp(6))
        background = GradientDrawable().apply {
          cornerRadius = dp(14).toFloat()
          setColor(surfaceColor)
        }
        addView(text(flow.from, 13f, bold = true))
        addView(text("›", 15f, color = tertiaryText), LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          marginStart = dp(8)
          marginEnd = dp(8)
        })
        addView(text(flow.to, 13f, bold = true))
      }
      hero.addView(pill, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })
    }
    body.addView(hero, spaced(20))

    intent.requester?.let { requester ->
      val card = card()
      card.addView(section(
        text(requester.computer, 17f, bold = true).apply { tag = "signing-requester-computer" },
        text(requester.location, 14f, color = if (requester.locationIsWarning) cautionColor else secondaryText)
          .apply { tag = "signing-requester-location" },
        text(requester.reportedBy, 12f, color = tertiaryText).apply { tag = "signing-requester-reported" },
      ))
      body.addView(card, spaced(16))
    }

    intent.destination?.let { destination ->
      val address = text("", 17f, monospace = true).apply { tag = "signing-intent-destination" }
      // 组间是空格，按组换行；首末组加重
      val spans = SpannableStringBuilder()
      destination.groups.forEachIndexed { index, group ->
        val strong = index == 0 || index == destination.groups.size - 1
        val start = spans.length
        spans.append(group)
        spans.setSpan(ForegroundColorSpan(if (strong) primaryText else secondaryText), start, spans.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        if (strong) spans.setSpan(StyleSpan(Typeface.BOLD), start, spans.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        if (index < destination.groups.size - 1) spans.append(' ')
      }
      address.text = spans
      address.contentDescription = destination.groups.joinToString(" ")
      val card = card(border = if (danger) withAlpha(warningColor, 0x66) else null)
      card.addView(section(text(destination.label, 12f, color = secondaryText), address, gap = 8))
      body.addView(card, spaced(16))
    }

    if (intent.facts.isNotEmpty()) {
      val card = card()
      intent.facts.forEachIndexed { index, fact ->
        val key = text(fact.label, 14f, color = secondaryText)
        val value = text(fact.value, 15f, bold = true).apply { tag = "signing-intent-fact-$index" }
        val row = LinearLayout(this).apply {
          if (largeText) {
            orientation = LinearLayout.VERTICAL
            addView(key, spaced(0))
            addView(value, spaced(2))
          } else {
            orientation = LinearLayout.HORIZONTAL
            value.gravity = Gravity.END
            addView(key, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            addView(value, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) })
          }
        }
        card.addView(section(row))
      }
      body.addView(card, spaced(16))
    }

    if (intent.scope.isNotEmpty()) addScope(body, intent.scope, "signing-intent-scope", spaced(16))

    intent.warning?.let { warning ->
      val tint = if (warning.isDanger) warningColor else cautionColor
      val callout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(14), dp(12), dp(14), dp(12))
        background = GradientDrawable().apply {
          cornerRadius = dp(12).toFloat()
          setColor(withAlpha(tint, 0x1F))
        }
        addView(text(warning.title, 14f, bold = true, color = tint).apply { tag = "signing-intent-warning" })
        warning.body?.let {
          addView(text(it, 13f, color = secondaryText).apply { tag = "signing-intent-warning-body" }, spaced(2))
        }
      }
      body.addView(callout, spaced(16))
    }

    intent.batch?.let { batch ->
      val header = LinearLayout(this).apply {
        orientation = if (largeText) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
        addView(text(batch.title, 13f, bold = true, color = secondaryText))
        addView(
          text(batch.count, 13f, bold = true, color = secondaryText).apply { tag = "signing-batch-count" },
          LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginStart = if (largeText) 0 else dp(6) },
        )
        if (!largeText) addView(View(this@SigningConfirmationActivity), LinearLayout.LayoutParams(0, 0, 1f))
        addView(text(batch.caption, 13f, color = secondaryText))
      }
      val steps = card()
      batch.steps.forEachIndexed { index, step ->
        val number = text((index + 1).toString(), 12f, bold = true).apply {
          gravity = Gravity.CENTER
          background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(surfaceColor)
          }
          minWidth = dp(22)
          minHeight = dp(22)
        }
        steps.addView(section(
          LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(number, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            addView(
              text(step, 14f).apply { tag = "signing-batch-step-$index" },
              LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) },
            )
          },
        ))
        if (index < batch.steps.size - 1) steps.addView(divider())
      }
      val wrapper = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        addView(header, spaced(0))
        addView(steps, spaced(8))
      }
      body.addView(wrapper, spaced(16))
    }

    addDetails(body, content, intent.detailsTitle, "signing-intent-details")
  }

  /** 金库标识 + 本批剩余有效时间（与 Rust `PREPARED_BATCH_TTL_MS` 同值，到点确认面自行收回）。 */
  private fun vaultHeader(intent: IntentScreen): View {
    val name = text(intent.vaultName, 12f, bold = true, color = secondaryText).apply { tag = "signing-vault-name" }
    val expires = text(intent.expiresIn, 12f, color = tertiaryText)
    // 等宽数字（tnum）而不是等宽字体：不然 `4:59` 的冒号两侧被撑出大缝
    val countdown = text("", 12f, color = tertiaryText).apply {
      tag = "signing-expires-in"
      fontFeatureSettings = "tnum"
    }
    countdownLabel = countdown
    updateCountdown()
    return LinearLayout(this).apply {
      gravity = Gravity.CENTER_VERTICAL
      if (largeText) {
        orientation = LinearLayout.VERTICAL
        addView(name)
        addView(expires)
        addView(countdown)
      } else {
        orientation = LinearLayout.HORIZONTAL
        addView(name, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        addView(expires)
        addView(countdown, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(6) })
      }
    }
  }

  /** 意图图标：纯字形（Android 没有 SF Symbols，也不引图标库）。 */
  private fun glyph(intent: IntentSummary.Intent) = when (intent) {
    IntentSummary.Intent.SIGN_IN -> "→"
    IntentSummary.Intent.CREATE_ACCOUNT_AND_SIGN_IN -> "+"
    IntentSummary.Intent.ENABLE_TRADING -> "↗"
    IntentSummary.Intent.AUTHORIZE_DEVICE_AGENT, IntentSummary.Intent.LINK_STAKING_ACCOUNT -> "!"
    IntentSummary.Intent.AUTHORIZE_BOT, IntentSummary.Intent.REVOKE_BOT -> "✦"
    IntentSummary.Intent.REMOVE_AGENT -> "×"
    IntentSummary.Intent.APPROVE_BUILDER_FEE -> "%"
    IntentSummary.Intent.WITHDRAW_USDC, IntentSummary.Intent.WITHDRAW_USDC_CCTP,
    IntentSummary.Intent.SEND_SPOT_TOKEN, IntentSummary.Intent.SEND_ASSET,
    -> "↑"
    IntentSummary.Intent.TRANSFER_TO_OWN_HYPER_EVM, IntentSummary.Intent.TRANSFER_BETWEEN_PERPS_AND_SPOT -> "⇄"
    IntentSummary.Intent.STAKING_DEPOSIT, IntentSummary.Intent.STAKING_WITHDRAW,
    IntentSummary.Intent.DELEGATE, IntentSummary.Intent.UNDELEGATE,
    -> "≡"
    IntentSummary.Intent.CHANGE_ACCOUNT_MODE -> "⋯"
    IntentSummary.Intent.DEPOSIT_USDC -> "↓"
    IntentSummary.Intent.APPROVE_USDC_FOR_CORE_DEPOSIT -> "✓"
    IntentSummary.Intent.DEPOSIT_USDC_TO_CORE, IntentSummary.Intent.MOVE_HYPE_TO_CORE -> "→"
  }

  private fun addPairing(body: LinearLayout, content: ConfirmationContent, pairing: PairingConfirmation) {
    // 电脑卡（非签名上下文）+ 账户行（Rust 地址）+ 顶替行
    val request = card()
    request.addView(section(
      text(pairing.computer, 17f, bold = true).apply { tag = "signing-pairing-computer" },
      text(pairing.location, 14f, color = if (pairing.locationIsWarning) cautionColor else secondaryText)
        .apply { tag = "signing-pairing-location" },
      pairing.checkComputer?.let { text(it, 13f, bold = true, color = cautionColor).apply { tag = "signing-pairing-check-computer" } },
      text(pairing.reportedBy, 12f, color = tertiaryText),
    ))
    request.addView(divider())
    // 账户名（本机标签）与地址（Rust）分两行，不混排
    request.addView(section(
      text(pairing.accountLabel, 12f, color = secondaryText),
      pairing.accountName?.let { text(it, 15f, bold = true).apply { tag = "signing-pairing-account-name" } },
      text(pairing.accountAddress, 13f, color = secondaryText, monospace = true).apply { tag = "signing-pairing-account" },
    ))
    pairing.replacement?.let { replacement ->
      request.addView(divider())
      request.addView(section(
        text(replacement.label, 12f, bold = true, color = cautionColor),
        text(replacement.computer, 15f, bold = true).apply { tag = "signing-pairing-replaced" },
        text(replacement.reason, 12f, color = secondaryText),
      ))
    }
    body.addView(request, spaced(20))

    // 范围卡（Rust 摘要推出）
    addScope(body, pairing.scope, "signing-pairing-scope", spaced(16))
    addDetails(body, content, pairing.detailsTitle, "signing-pairing-details")
  }

  /** 范围卡：每行一个符号（允许 / 不允许 / 期限）+ 文案。 */
  private fun addScope(body: LinearLayout, scopeLines: List<PairingScopeLine>, tagPrefix: String, params: LinearLayout.LayoutParams) {
    val scope = card()
    val lines = scopeLines.mapIndexed { index, line ->
      val (mark, color) = when (line.kind) {
        PairingScopeLine.Kind.ALLOWED -> "✓" to positiveColor
        PairingScopeLine.Kind.DENIED -> "✕" to warningColor
        PairingScopeLine.Kind.DURATION -> "◷" to secondaryText
      }
      LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(text(mark, 15f, bold = true, color = color), LinearLayout.LayoutParams(dp(24), LinearLayout.LayoutParams.WRAP_CONTENT))
        addView(text(line.text, 14f).apply { tag = "$tagPrefix-$index" }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
      }
    }
    scope.addView(section(*lines.toTypedArray(), gap = 10))
    body.addView(scope, params)
  }

  /** 签名详情：默认折叠，点标题行展开全部步骤的签名字段（原地重建时保留展开态）。 */
  private fun addDetails(body: LinearLayout, content: ConfirmationContent, detailsTitle: String, toggleTag: String) {
    val details = card()
    val steps = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(14), 0, dp(14), dp(14))
      visibility = if (detailsOpen) View.VISIBLE else View.GONE
    }
    content.steps.forEachIndexed { index, step -> addStep(steps, content, step, index) }
    val chevron = text(if (detailsOpen) "⌄" else "›", 18f, color = tertiaryText)
    val toggle = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(14), dp(12), dp(14), dp(12))
      tag = toggleTag
      isClickable = true
      contentDescription = detailsTitle
      // 读屏按按钮念，并报展开 / 收起态（系统本地化）
      accessibilityDelegate = object : View.AccessibilityDelegate() {
        override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
          super.onInitializeAccessibilityNodeInfo(host, info)
          info.className = Button::class.java.name
          info.addAction(
            if (steps.visibility == View.VISIBLE) AccessibilityNodeInfo.AccessibilityAction.ACTION_COLLAPSE
            else AccessibilityNodeInfo.AccessibilityAction.ACTION_EXPAND,
          )
        }
      }
      addView(text(detailsTitle, 14f, bold = true), LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
      addView(chevron)
      setOnClickListener {
        detailsOpen = steps.visibility != View.VISIBLE
        steps.visibility = if (detailsOpen) View.VISIBLE else View.GONE
        chevron.text = if (detailsOpen) "⌄" else "›"
      }
    }
    details.addView(toggle)
    details.addView(steps)
    body.addView(details, spaced(16))
  }

  private fun card(border: Int? = null) = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    background = GradientDrawable().apply {
      cornerRadius = dp(12).toFloat()
      setColor(surfaceColor)
      if (border != null) setStroke(dp(1), border)
    }
    clipToOutline = true
  }

  private fun section(vararg views: View?, gap: Int = 2) = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    setPadding(dp(14), dp(12), dp(14), dp(12))
    views.filterNotNull().forEachIndexed { index, view -> addView(view, spaced(if (index == 0) 0 else gap)) }
  }

  private fun divider() = View(this).apply {
    setBackgroundColor(dividerColor)
    layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, maxOf(1, dp(1) / 2))
  }

  private fun addStep(body: LinearLayout, content: ConfirmationContent, step: ConfirmationStep, index: Int) {
    val heading =
      if (content.steps.size > 1) "${content.stepLabel} ${index + 1} / ${content.steps.size} · ${step.title}" else step.title
    body.addView(text(heading, 17f, bold = true).apply { tag = "signing-step-$index-title" }, spaced(if (index == 0) 12 else 20))
    for (message in step.warnings) {
      body.addView(text(message, 15f, bold = true, color = warningColor).apply { tag = "signing-step-$index-warning" }, spaced(12))
    }
    for (row in step.rows) {
      body.addView(text(row.label, 13f, color = secondaryText), spaced(12))
      body.addView(
        text(row.value, 16f, monospace = row.monospaced).apply { tag = "signing-step-$index-field-${row.field}" },
        spaced(2),
      )
      row.caption?.let { caption ->
        body.addView(
          text(caption, 13f, bold = row.captionIsWarning, color = if (row.captionIsWarning) warningColor else secondaryText)
            .apply { tag = "signing-step-$index-caption-${row.field}" },
          spaced(2),
        )
      }
    }
  }

  private fun spaced(top: Int) = LinearLayout.LayoutParams(
    LinearLayout.LayoutParams.MATCH_PARENT,
    LinearLayout.LayoutParams.WRAP_CONTENT,
  ).apply { topMargin = dp(top) }

  private fun text(value: String, sizeSp: Float, bold: Boolean = false, color: Int = primaryText, monospace: Boolean = false) =
    TextView(this).apply {
      text = value
      setTextColor(color)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
      // 地址按组折行（组间是空格，TextView 默认在空格处断行），不在组中间断开
      typeface = Typeface.create(if (monospace) Typeface.MONOSPACE else Typeface.DEFAULT, if (bold) Typeface.BOLD else Typeface.NORMAL)
    }

  /** Cancel：ghost（无底色），在主按钮下方。 */
  private fun button(label: String) = Button(this).apply { styleButton(this, label, fill = null, textColor = primaryText, bold = false) }

  /** 主按钮：全宽胶囊，字号随系统，放大后可折行不截断；`fill == null` 为 ghost。 */
  private fun styleButton(button: Button, label: String, fill: Int?, textColor: Int, bold: Boolean) {
    button.text = label
    button.isAllCaps = false
    button.gravity = Gravity.CENTER
    button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
    button.typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
    button.setTextColor(textColor)
    button.minHeight = dp(50)
    button.minimumHeight = dp(50)
    button.setPadding(dp(20), dp(12), dp(20), dp(12))
    button.background = GradientDrawable().apply {
      cornerRadius = dp(25).toFloat()
      if (fill != null) setColor(fill) else setColor(Color.TRANSPARENT)
    }
    button.stateListAnimator = null
  }
}

/**
 * 确认键：根视图的 `filterTouchesWhenObscured` 只拦「触点被整体盖住」（`FLAG_WINDOW_IS_OBSCURED`）；
 * 半透明 / 局部覆盖窗口在触点之外时系统只置 `FLAG_WINDOW_IS_PARTIALLY_OBSCURED`（API 29+），这里一并丢弃。
 */
private class ObscuredTouchRejectingButton(context: android.content.Context) : Button(context) {
  override fun onFilterTouchEventForSecurity(event: MotionEvent): Boolean {
    if (event.flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED != 0) return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
      event.flags and MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED != 0
    ) {
      return false
    }
    return super.onFilterTouchEventForSecurity(event)
  }
}
