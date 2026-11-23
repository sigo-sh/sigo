package pro.sigla.draweredge

import android.content.Context
import android.content.pm.ApplicationInfo
import android.graphics.Rect
import android.util.Log
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.ViewConfiguration
import android.view.ViewTreeObserver
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.roundToInt

// 全局抽屉的 Android 左边缘手势（SIGLA-2357，ADR-0286 §6 第 1 条；实测结论见
// docs/spikes/mobile-drawer/FINDINGS.md「4. Android 实测」）。事件契约与 iOS 端（ios/DrawerEdgeHostView.swift）相同。
//
// - 宿主 ViewGroup 包住整个 tab 容器（NativeTabs）；二级页是 root-Stack 覆盖层，触摸落在覆盖层上，宿主收不到——
//   覆盖层的左缘右滑天然是系统返回。
// - 分流 = 父容器拦截：ACTION_DOWN 落在左缘 20dp 内（手势导航下还要落在排除带内）开始跟踪；横向右移先过 touchSlop
//   且明显大于纵向就拦截，子 view 收到 ACTION_CANCEL；纵向优先 / 向左就放手。
// - 页内的 Compose pager（react-native-pager-view 9）一旦消费位移就 requestDisallowInterceptTouchEvent(true)；
//   跟踪期间本宿主不吃这面「禁止拦截」旗（照 ReactRootView 的做法只往上传），自己仍能看到后续 MOVE 做判断。
// - 拦截成立时：parent.requestDisallowInterceptTouchEvent(true) 让 RNGH 根 view 取消进行中的 RNGH 手势；
//   子 view 由 ViewGroup 的常规拦截收到 ACTION_CANCEL，RN 的 JS 触摸随之取消（左缘按下的 Pressable 不误触发）。
//   这里刻意不引 `com.facebook.react:react-android` 的 NativeGestureUtil：模块只经 expo-modules-core 拿 RN，
//   显式声明会让 native-dependency-admissions 闸要求登记 RN 本体（没有版本字面量可钉）。
// - 手势导航：setSystemGestureExclusionRects 在左缘中下部开一条 20dp 宽的排除带，带外的左缘仍是系统返回；
//   三键导航没有冲突，整条左缘可用。判别用 systemGestures insets 的左值（三键导航为 0）。
// - 返回键不在这里：ReactActivity 覆写 onBackPressed() 直通 JS，原生 OnBackPressedCallback 轮不到（实测），
//   改由 JS `BackHandler` 处理（screens/navigation/drawer/useCloseDrawerOnBack）。
// - 进度以 Fabric 事件 `onEdgePan` 发出（单位 dp、dp/s，与 iOS 的 pt 对齐），JS 用 Reanimated `useEvent` 在 UI 线程消费。
class DrawerEdgeHostView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onEdgePan by EventDispatcher()

  var edgeEnabled: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      if (!value) abandon()
      updateExclusionRects()
    }

  // 库模块默认不生成 BuildConfig：按宿主 App 是否 debuggable 判
  private val debuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
  private val density = resources.displayMetrics.density
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val edgeWidthPx = EDGE_WIDTH_DP * density

  /** 当前生效的排除带（宿主坐标）；手势导航下 ACTION_DOWN 也只认落在带内的。 */
  private val exclusionBand = Rect()

  // 系统按「设置那一刻」宿主在窗口里的位置算排除区，之后只跟宿主自己的 RenderNode 位移；宿主随主屏平移靠的是
  // 祖先的 transform，跟不到（实测：开合一次抽屉后排除区变空）。故每帧前看一眼窗口位置，变了就重设一次。
  private val windowLocation = IntArray(2)
  private var appliedWindowX = Int.MIN_VALUE
  private val positionWatcher = ViewTreeObserver.OnPreDrawListener {
    if (edgeEnabled) {
      getLocationInWindow(windowLocation)
      if (windowLocation[0] != appliedWindowX) updateExclusionRects()
    }
    true
  }

  private enum class Phase { IDLE, TRACKING, DRAGGING }

  private var phase = Phase.IDLE
  private var downX = 0f
  private var downY = 0f
  private var pointerId = MotionEvent.INVALID_POINTER_ID
  private var velocityTracker: VelocityTracker? = null

  // ── 触摸分流 ─────────────────────────────────────────────────────────

  override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
    track(ev)
    return phase == Phase.DRAGGING
  }

  override fun onTouchEvent(ev: MotionEvent): Boolean {
    // 子树没有 view 消费 ACTION_DOWN 时，后续事件直接落到这里（onInterceptTouchEvent 不再被调）
    if (phase == Phase.IDLE && ev.actionMasked != MotionEvent.ACTION_DOWN) return false
    if (phase != Phase.DRAGGING) {
      track(ev)
      return phase != Phase.IDLE
    }
    addMovement(ev)
    when (ev.actionMasked) {
      MotionEvent.ACTION_MOVE -> emit(STATE_CHANGED, ev)
      MotionEvent.ACTION_UP -> finish(STATE_ENDED, ev)
      MotionEvent.ACTION_CANCEL -> finish(STATE_CANCELLED, ev)
      MotionEvent.ACTION_POINTER_UP -> if (ev.getPointerId(ev.actionIndex) == pointerId) finish(STATE_ENDED, ev)
    }
    return true
  }

  override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
    if (disallowIntercept && phase == Phase.TRACKING) {
      // 页内 pager / ScrollView 想独占：自己还要看后续 MOVE 才能判，旗不落在本宿主，只往上传（同 ReactRootView）
      debugLog("child requestDisallowIntercept while tracking")
      parent?.requestDisallowInterceptTouchEvent(true)
      return
    }
    super.requestDisallowInterceptTouchEvent(disallowIntercept)
  }

  /** IDLE / TRACKING 下的判定；成立即转 DRAGGING 并发 began。 */
  private fun track(ev: MotionEvent) {
    when (ev.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        reset()
        if (!edgeEnabled || !startsInEdge(ev.x, ev.y)) return
        phase = Phase.TRACKING
        downX = ev.rawX
        downY = ev.rawY
        pointerId = ev.getPointerId(0)
        velocityTracker = VelocityTracker.obtain()
        addMovement(ev)
        debugLog("down x=${dp(ev.x)} y=${dp(ev.y)}")
      }
      MotionEvent.ACTION_POINTER_DOWN -> if (phase == Phase.TRACKING) reset() // 多指不算
      MotionEvent.ACTION_MOVE -> {
        if (phase != Phase.TRACKING) return
        val index = ev.findPointerIndex(pointerId)
        if (index < 0) return reset()
        addMovement(ev)
        val dx = screenX(ev, index) - downX
        val dy = screenY(ev, index) - downY
        when {
          dx > touchSlop && dx > abs(dy) * HORIZONTAL_DOMINANCE -> beginDrag(ev)
          abs(dy) > touchSlop && abs(dy) >= dx -> reset() // 纵向优先：让给竖滚
          dx < -touchSlop -> reset() // 向左
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (phase == Phase.TRACKING) reset()
    }
  }

  private fun beginDrag(ev: MotionEvent) {
    phase = Phase.DRAGGING
    debugLog("intercept dx=${dp(ev.rawX - downX)} dy=${dp(ev.rawY - downY)}")
    // 往上：RNGH 根 view 据此取消进行中的 RNGH 手势，祖先也不再抢
    parent?.requestDisallowInterceptTouchEvent(true)
    emit(STATE_BEGAN, ev)
  }

  private fun finish(state: Int, ev: MotionEvent) {
    emit(state, ev)
    reset()
  }

  /** 识别器被关（抽屉已开）时中止进行中的拖动。 */
  private fun abandon() {
    if (phase == Phase.DRAGGING) {
      onEdgePan(mapOf("state" to STATE_CANCELLED, "translationX" to 0.0, "velocityX" to 0.0))
    }
    reset()
  }

  private fun reset() {
    phase = Phase.IDLE
    pointerId = MotionEvent.INVALID_POINTER_ID
    velocityTracker?.recycle()
    velocityTracker = null
  }

  private fun emit(state: Int, ev: MotionEvent) {
    val index = ev.findPointerIndex(pointerId).coerceAtLeast(0)
    val translationX = (screenX(ev, index) - downX) / density
    val tracker = velocityTracker
    val velocityX = if (tracker == null) {
      0f
    } else {
      tracker.computeCurrentVelocity(1000)
      tracker.getXVelocity(pointerId) / density
    }
    if (state != STATE_CHANGED) debugLog("state=$state tx=$translationX vx=$velocityX")
    onEdgePan(
      mapOf(
        "state" to state,
        "translationX" to translationX.toDouble(),
        "velocityX" to velocityX.toDouble(),
      ),
    )
  }

  // 位移与速度一律按屏幕坐标算（同 iOS 的 translation(in: window)）：宿主随主屏一起平移，
  // 局部坐标会把手指位移吃掉一截（实测拖 261dp 只报 74dp）。
  private fun screenX(ev: MotionEvent, index: Int) = ev.getX(index) + (ev.rawX - ev.x)

  private fun screenY(ev: MotionEvent, index: Int) = ev.getY(index) + (ev.rawY - ev.y)

  private fun addMovement(ev: MotionEvent) {
    val tracker = velocityTracker ?: return
    val screen = MotionEvent.obtain(ev)
    screen.offsetLocation(ev.rawX - ev.x, ev.rawY - ev.y)
    tracker.addMovement(screen)
    screen.recycle()
  }

  private fun startsInEdge(x: Float, y: Float): Boolean {
    if (x > edgeWidthPx) return false
    // 三键导航：整条左缘可用；手势导航：只认排除带内（带外的触摸系统会当返回抢走）
    return !isGestureNavigation() || (y >= exclusionBand.top && y <= exclusionBand.bottom)
  }

  /** systemGestures 的左 inset > 0 即左缘有系统返回手势（手势导航）；三键导航为 0。 */
  private fun isGestureNavigation(): Boolean {
    val insets = ViewCompat.getRootWindowInsets(this) ?: return false
    return insets.getInsets(WindowInsetsCompat.Type.systemGestures()).left > 0
  }

  // ── 排除带 ───────────────────────────────────────────────────────────

  // 子树（NativeTabs）由 Yoga 定位：不走 LinearLayout（ExpoView 基类）的测量 / 布局，否则它按 WRAP_CONTENT
  // 把 RN 子 view 重新量成 0、整棵 tab 容器消失（实测）。同 ReactViewGroup 的做法。
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(
      MeasureSpec.getSize(widthMeasureSpec),
      MeasureSpec.getSize(heightMeasureSpec),
    )
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    updateExclusionRects()
  }

  private fun updateExclusionRects() {
    if (height == 0) return
    // 左缘中下部、手指够得着的一段：中心在 60% 高处，高 200dp（系统每边上限，见 FINDINGS），宽 20dp
    val bandHeight = minOf((EXCLUSION_HEIGHT_DP * density).roundToInt(), height)
    val center = (height * EXCLUSION_CENTER_RATIO).roundToInt()
    val top = (center - bandHeight / 2).coerceIn(0, height - bandHeight)
    exclusionBand.set(0, top, edgeWidthPx.roundToInt(), top + bandHeight)
    getLocationInWindow(windowLocation)
    appliedWindowX = windowLocation[0]
    ViewCompat.setSystemGestureExclusionRects(this, if (edgeEnabled) listOf(Rect(exclusionBand)) else emptyList())
    debugLog("exclusion band=${if (edgeEnabled) exclusionBand.toShortString() else "[]"} windowX=$appliedWindowX")
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnPreDrawListener(positionWatcher)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnPreDrawListener(positionWatcher)
    super.onDetachedFromWindow()
  }

  private fun dp(px: Float) = (px / density * 10).roundToInt() / 10f

  private fun debugLog(message: String) {
    if (debuggable) Log.d(TAG, message)
  }

  private companion object {
    const val TAG = "drawer-edge"

    /** ADR-0286 §6 第 1 条：左缘 20dp。 */
    const val EDGE_WIDTH_DP = 20f

    /** 排除带高度：系统每边只认最下面的 200dp（实测见 FINDINGS）。 */
    const val EXCLUSION_HEIGHT_DP = 200f
    const val EXCLUSION_CENTER_RATIO = 0.6f

    /** 「明显大于纵向」：横向位移至少是纵向的这么多倍才拦截。 */
    const val HORIZONTAL_DOMINANCE = 1.5f

    // 与 iOS 端同一套状态码：1 began · 2 changed · 3 ended · 4 cancelled
    const val STATE_BEGAN = 1
    const val STATE_CHANGED = 2
    const val STATE_ENDED = 3
    const val STATE_CANCELLED = 4
  }
}
