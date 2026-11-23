import { createPolygonChainReader } from "../../infrastructure/chain/PolygonChainReader";
import { fetchBook } from "../../infrastructure/clob/fetchBook";
import { CommentTransport } from "../../infrastructure/realtime/CommentTransport";
import { CryptoPriceTransport } from "../../infrastructure/realtime/CryptoPriceTransport";
import { EventTradeTransport } from "../../infrastructure/realtime/EventTradeTransport";
import { createBrowserPolymarketSocket } from "../../infrastructure/realtime/polymarketSocket";
import { PolymarketTransport } from "../../infrastructure/realtime/PolymarketTransport";
import { createPredictionRuntime, type PredictionRuntime } from "./predictionRuntime";

/** 生产 adapter 装配：外部调用方只认 Provider，不学习 transport / reader implementation。 */
export function createBrowserPredictionRuntime(): PredictionRuntime {
  return createPredictionRuntime({
    transport: new PolymarketTransport({ createSocket: createBrowserPolymarketSocket }),
    cryptoPriceTransport: new CryptoPriceTransport({ createSocket: createBrowserPolymarketSocket }),
    commentTransport: new CommentTransport({ createSocket: createBrowserPolymarketSocket }),
    eventTradeTransport: new EventTradeTransport({ createSocket: createBrowserPolymarketSocket }),
    fetchBook,
    chainReader: createPolygonChainReader(),
  });
}
