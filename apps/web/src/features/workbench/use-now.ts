import { useEffect, useState } from "react";

/** Current timestamp ticking every 30 seconds: Inbox rows and "N min" labels in the Quick reply bar refresh with it. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
