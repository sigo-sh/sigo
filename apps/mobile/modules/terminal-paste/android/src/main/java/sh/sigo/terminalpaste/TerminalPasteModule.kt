package sh.sigo.terminalpaste

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentResolver
import android.content.Context
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.IOException

class TerminalPasteModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SigoTerminalPaste")
    AsyncFunction("read") {
      try {
        val activity = appContext.currentActivity
        val clipboard = activity?.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        val clip = clipboard?.primaryClip
        if (activity == null || clip == null) result("empty")
        else readClip(activity.contentResolver, clip)
      } catch (_: SecurityException) {
        result("failed")
      } catch (_: IOException) {
        result("failed")
      }
    }
  }

  private fun readClip(resolver: ContentResolver, clip: ClipData): Map<String, String> {
    for (index in 0 until clip.itemCount) {
      val uri = clip.getItemAt(index).uri ?: continue
      if (uri.scheme != ContentResolver.SCHEME_CONTENT) continue
      val type = resolver.getType(uri) ?: clip.description.filterMimeTypes("image/*")?.singleOrNull()
      if (type !in formats) continue
      resolver.openInputStream(uri)?.use { stream ->
        val bytes = ByteArrayOutputStream()
        val block = ByteArray(32 * 1024)
        while (true) {
          val count = stream.read(block)
          if (count == -1) break
          if (bytes.size() + count > MAX_BYTES) return result("too-large")
          bytes.write(block, 0, count)
        }
        if (bytes.size() == 0) return result("failed")
        return mapOf(
          "kind" to "image",
          "type" to requireNotNull(type),
          "data" to Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP),
        )
      }
      return result("failed")
    }

    for (index in 0 until clip.itemCount) {
      val text = clip.getItemAt(index).text ?: continue
      return mapOf("kind" to "text", "text" to text.toString())
    }
    return result("unsupported")
  }

  private fun result(kind: String) = mapOf("kind" to kind)

  companion object {
    private const val MAX_BYTES = 8 * 1024 * 1024
    private val formats = setOf("image/png", "image/jpeg", "image/gif", "image/webp")
  }
}
