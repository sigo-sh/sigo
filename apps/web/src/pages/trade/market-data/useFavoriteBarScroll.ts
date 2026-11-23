import { useEffect, useState, type RefObject } from "react";

export function useFavoriteBarScroll(ref: RefObject<HTMLDivElement | null>, contentKey: string) {
  const [edges, setEdges] = useState({ canScrollLeft: false, canScrollRight: false });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const sync = () => {
      const next = {
        canScrollLeft: element.scrollLeft > 1,
        canScrollRight: element.scrollLeft + element.clientWidth < element.scrollWidth - 1,
      };
      setEdges((current) =>
        current.canScrollLeft === next.canScrollLeft &&
        current.canScrollRight === next.canScrollRight
          ? current
          : next,
      );
    };
    let frame = requestAnimationFrame(sync);
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    });
    observer.observe(element);
    // 度量模式或行情文本改变内容宽度，也必须更新端点。
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.cancelable) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const max = element.scrollWidth - element.clientWidth;
      if (
        max <= 1 ||
        delta === 0 ||
        (delta < 0 ? element.scrollLeft <= 1 : element.scrollLeft >= max - 1)
      )
        return;
      event.preventDefault();
      element.scrollLeft += delta;
    };
    element.addEventListener("scroll", sync, { passive: true });
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeEventListener("scroll", sync);
      element.removeEventListener("wheel", wheel);
    };
  }, [ref, contentKey]);

  const scrollByStep = (direction: "left" | "right") => {
    ref.current?.scrollBy({ left: direction === "left" ? -220 : 220, behavior: "smooth" });
  };
  return { ...edges, scrollByStep };
}
