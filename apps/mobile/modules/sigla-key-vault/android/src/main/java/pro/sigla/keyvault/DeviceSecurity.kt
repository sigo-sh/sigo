package pro.sigla.keyvault

import android.app.KeyguardManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory

// 设备安全门（ADR-0177 决策 6 / contexts/wallet「设备安全门」）：写入金库前的硬门，原生侧判、JS 不可绕。
// 硬件级别靠真生成一把探针 key 读 KeyInfo 得出（StrongBox 探测失败回退 TEE），不靠 feature flag 猜。
class DeviceSecurity(private val context: Context) {
  data class Status(val passcodeSet: Boolean, val securityLevel: String, val biometry: String)

  @Volatile private var cachedLevel: String? = null

  fun status(): Status = Status(
    passcodeSet = passcodeSet(),
    securityLevel = securityLevel(),
    biometry = biometry(),
  )

  /** 创建 / 导入 / 落任何新条目前调用。 */
  fun requireSecureDevice() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      // 确认档要 setUserAuthenticationParameters(0, BIOMETRIC_STRONG | DEVICE_CREDENTIAL)，API 30 起才有
      throw VaultException(VaultErrorCode.DEVICE_UNSUPPORTED, "Android 11 (API 30) or newer is required")
    }
    if (!passcodeSet()) throw VaultException(VaultErrorCode.DEVICE_NOT_SECURE, "device lock screen is not set")
    // `reportedLevel` 已把「软件级 + 非 Debug 模拟机豁免」收敛成 `softwareRefused`
    if (securityLevel() == LEVEL_SOFTWARE_REFUSED) {
      throw VaultException(VaultErrorCode.SECURITY_LEVEL_REFUSED, "no hardware-backed keystore on this device")
    }
  }

  /** StrongBox 可用就要 StrongBox，否则 TEE。真金库 key 生成时用同一判据。 */
  fun strongBoxAvailable(): Boolean =
    context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)

  fun passcodeSet(): Boolean =
    (context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceSecure

  private fun biometry(): String {
    val manager = context.getSystemService(BiometricManager::class.java) ?: return "none"
    val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
    } else {
      @Suppress("DEPRECATION") manager.canAuthenticate()
    }
    return if (result == BiometricManager.BIOMETRIC_SUCCESS) "biometric" else "none"
  }

  private fun securityLevel(): String = reportedLevel(cachedLevel ?: probeSecurityLevel().also { cachedLevel = it })

  /**
   * 探针 / 包裹 key 的物理级别 → 对外上报的 `VaultSecurityLevel`。
   * 软件级在 Debug + 模拟机上如实报 `software`（可建钱包）；其余构建报 `softwareRefused`（拒建）。
   * 设置页文案只读这一档，不在 JS 复刻模拟机 / FLAG_DEBUGGABLE 判定（SIGLA-1512）。
   */
  fun reportedLevel(probed: String): String =
    if (probed != LEVEL_SOFTWARE) probed
    else if (allowsSoftwareLevel()) LEVEL_SOFTWARE
    else LEVEL_SOFTWARE_REFUSED

  private fun probeSecurityLevel(): String {
    val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    try {
      if (strongBoxAvailable()) {
        try {
          return levelOf(generateProbe(strongBox = true), requestedStrongBox = true)
        } catch (_: StrongBoxUnavailableException) {
          // 声明了 feature 却生成失败：按 TEE 走
        }
      }
      return levelOf(generateProbe(strongBox = false), requestedStrongBox = false)
    } finally {
      keyStore.deleteEntry(PROBE_ALIAS)
    }
  }

  private fun generateProbe(strongBox: Boolean): SecretKey {
    val spec = KeyGenParameterSpec.Builder(PROBE_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(256)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setIsStrongBoxBacked(strongBox)
      .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).run {
      init(spec)
      generateKey()
    }
  }

  private fun levelOf(key: SecretKey, requestedStrongBox: Boolean): String =
    levelOf(SecretKeyFactory.getInstance(key.algorithm, KEYSTORE).getKeySpec(key, KeyInfo::class.java) as KeyInfo, requestedStrongBox)

  /** 只有 debuggable 包 + 模拟器放行软件级别（自检页要在模拟器上跑）；Release 包恒拒。 */
  private fun allowsSoftwareLevel(): Boolean {
    val debuggable = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    return debuggable && isEmulator()
  }

  private fun isEmulator(): Boolean =
    Build.HARDWARE in setOf("goldfish", "ranchu") || Build.FINGERPRINT.startsWith("generic") ||
      Build.PRODUCT.contains("sdk")

  companion object {
    /**
     * KeyInfo → 物理包裹级别（`strongBox` / `tee` / `software`）。
     * 对外 `VaultSecurityLevel` 还要经 [reportedLevel] 叠构建豁免（软件级 → `software` 或 `softwareRefused`）。
     * API 30 没有 securityLevel，只能分「安全硬件 / 软件」，StrongBox 靠是否按 StrongBox 请求推断。
     */
    fun levelOf(info: KeyInfo, requestedStrongBox: Boolean = false): String {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        return when (info.securityLevel) {
          KeyProperties.SECURITY_LEVEL_STRONGBOX -> LEVEL_STRONGBOX
          KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT, KeyProperties.SECURITY_LEVEL_UNKNOWN_SECURE -> LEVEL_TEE
          else -> LEVEL_SOFTWARE
        }
      }
      @Suppress("DEPRECATION")
      return when {
        !info.isInsideSecureHardware -> LEVEL_SOFTWARE
        requestedStrongBox -> LEVEL_STRONGBOX
        else -> LEVEL_TEE
      }
    }

    const val KEYSTORE = "AndroidKeyStore"
    const val LEVEL_STRONGBOX = "strongBox"
    const val LEVEL_TEE = "tee"
    /** 软件级 Keystore（物理事实）；上报时再经构建豁免映射。 */
    const val LEVEL_SOFTWARE = "software"
    const val LEVEL_SOFTWARE_REFUSED = "softwareRefused"
    private const val PROBE_ALIAS = "sigla.vault.probe"
  }
}
