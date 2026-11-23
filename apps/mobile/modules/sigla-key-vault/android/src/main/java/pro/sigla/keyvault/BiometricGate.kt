package pro.sigla.keyvault

import android.app.Activity
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import javax.crypto.Cipher
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

// 确认档的 user presence：框架 BiometricPrompt（API 30+ 的 setAllowedAuthenticators，零新增依赖——不引 androidx.biometric）。
// 认证绑定在 CryptoObject(cipher) 上：Keystore 只认这一次认证解这一个 cipher，JS 布尔门无从伪造。
object BiometricGate {
  suspend fun authenticate(activity: Activity, cipher: Cipher, title: String): Cipher = withContext(Dispatchers.Main) {
    suspendCancellableCoroutine { continuation ->
      val signal = CancellationSignal()
      val prompt = BiometricPrompt.Builder(activity)
        .setTitle(title)
        .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
        .build()
      prompt.authenticate(
        BiometricPrompt.CryptoObject(cipher),
        signal,
        activity.mainExecutor,
        object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
            val authenticated = result.cryptoObject?.cipher
            if (authenticated == null) {
              continuation.resumeWithException(VaultException(VaultErrorCode.AUTH_FAILED, "authentication returned no cipher"))
            } else {
              continuation.resume(authenticated)
            }
          }

          override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
            continuation.resumeWithException(mapError(errorCode))
          }
          // onAuthenticationFailed = 单次比对失败，系统面板仍在、用户可重试，不结束协程
        },
      )
      continuation.invokeOnCancellation { signal.cancel() }
    }
  }

  /**
   * 只要 user presence、不解任何 key（金库外的签名器——Privy TEE——签 master 前的本机门，ADR-0177 决策 4）。
   * 没有 CryptoObject：这是一道 UI 门，不是密码学门；Privy 签名本身不受本机 Keystore 约束。
   */
  suspend fun verifyPresence(activity: Activity, title: String): Unit = withContext(Dispatchers.Main) {
    suspendCancellableCoroutine { continuation ->
      val signal = CancellationSignal()
      val prompt = BiometricPrompt.Builder(activity)
        .setTitle(title)
        .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
        .build()
      prompt.authenticate(
        signal,
        activity.mainExecutor,
        object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
            continuation.resume(Unit)
          }

          override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
            continuation.resumeWithException(mapError(errorCode))
          }
        },
      )
      continuation.invokeOnCancellation { signal.cancel() }
    }
  }

  private fun mapError(errorCode: Int): VaultException = when (errorCode) {
    BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED,
    BiometricPrompt.BIOMETRIC_ERROR_CANCELED,
    -> VaultException(VaultErrorCode.USER_CANCELED, "user canceled authentication")
    BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL ->
      VaultException(VaultErrorCode.DEVICE_NOT_SECURE, "device lock screen is not set")
    BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT, BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT ->
      VaultException(VaultErrorCode.AUTH_FAILED, "authentication locked out", "Lockout")
    else -> VaultException(VaultErrorCode.AUTH_FAILED, "authentication failed", "BiometricError:$errorCode")
  }
}
