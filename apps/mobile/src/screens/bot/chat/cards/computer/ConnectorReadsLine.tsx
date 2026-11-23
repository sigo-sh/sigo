// 云电脑终端卡下沿的连接读取汇总（SIGLA-2407，ADR-0300 §2「留痕」）：命令经 `sigla connectors` 读过连接时一行
// 「Read Notion (work) · 12 calls」，所有者看得到这条命令读了哪些连接（代理调用不单独成为 tool part）。
import { Text, View } from "react-native";
import { Plural, Trans } from "@lingui/react/macro";

import type { ComputerConnectorRead } from "@sigla/execution-target";

/** 终端卡下沿的连接读取汇总（ADR-0300 §2「留痕」）：每个 (connector, 连接) 一段，失败数非零才带。 */
export function ConnectorReadsLine({
  reads,
}: {
  readonly reads: readonly ComputerConnectorRead[];
}) {
  return (
    <View testID="bot-computer-exec-connector-reads" className="flex-row flex-wrap gap-x-2 px-1">
      {reads.map((read) => (
        <Text key={`${read.connector}:${read.connection}`} className="text-caption text-text-3">
          <ConnectorReadLabel read={read} />
        </Text>
      ))}
    </View>
  );
}

function ConnectorReadLabel({ read }: { readonly read: ComputerConnectorRead }) {
  const { title, connection, count, errors } = read;
  return (
    <>
      {connection === "" ? (
        <Trans>Read {title}</Trans>
      ) : (
        <Trans>
          Read {title} ({connection})
        </Trans>
      )}
      {" · "}
      <Plural value={count} one="# call" other="# calls" />
      {errors > 0 && (
        <>
          {" · "}
          <Plural value={errors} one="# failed" other="# failed" />
        </>
      )}
    </>
  );
}
