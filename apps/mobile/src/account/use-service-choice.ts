import { useEffect, useState } from "react";

import { forgetRelayConnections } from "../environment/relay.ts";
import { loadServiceChoice, saveServiceChoice } from "./service-choice.ts";

/** 当前用的 Herdbeat 服务：启动时读上次的选择，切换后立即生效并记住。 */
export function useServiceChoice() {
  const [choice, setChoice] = useState<{ ready: boolean; service?: URL }>({ ready: false });

  useEffect(() => {
    let current = true;
    void loadServiceChoice().then((service) => {
      if (current) setChoice({ ready: true, ...(service && { service }) });
    });
    return () => {
      current = false;
    };
  }, []);

  function choose(service: URL) {
    // 中继连接按服务缓存，换服务后不再复用旧服务的隧道。
    forgetRelayConnections();
    setChoice({ ready: true, service });
    void saveServiceChoice(service).catch(() => undefined);
  }

  return { ...choice, choose };
}
