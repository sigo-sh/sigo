/* eslint-disable no-restricted-syntax -- dev 诊断：性能监控器只在 devtools 手动调用，console 输出的中文提示
   不是用户可见 UI 文案（ADR-0059 允许 dev 诊断中文）。 */
// 性能监控器挂在 window 上的调试入口
declare global {
  interface Window {
    __clearPerfData?: () => void;
    __exportPerfData?: () => unknown;
    __perfData?: unknown;
    __perfMonitorRunning?: boolean;
    __stopPerfMonitor?: () => PerfMonitorData;
  }
}

type PerfSample = {
  cpuPercent: number | null;
  domCount: number;
  fps: number | null;
  listenerCount: number;
  longTaskCount: number;
  longTaskMaxMs: number;
  longTaskTotalMs: number;
  memoryMB: number;
  time: number;
  visible: boolean;
};

type PerfMonitorData = {
  background: PerfSample[];
  foreground: PerfSample[];
};

type LongTaskSample = {
  duration: number;
  time: number;
};

type PerformanceWithMemory = Performance & {
  memory?: {
    usedJSHeapSize?: number;
  };
};

/**
 * 🚀 综合性能监控器 - 区分前后台分别测试不同的数据
 *
 * 监控指标：
 * - 内存使用量 (MB)
 * - FPS 帧率 (仅前台可测量)
 * - CPU 占用估算 (仅前台可测量)
 * - DOM 节点数量
 * - 事件监听器数量
 * - Long Tasks 统计（次数、总时长、最大时长）
 *
 * @example
 * // 使用默认配置启动（间隔1小时，共60次）
 * __startPerfMonitor()
 *
 * // 自定义配置启动
 * __startPerfMonitor({
 *   interval: 5 * 60 * 1000,  // 5分钟采集一次
 *   maxSamples: 100,          // 采集100次
 *   ignoreCache: true         // 忽略历史缓存，重新开始
 * })
 *
 * // 可用命令：
 * // __perfData              - 查看当前采集的数据
 * // __stopPerfMonitor()     - 停止监控
 * // __exportPerfData()      - 导出数据为JSON文件
 * // __clearPerfData()       - 清空所有数据
 *
 * @param {Object} options - 配置选项
 * @param {number} options.interval - 采集间隔时间（毫秒），默认 1800000（30分钟）
 * @param {number} options.maxSamples - 最大采集次数，默认 60
 * @param {boolean} options.ignoreCache - 是否忽略缓存数据，为 true 时清空历史数据重新开始，默认 false
 */
export const __startPerfMonitor = async function (options?: {
  /** 采集间隔时间（毫秒），默认 1800000（30分钟） */
  interval?: number;
  /** 最大采集次数，默认 60 */
  maxSamples?: number;
  /** 是否忽略缓存数据，为 true 时清空历史数据重新开始，默认 false */
  ignoreCache?: boolean;
}) {
  // 防止重复启动
  if (window.__perfMonitorRunning) {
    console.log("⚠️ 性能监控器已在运行中");
    return;
  }
  window.__perfMonitorRunning = true;

  // ========== 解析配置参数 ==========
  const INTERVAL = options?.interval ?? 30 * 60 * 1000; // 默认30分钟
  const MAX_SAMPLES = options?.maxSamples ?? 60; // 默认60次
  const ignoreCache = options?.ignoreCache ?? false; // 默认不忽略缓存

  // localStorage 存储键
  const STORAGE_KEY_FG = "__perfMonitorData_foreground_v2";
  const STORAGE_KEY_BG = "__perfMonitorData_background_v2";

  // 格式化间隔时间用于显示
  const formatInterval = (ms: number): string => {
    if (ms >= 3600000) return `${ms / 3600000}小时`;
    if (ms >= 60000) return `${ms / 60000}分钟`;
    return `${ms / 1000}秒`;
  };

  const endTime = new Date(Date.now() + INTERVAL * MAX_SAMPLES);
  console.log("🚀 综合性能监控器启动");
  console.log(`🔑 前台StorageKey: ${STORAGE_KEY_FG}`);
  console.log(`🔑 后台StorageKey: ${STORAGE_KEY_BG}`);
  console.log(`⏱️ 间隔: ${formatInterval(INTERVAL)} | 总次数: ${MAX_SAMPLES}次`);
  console.log(`📅 预计结束时间: ${endTime.toLocaleString()}`);
  console.log("💡 命令: __perfData / __stopPerfMonitor() / __exportPerfData() / __clearPerfData()");
  console.log("");

  let fgData: PerfSample[] = []; // 前台数据
  let bgData: PerfSample[] = []; // 后台数据
  let longTasks: LongTaskSample[] = [];
  let lastCollectTime = Date.now();
  let collectCount = 0;

  // ========== 处理缓存数据 ==========
  if (ignoreCache) {
    // 忽略缓存：清空历史数据
    localStorage.removeItem(STORAGE_KEY_FG);
    localStorage.removeItem(STORAGE_KEY_BG);
    console.log("🗑️ 已忽略并清空历史缓存数据");
  } else {
    // 恢复历史数据
    try {
      const savedFg = localStorage.getItem(STORAGE_KEY_FG);
      const savedBg = localStorage.getItem(STORAGE_KEY_BG);
      if (savedFg) {
        fgData = JSON.parse(savedFg) as PerfSample[];
        console.log(`📂 已恢复前台数据 ${fgData.length} 条`);
      }
      if (savedBg) {
        bgData = JSON.parse(savedBg) as PerfSample[];
        console.log(`📂 已恢复后台数据 ${bgData.length} 条`);
      }
      collectCount = fgData.length + bgData.length;
      if (collectCount > 0) {
        const remainingSamples = MAX_SAMPLES - collectCount;
        const updatedEndTime = new Date(Date.now() + INTERVAL * remainingSamples);
        console.log(
          `📅 更新预计结束时间: ${updatedEndTime.toLocaleString()} (还需 ${remainingSamples} 次)`,
        );
      }
    } catch {
      /* 静默失败：埋点上报是非关键流程，失败不影响业务 */
    }
  }
  /**
   * 保存数据到 localStorage 和 window 对象
   * @param visible - 当前页面可见性状态，true 只存前台，false 只存后台，undefined 存两个
   */
  const saveData = (visible?: boolean) => {
    window.__perfData = {
      foreground: fgData,
      background: bgData,
    };
    if (visible === true) {
      // 前台：只保存前台数据
      localStorage.setItem(STORAGE_KEY_FG, JSON.stringify(fgData));
    } else if (visible === false) {
      // 后台：只保存后台数据
      localStorage.setItem(STORAGE_KEY_BG, JSON.stringify(bgData));
    } else {
      // 初始化/清空时：保存两个
      localStorage.setItem(STORAGE_KEY_FG, JSON.stringify(fgData));
      localStorage.setItem(STORAGE_KEY_BG, JSON.stringify(bgData));
    }
  };
  saveData();

  // ========== 事件监听器计数 ==========
  // 通过劫持 addEventListener/removeEventListener 来统计监听器数量
  let listenerCount = 0;
  // EventTarget -> (事件类型 -> 该类型已注册的 listener 集合)
  const listenerMap = new WeakMap<
    EventTarget,
    Map<string, Set<EventListenerOrEventListenerObject | null>>
  >();
  // 把原型转成「函数属性」形态再取原生方法：属性签名而非方法签名，规避裸方法引用的 unbound-method
  const proto = EventTarget.prototype as {
    addEventListener: EventTarget["addEventListener"];
    removeEventListener: EventTarget["removeEventListener"];
  };
  const originalAddEventListener = proto.addEventListener;
  EventTarget.prototype.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    listenerCount++;
    if (!listenerMap.has(this)) listenerMap.set(this, new Map());
    const typeMap = listenerMap.get(this);
    if (typeMap && !typeMap.has(type)) typeMap.set(type, new Set());
    typeMap?.get(type)?.add(listener);
    return originalAddEventListener.call(this, type, listener, options);
  };
  const originalRemoveEventListener = proto.removeEventListener;
  EventTarget.prototype.removeEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    if (listenerMap.has(this)) {
      const typeMap = listenerMap.get(this);
      if (typeMap?.get(type)?.has(listener)) {
        typeMap.get(type)?.delete(listener);
        listenerCount--;
      }
    }
    return originalRemoveEventListener.call(this, type, listener, options);
  };

  // ========== Long Tasks 监听 ==========
  // 监听超过 50ms 的长任务，用于分析主线程阻塞情况
  if ("PerformanceObserver" in window) {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          longTasks.push({
            time: Date.now(),
            duration: Math.round(entry.duration * 100) / 100,
          });
        }
      });
      observer.observe({ entryTypes: ["longtask"] });
    } catch {
      /* 静默失败：旧浏览器不支持 PerformanceObserver longtask，监控降级 */
    }
  }

  // ========== 测量函数 ==========
  /**
   * 测量 FPS 帧率（通过 requestAnimationFrame 统计1秒内的帧数）
   * 仅在前台时测量，后台返回 null
   */
  const measureFPS = (): Promise<number | null> =>
    new Promise((resolve) => {
      if (document.visibilityState !== "visible") {
        resolve(null);
        return;
      }
      let frames = 0;
      const lastTime = performance.now();
      const countFrame = (now: number) => {
        frames++;
        if (now - lastTime < 1000) {
          requestAnimationFrame(countFrame);
        } else {
          resolve(Math.round(frames / ((now - lastTime) / 1000)));
        }
      };
      requestAnimationFrame(countFrame);
    });

  /**
   * 估算 CPU 占用（通过检测定时器延迟来估算主线程繁忙程度）
   * 仅在前台时测量，后台返回 null
   */
  const measureCPU = (): Promise<number | null> =>
    new Promise((resolve) => {
      if (document.visibilityState !== "visible") {
        resolve(null);
        return;
      }
      const start = performance.now();
      let busy = 0;
      let last = start;
      const sampler = setInterval(() => {
        const now = performance.now();
        if (now - last > 15) busy += now - last - 10;
        last = now;
        if (now - start >= 1000) {
          clearInterval(sampler);
          resolve(Math.min(100, Math.round((busy / 10) * 100) / 100));
        }
      }, 10);
    });

  /** 测量 JS 堆内存使用量 (MB)，仅 Chrome 支持 */
  const measureMemory = () => {
    const bytes = (performance as PerformanceWithMemory).memory?.usedJSHeapSize || 0;
    return Math.round((bytes / 1024 / 1024) * 100) / 100;
  };

  /** 统计当前 DOM 节点总数 */
  const measureDOM = () => document.getElementsByTagName("*").length;

  /** 获取采集间隔内的长任务统计信息 */
  const getLongTaskStats = () => {
    const now = Date.now();
    const periodTasks = longTasks.filter((t) => t.time > lastCollectTime && t.time <= now);
    return {
      count: periodTasks.length,
      totalMs: Math.round(periodTasks.reduce((s, t) => s + t.duration, 0) * 100) / 100,
      maxMs: periodTasks.length
        ? Math.round(Math.max(...periodTasks.map((t) => t.duration)) * 100) / 100
        : 0,
    };
  };
  // ========== 收集数据 ==========
  /**
   * 执行一次数据采集，收集所有性能指标并保存
   */
  const collect = async () => {
    const visible = document.visibilityState === "visible";
    const time = Date.now();

    // 并行测量 FPS 和 CPU
    const [fps, cpu] = await Promise.all([measureFPS(), measureCPU()]);
    const memory = measureMemory();
    const domCount = measureDOM();
    const listeners = listenerCount;
    const taskStats = getLongTaskStats();

    // 构建采集数据项
    const item = {
      time, // 采集时间戳
      visible, // 是否前台
      memoryMB: memory, // 内存使用 (MB)
      fps, // 帧率 (前台) / null (后台)
      cpuPercent: cpu, // CPU估算 (前台) / null (后台)
      domCount, // DOM节点数
      listenerCount: listeners, // 事件监听器数
      longTaskCount: taskStats.count, // 长任务次数
      longTaskTotalMs: taskStats.totalMs, // 长任务总时长
      longTaskMaxMs: taskStats.maxMs, // 长任务最大时长
    };

    // 根据前后台状态存入不同数组
    if (visible) {
      fgData.push(item);
    } else {
      bgData.push(item);
    }
    collectCount++;
    lastCollectTime = time;

    // 清理过期的长任务记录
    longTasks = longTasks.filter((t) => t.time > time - INTERVAL);
    saveData(visible);

    // 打印采集日志
    const visIcon = visible ? "🟢前台" : "🔴后台";
    const fpsDisplay = fps === null ? "--" : fps;
    const cpuDisplay = cpu === null ? "--" : cpu + "%";
    const remaining = MAX_SAMPLES - collectCount;
    const estimatedEnd = new Date(Date.now() + INTERVAL * remaining);
    console.log(
      `📊 [${collectCount}/${MAX_SAMPLES}]`,
      new Date(time).toLocaleTimeString(),
      `| ${visIcon}`,
      `| 内存: ${memory}MB`,
      `| FPS: ${fpsDisplay}`,
      `| CPU: ${cpuDisplay}`,
      `| DOM: ${domCount}`,
      `| 监听器: ${listeners}`,
      `| 长任务: ${taskStats.count}次/${taskStats.totalMs}ms`,
      `| 预计结束: ${estimatedEnd.toLocaleString()}`,
    );

    // 达到最大采集次数时自动停止
    if (collectCount >= MAX_SAMPLES) {
      clearInterval(timer);
      window.__perfMonitorRunning = false;
      console.log("🎉 监控完成");
      console.log(`📊 最终统计 - 前台: ${fgData.length}条 | 后台: ${bgData.length}条`);
    }
  };

  // 立即执行首次采集
  console.log("⏳ 采样中...");
  await collect();

  // 启动定时采集
  const timer = setInterval(() => {
    void collect();
  }, INTERVAL);

  // ========== 暴露控制方法到 window ==========

  /** 停止监控，返回已采集的数据 */
  window.__stopPerfMonitor = () => {
    clearInterval(timer);
    window.__perfMonitorRunning = false;
    console.log("⏹️ 已停止");
    console.log(`📊 统计 - 前台: ${fgData.length}条 | 后台: ${bgData.length}条`);
    return { foreground: fgData, background: bgData };
  };

  /** 清空所有采集数据（包括内存和 localStorage） */
  window.__clearPerfData = () => {
    fgData = [];
    bgData = [];
    collectCount = 0;
    longTasks = [];
    lastCollectTime = Date.now();
    saveData();
    console.log("🗑️ 已清空前台和后台数据");
  };

  /** 导出数据为 JSON 文件下载 */
  window.__exportPerfData = () => {
    const exportData = {
      exportTime: new Date().toISOString(),
      summary: {
        totalSamples: collectCount,
        foregroundSamples: fgData.length,
        backgroundSamples: bgData.length,
      },
      foreground: fgData,
      background: bgData,
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `perf-${Date.now()}.json`;
    a.click();
    console.log("📥 已导出");
    console.log(`📊 导出统计 - 前台: ${fgData.length}条 | 后台: ${bgData.length}条`);
    return exportData;
  };
};

/* eslint-enable no-restricted-syntax -- 恢复文件默认语法限制。 */
