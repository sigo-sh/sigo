package pro.sigla.keyvault

import android.content.Context
import java.io.File

/**
 * 云备份的本机待上传队列（ADR-0183 决策 3 / 4，与 iOS 的 CloudBackupOutbox.swift 同形）：开关开着时新建 / 导入的秘密当场封好、
 * 元数据重封后都先落这里，再由 `flushCloudBackupQueue` 搬上云端——上传失败（离线 / 缺授权）留着下次再传，重试不再读
 * 秘密、不弹认证。队列里只有 Rust 封好的条目（HPKE 封给钉住的公钥 + 签名），与云端那份同样只有备份密码解得开。
 * 落点：App 私有 `noBackupFilesDir`（不进 Android 自动备份；换机靠云备份本身）。
 * 一个云文件一个队列文件：`<云文件名>` = 写入 · `<云文件名>.remove` = 删除；同一个云文件后排的覆盖先排的。
 */
class CloudBackupOutbox(context: Context) {
  sealed interface Operation {
    class Write(val data: ByteArray) : Operation
    object Remove : Operation
  }

  private val directory = File(context.noBackupFilesDir, "SiglaCloudBackupOutbox")

  @Synchronized
  fun put(name: String, data: ByteArray) {
    ensureDirectory()
    File(directory, name + REMOVAL_SUFFIX).delete()
    writeAtomically(File(directory, name), data)
  }

  @Synchronized
  fun remove(name: String) {
    ensureDirectory()
    File(directory, name).delete()
    writeAtomically(File(directory, name + REMOVAL_SUFFIX), ByteArray(0))
  }

  /** 撤掉一个云文件的排队操作（写入或删除）；不存在不算错。 */
  @Synchronized
  fun drop(name: String) {
    File(directory, name).delete()
    File(directory, name + REMOVAL_SUFFIX).delete()
  }

  /** 当前队列（按云文件名排序）。认不出 / 读不出的队列文件（中断写入的 `.tmp` 残片）就地删掉——留着永远传不上去。 */
  @Synchronized
  fun entries(): List<Pair<String, Operation>> =
    directory.list().orEmpty().sorted().mapNotNull { file ->
      val entry = when {
        file.endsWith(CloudBackupFiles.SUFFIX + REMOVAL_SUFFIX) -> file.removeSuffix(REMOVAL_SUFFIX) to Operation.Remove
        file.endsWith(CloudBackupFiles.SUFFIX) ->
          runCatching { File(directory, file).readBytes() }.getOrNull()?.let { file to Operation.Write(it) }
        else -> null
      }
      if (entry == null) File(directory, file).delete()
      entry
    }

  /** 一个排队操作已落到云端：出队。期间同一个云文件又被重新排过（内容不同）⇒ 留着那个新的。 */
  @Synchronized
  fun complete(name: String, operation: Operation) {
    when (operation) {
      is Operation.Remove -> File(directory, name + REMOVAL_SUFFIX).delete()
      is Operation.Write -> {
        val file = File(directory, name)
        if (runCatching { file.readBytes() }.getOrNull()?.contentEquals(operation.data) == true) file.delete()
      }
    }
  }

  @Synchronized
  fun clear() {
    directory.deleteRecursively()
  }

  private fun ensureDirectory() {
    if (!directory.isDirectory && !directory.mkdirs()) {
      throw VaultException(VaultErrorCode.STORAGE, "cloud backup queue unavailable", "Outbox")
    }
  }

  private fun writeAtomically(target: File, data: ByteArray) {
    val temp = File(directory, target.name + ".tmp")
    try {
      temp.writeBytes(data)
      if (!temp.renameTo(target)) throw IllegalStateException("rename failed")
    } catch (_: Exception) {
      temp.delete()
      throw VaultException(VaultErrorCode.STORAGE, "cannot queue cloud backup", "Outbox")
    }
  }

  private companion object {
    const val REMOVAL_SUFFIX = ".remove"
  }
}
