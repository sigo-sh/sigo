type ModalStackListener = () => void;
type SchedulePublication = (publish: () => void) => void;

const EMPTY_MODAL_STACK: readonly string[] = [];

interface ModalStackStore {
  getServerSnapshot: () => readonly string[];
  getSnapshot: () => readonly string[];
  register: (id: string) => () => void;
  subscribe: (listener: ModalStackListener) => () => void;
}

function publishAfterAnimationFrame(publish: () => void) {
  if (typeof window === "undefined") {
    publish();
    return;
  }

  const requestFrame =
    window.requestAnimationFrame ?? ((callback: () => void) => window.setTimeout(callback, 16));
  requestFrame(publish);
}

function hasSameEntries(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

/**
 * 弹窗栈：同一 portal 挂载点内按打开顺序登记，最后登记的是栈顶。
 *
 * mutable stack 与 published snapshot 分离：注销后到下一次 publication 之间，
 * 订阅者仍看到旧栈，避免关闭动画期间层级跳变。
 */
export function createModalStackStore(
  schedulePublication: SchedulePublication = publishAfterAnimationFrame,
): ModalStackStore {
  const stack: string[] = [];
  const listeners = new Set<ModalStackListener>();
  let publishedSnapshot = EMPTY_MODAL_STACK;

  const publish = () => {
    if (!hasSameEntries(publishedSnapshot, stack)) {
      publishedSnapshot = [...stack];
    }
    listeners.forEach((listener) => listener());
  };

  const getSnapshot = () => publishedSnapshot;

  return {
    getServerSnapshot: getSnapshot,
    getSnapshot,
    register(id: string) {
      stack.push(id);
      publish();

      return () => {
        const index = stack.lastIndexOf(id);
        if (index === -1) return;

        stack.splice(index, 1);
        schedulePublication(publish);
      };
    },
    subscribe(listener: ModalStackListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const modalStackStore = createModalStackStore();
