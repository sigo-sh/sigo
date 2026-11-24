package pro.sigla.herdbeat.devicekey

import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

// 设备钥：P-256 私钥在 Android Keystore 里生成并签名（有 StrongBox 时放 StrongBox，否则 TEE），
// 私钥材料不进应用进程。别名与 JS 侧的作用域别名一一对应。

internal class DeviceKeyException(message: String, cause: Throwable? = null) :
  CodedException("Device key operation failed: $message", cause)

class DeviceKeyModule : Module() {
  /** 「查找或新建」串行执行：同一别名并发调用不会生成两把钥。 */
  private val lock = Any()

  private val keyStore: KeyStore by lazy { KeyStore.getInstance(PROVIDER).apply { load(null) } }

  override fun definition() = ModuleDefinition {
    Name("HerdbeatDeviceKey")

    AsyncFunction("getKey") { alias: String ->
      synchronized(lock) { find(alias)?.let(::describe) }
    }

    AsyncFunction("getOrCreateKey") { alias: String ->
      synchronized(lock) { describe(find(alias) ?: create(alias)) }
    }

    AsyncFunction("sign") { alias: String, message: String ->
      val entry = synchronized(lock) { find(alias) } ?: throw DeviceKeyException("missing key")
      val bytes = try {
        Base64.decode(message, Base64.DEFAULT)
      } catch (error: IllegalArgumentException) {
        throw DeviceKeyException("invalid message", error)
      }
      val signature = Signature.getInstance("SHA256withECDSA").run {
        initSign(entry.privateKey)
        update(bytes)
        sign()
      }
      Base64.encodeToString(signature, Base64.NO_WRAP)
    }
  }

  private fun find(alias: String): KeyStore.PrivateKeyEntry? =
    keyStore.getEntry(alias, null) as? KeyStore.PrivateKeyEntry

  private fun create(alias: String): KeyStore.PrivateKeyEntry {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    val strongBox = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
    try {
      generate(alias, strongBox)
    } catch (error: StrongBoxUnavailableException) {
      // 声明了 StrongBox 但这次分配失败：退回 TEE，仍是不可导出的 Keystore 钥。
      generate(alias, false)
    }
    return find(alias) ?: throw DeviceKeyException("key was not stored")
  }

  private fun generate(alias: String, strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .apply { if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setIsStrongBoxBacked(true) }
      .build()
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER).run {
      initialize(spec)
      generateKeyPair()
    }
  }

  /** 公钥（未压缩点）、保护层级，以及私钥是否能以编码形式取出。 */
  private fun describe(entry: KeyStore.PrivateKeyEntry): Map<String, Any> {
    val publicKey = entry.certificate.publicKey as? ECPublicKey
      ?: throw DeviceKeyException("not an EC key")
    val point = byteArrayOf(0x04) + fixed(publicKey.w.affineX) + fixed(publicKey.w.affineY)
    return mapOf(
      "publicKey" to Base64.encodeToString(point, Base64.NO_WRAP),
      "level" to level(entry),
      "privateKeyExportable" to (entry.privateKey.encoded != null),
    )
  }

  private fun level(entry: KeyStore.PrivateKeyEntry): String {
    val info = KeyFactory.getInstance(entry.privateKey.algorithm, PROVIDER)
      .getKeySpec(entry.privateKey, KeyInfo::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      return when (info.securityLevel) {
        KeyProperties.SECURITY_LEVEL_STRONGBOX -> "strongBox"
        KeyProperties.SECURITY_LEVEL_SOFTWARE -> "software"
        else -> "trustedEnvironment"
      }
    }
    @Suppress("DEPRECATION")
    return if (info.isInsideSecureHardware) "trustedEnvironment" else "software"
  }

  private fun fixed(value: BigInteger): ByteArray {
    val bytes = value.toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
    if (bytes.size > 32) throw DeviceKeyException("invalid public key")
    return ByteArray(32 - bytes.size) + bytes
  }

  private companion object {
    const val PROVIDER = "AndroidKeyStore"
  }
}
