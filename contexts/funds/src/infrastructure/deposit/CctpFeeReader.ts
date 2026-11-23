import BigNumber from "bignumber.js";
import ky from "ky";

type TextGetter = (url: string) => Promise<string>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseNonNegativeDecimal(value: unknown): BigNumber | null {
  if (typeof value !== "string") return null;
  const parsed = new BigNumber(value);
  return parsed.isFinite() && !parsed.isNegative() ? parsed : null;
}

function parseNonNegativeUnits(value: unknown): BigNumber | null {
  const parsed = parseNonNegativeDecimal(value);
  return parsed !== null && parsed.isInteger() ? parsed : null;
}

async function getText(url: string): Promise<string> {
  return ky.get(url).text();
}

function parseFeeResponse(responseText: string): unknown {
  // Circle 以 JSON number 返回 USDC 最小单位；先把金融字段转成字符串，避免 JSON.parse 经 number 丢精度。
  const losslessText = responseText.replace(
    /("(?:minimumFee|low|med|high)"\s*:\s*)(-?\d+(?:\.\d+)?)/g,
    '$1"$2"',
  );
  return JSON.parse(losslessText) as unknown;
}

/**
 * 读取 Circle fast-transfer 的 protocol + HyperCore forwarding fee（human USDC）。
 *
 * 单位（SIGLA-1398 包 K4，Circle 文档 get-burn-usdc-fees）：`minimumFee` 是 **basis points**（`1 = 0.01%`，
 * schema 类型 `number`，实测会出现小数如 `1.4`）；`forwardFee.low|med|high` 才是 USDC 最小单位（integer）。
 * protocol fee = `amountUsdc × minimumFee / 10000`——它随金额变，所以只有传入 `amountUsdc` 才计入；
 * 不传时只含 forwarding fee（调用方按「固定费」口径用时，protocol 部分须另行按金额补）。
 * https://developers.circle.com/api-reference/cctp/all/get-burn-usdc-fees
 */
export async function readCctpDepositFee(
  feeApiUrl: string,
  request: TextGetter = getText,
  amountUsdc?: string,
): Promise<BigNumber> {
  const response = parseFeeResponse(await request(feeApiUrl));
  if (!Array.isArray(response)) throw new Error("Invalid Circle CCTP fee response");
  const entries: unknown[] = response;

  const fast = entries.find(
    (entry) => isRecord(entry) && String(entry["finalityThreshold"]) === "1000",
  );
  if (!isRecord(fast) || !isRecord(fast["forwardFee"])) {
    throw new Error("Invalid Circle CCTP fee response");
  }

  const protocolFeeBps = parseNonNegativeDecimal(fast["minimumFee"]);
  const forwardFeeUnits = parseNonNegativeUnits(fast["forwardFee"]["high"]);
  if (!protocolFeeBps || !forwardFeeUnits) {
    throw new Error("Invalid Circle CCTP fee response");
  }

  const forwardFeeUsdc = forwardFeeUnits.dividedBy("1000000");
  if (amountUsdc === undefined) return forwardFeeUsdc;
  const amount = new BigNumber(amountUsdc);
  if (!amount.isFinite() || amount.isNegative()) throw new Error("Invalid CCTP fee amount");
  return forwardFeeUsdc.plus(amount.times(protocolFeeBps).dividedBy("10000"));
}
