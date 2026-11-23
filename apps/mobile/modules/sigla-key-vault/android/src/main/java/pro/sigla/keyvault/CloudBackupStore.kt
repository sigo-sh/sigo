package pro.sigla.keyvault

import android.app.Activity
import android.content.Context
import android.content.Intent
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Task
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import pro.sigla.keyvault.core.BackupEntryInfo
import pro.sigla.keyvault.core.BackupEntryKind

// 云备份文件的落点（ADR-0183，与 iOS CloudBackupStore.swift 同形）：按条目分文件——密钥文件 `backup-keys.siglabackup`，
// 每个本地钱包一个秘密文件 `<vaultId>.secret.siglabackup` + 一个元数据文件 `<vaultId>.wallet.siglabackup`。内容是 Rust 封好的 JSON，这里只搬字节、不解析。
// Android = Google Drive `appDataFolder`（App 私有隐藏目录：用户在 Drive 里看不到文件本身，只能在「管理应用」里整体删除
// 本 App 的隐藏数据——这就是「云端删除」）。授权走 Google Identity `AuthorizationClient`，只要 `drive.appdata` 一个 scope，
// 拿短期 access token 直接调 Drive v3 REST，不引 google-api-client 整套。
// 前提：Google Cloud 项目里为 `pro.sigla.mobile` + 签名证书 SHA-1 建 Android OAuth client（无 client 时授权报 DEVELOPER_ERROR）。
interface CloudBackupStore {
  val provider: String
  suspend fun listFiles(): List<String>
  suspend fun read(name: String): ByteArray
  suspend fun write(name: String, data: ByteArray)
  /** 删一个备份文件；不存在不算错。 */
  suspend fun delete(name: String)
}

object CloudBackupFiles {
  const val SUFFIX = ".siglabackup"
  const val KEY_FILE = "backup-keys$SUFFIX"

  fun secret(vaultId: String) = vaultId.lowercase() + ".secret" + SUFFIX
  fun walletMetadata(vaultId: String) = vaultId.lowercase() + ".wallet" + SUFFIX

  /** 条目应落的文件名（按明文头）。 */
  fun name(info: BackupEntryInfo) = when (info.kind) {
    BackupEntryKind.SEED, BackupEntryKind.IMPORTED_KEY -> secret(info.vaultId)
    BackupEntryKind.WALLET_METADATA -> walletMetadata(info.vaultId)
  }

  /** 设备有 Google Play 服务 ⇒ Drive；否则不可用。是否已授权要到第一次读写才知道（`interactive=false` 时缺授权即抛）。 */
  fun resolveStore(context: Context, activity: () -> Activity?, interactive: Boolean): CloudBackupStore {
    val playServices = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
    if (playServices != ConnectionResult.SUCCESS) {
      throw VaultException(VaultErrorCode.CLOUD_UNAVAILABLE, "cloud backup is not available", "Unsupported")
    }
    return DriveAppDataStore(context, activity, interactive)
  }
}

/** Drive v3 `appDataFolder`。 */
class DriveAppDataStore(
  private val context: Context,
  private val activity: () -> Activity?,
  private val interactive: Boolean,
) : CloudBackupStore {
  override val provider = "googleDrive"
  private var token: String? = null

  override suspend fun listFiles(): List<String> = filesByName().keys.sorted()

  override suspend fun read(name: String): ByteArray {
    val id = filesByName()[name] ?: throw VaultException(VaultErrorCode.BACKUP_NOT_FOUND, "cloud backup not found")
    return request("GET", "$API/files/$id?alt=media").body
  }

  /** 同名覆盖（PATCH media）；不存在则 multipart 新建到 appDataFolder。 */
  override suspend fun write(name: String, data: ByteArray) {
    val existing = filesByName()[name]
    if (existing != null) {
      request("PATCH", "$UPLOAD/files/$existing?uploadType=media", data, "application/json")
      return
    }
    val boundary = "sigla-" + UUID.randomUUID()
    val metadata = JSONObject().put("name", name).put("parents", org.json.JSONArray().put("appDataFolder"))
    val body = buildString {
      append("--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n")
      append(metadata.toString())
      append("\r\n--$boundary\r\nContent-Type: application/json\r\n\r\n")
    }.toByteArray() + data + "\r\n--$boundary--\r\n".toByteArray()
    request("POST", "$UPLOAD/files?uploadType=multipart", body, "multipart/related; boundary=$boundary")
  }

  override suspend fun delete(name: String) {
    val id = filesByName()[name] ?: return
    request("DELETE", "$API/files/$id")
  }

  private suspend fun filesByName(): Map<String, String> {
    val query = URLEncoder.encode("name contains '${CloudBackupFiles.SUFFIX}' and trashed = false", "UTF-8")
    val response = request("GET", "$API/files?spaces=appDataFolder&pageSize=100&fields=files(id,name)&q=$query")
    val files = JSONObject(String(response.body, Charsets.UTF_8)).optJSONArray("files") ?: return emptyMap()
    return (0 until files.length()).map { files.getJSONObject(it) }
      .filter { it.getString("name").endsWith(CloudBackupFiles.SUFFIX) }
      .associate { it.getString("name") to it.getString("id") }
  }

  private class Response(val body: ByteArray)

  private suspend fun request(method: String, url: String, body: ByteArray? = null, contentType: String? = null): Response {
    val accessToken = token ?: DriveAuthorization.accessToken(context, activity, interactive).also { token = it }
    return withContext(Dispatchers.IO) {
      val connection = URL(url).openConnection() as HttpURLConnection
      try {
        // HttpURLConnection 不支持 PATCH：Google API 认 X-HTTP-Method-Override
        connection.requestMethod = if (method == "PATCH") "POST" else method
        if (method == "PATCH") connection.setRequestProperty("X-HTTP-Method-Override", "PATCH")
        connection.setRequestProperty("Authorization", "Bearer $accessToken")
        connection.connectTimeout = TIMEOUT_MS
        connection.readTimeout = TIMEOUT_MS
        if (body != null) {
          connection.doOutput = true
          connection.setRequestProperty("Content-Type", contentType)
          connection.outputStream.use { it.write(body) }
        }
        val status = connection.responseCode
        if (status == HttpURLConnection.HTTP_UNAUTHORIZED || status == HttpURLConnection.HTTP_FORBIDDEN) {
          token = null
          throw VaultException(VaultErrorCode.CLOUD_UNAVAILABLE, "cloud backup authorization failed", "AuthRequired")
        }
        if (status !in 200..299) throw VaultException(VaultErrorCode.CLOUD_IO, "cloud backup request failed", "Http:$status")
        Response(connection.inputStream.use { it.readBytes() })
      } catch (error: IOException) {
        throw VaultException(VaultErrorCode.CLOUD_IO, "cloud backup request failed", "Network", error)
      } finally {
        connection.disconnect()
      }
    }
  }

  private companion object {
    const val API = "https://www.googleapis.com/drive/v3"
    const val UPLOAD = "https://www.googleapis.com/upload/drive/v3"
    const val TIMEOUT_MS = 30_000
  }
}

/** Google Identity 授权：`drive.appdata` scope → 短期 access token。需要用户同意时拉起系统授权面（只在 interactive）。 */
object DriveAuthorization {
  private const val SCOPE = "https://www.googleapis.com/auth/drive.appdata"
  /** startIntentSenderForResult 的 requestCode：低 16 位内、与 RN 其他模块不撞。 */
  const val REQUEST_CODE = 0x1486
  private const val AUTHORIZATION_TIMEOUT_MS = 5 * 60_000L
  private var pending: CompletableDeferred<Intent?>? = null

  suspend fun accessToken(context: Context, activity: () -> Activity?, interactive: Boolean): String {
    val request = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(SCOPE))).build()
    val client = Identity.getAuthorizationClient(context)
    val result = try {
      client.authorize(request).await()
    } catch (error: Exception) {
      // 无 OAuth client / 无 Google 账户 / Play 服务异常：都归「云备份不可用」，细节进 detail
      throw VaultException(VaultErrorCode.CLOUD_UNAVAILABLE, "cloud backup authorization failed", "Authorization", error)
    }
    val granted = if (result.hasResolution()) resolve(client, result, activity, interactive) else result
    return granted.accessToken
      ?: throw VaultException(VaultErrorCode.CLOUD_UNAVAILABLE, "cloud backup authorization failed", "AuthRequired")
  }

  private suspend fun resolve(
    client: com.google.android.gms.auth.api.identity.AuthorizationClient,
    result: AuthorizationResult,
    activity: () -> Activity?,
    interactive: Boolean,
  ): AuthorizationResult {
    if (!interactive) throw VaultException(VaultErrorCode.CLOUD_UNAVAILABLE, "cloud backup needs authorization", "AuthRequired")
    val host = activity() ?: throw VaultException(VaultErrorCode.AUTH_FAILED, "no foreground activity for authorization", "NoActivity")
    val intentSender = result.pendingIntent?.intentSender
      ?: throw VaultException(VaultErrorCode.CLOUD_UNAVAILABLE, "cloud backup authorization failed", "AuthRequired")
    val deferred = CompletableDeferred<Intent?>()
    synchronized(this) {
      pending?.complete(null)
      pending = deferred
    }
    withContext(Dispatchers.Main) {
      host.startIntentSenderForResult(intentSender, REQUEST_CODE, null, 0, 0, 0)
    }
    // 用户在授权页返回 / Activity 被系统重建致结果回不来（限时等待，不让钱包命令队列永远挂住）：
    // 都是「Drive 落点未授权」，归云端不可用（AuthRequired），不是签名取消——JS 侧据此出授权引导（SIGLA-1497）
    val data = withTimeoutOrNull(AUTHORIZATION_TIMEOUT_MS) { deferred.await() }
      ?: throw VaultException(VaultErrorCode.CLOUD_UNAVAILABLE, "cloud backup authorization not granted", "AuthRequired")
    return try {
      client.getAuthorizationResultFromIntent(data)
    } catch (error: Exception) {
      throw VaultException(VaultErrorCode.CLOUD_UNAVAILABLE, "cloud backup authorization failed", "Authorization", error)
    }
  }

  /** 由模块的 `OnActivityResult` 转进来。 */
  fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != REQUEST_CODE) return
    val deferred = synchronized(this) { pending.also { pending = null } } ?: return
    deferred.complete(if (resultCode == Activity.RESULT_OK) data else null)
  }
}

private suspend fun <T> Task<T>.await(): T = suspendCancellableCoroutine { continuation ->
  addOnSuccessListener { continuation.resume(it) }
  addOnFailureListener { continuation.resumeWithException(it) }
  addOnCanceledListener { continuation.cancel() }
}
