package com.rasokart.app

import java.io.File
import java.net.URI
import java.net.URLDecoder
import java.util.Locale
import java.util.zip.ZipFile

/** The Play-distributed app has document exports, never an APK installer/updater. */
internal object DocumentDownloadPolicy {
    private val hosts = setOf("rasokart.com", "www.rasokart.com", "superadmin.rasokart.com")
    private val packageName = Regex("""\.(apk|apks|xapk|aab|dex|jar|so)(?=$|[./?#&=;\s])""", RegexOption.IGNORE_CASE)
    private val externalSchemes = setOf("https", "upi", "tez", "phonepe", "paytmmp", "bhim", "tel", "mailto", "whatsapp", "market")
    private val types = mapOf(
        "pdf" to setOf("application/pdf"),
        "csv" to setOf("text/csv", "application/csv"),
        "json" to setOf("application/json"),
        "yaml" to setOf("application/yaml", "text/yaml", "application/x-yaml", "text/x-yaml"),
        "yml" to setOf("application/yaml", "text/yaml", "application/x-yaml", "text/x-yaml"),
        "png" to setOf("image/png"),
        "jpg" to setOf("image/jpeg"),
        "jpeg" to setOf("image/jpeg"),
        "xlsx" to setOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    )
    const val MAX_BYTES = 50L * 1024 * 1024
    fun isBlockedTarget(raw: String): Boolean {
        var decoded = raw
        repeat(3) {
            if (packageName.containsMatchIn(decoded)) return true
            if (!Regex("%[0-9a-fA-F]{2}").containsMatchIn(decoded)) return@repeat
            decoded = runCatching { URLDecoder.decode(decoded, "UTF-8") }.getOrElse { decoded }
        }
        return packageName.containsMatchIn(decoded) ||
            decoded.substringBefore(':').lowercase(Locale.ROOT) in setOf("intent", "package", "file", "content")
    }

    fun isAllowedExternalNavigation(raw: String): Boolean =
        !isBlockedTarget(raw) && raw.substringBefore(':').lowercase(Locale.ROOT) in externalSchemes

    fun isTrustedDocumentUrl(raw: String): Boolean {
        val uri = runCatching { URI(raw) }.getOrNull() ?: return false
        return uri.scheme.equals("https", true) && uri.host?.lowercase(Locale.ROOT) in hosts &&
            uri.rawUserInfo == null && (uri.port == -1 || uri.port == 443) && !isBlockedTarget(raw)
    }

    fun normalizedMime(mime: String) = mime.substringBefore(';').trim().lowercase(Locale.ROOT)

    fun accepts(name: String, mime: String): Boolean {
        if (name.isBlank() || name.length > 180 || name.any { it.isISOControl() || it == '/' || it == '\\' } ||
            name.startsWith('.') || packageName.containsMatchIn(name)) return false
        return normalizedMime(mime) in (types[name.substringAfterLast('.', "").lowercase(Locale.ROOT)] ?: emptySet())
    }

    fun acceptsResponse(status: Int, name: String, responseMime: String, requestedMime: String, bytes: Long): Boolean =
        status == 200 && accepts(name, responseMime) &&
            normalizedMime(responseMime) == normalizedMime(requestedMime) &&
            bytes <= MAX_BYTES

    fun validContent(file: File, name: String, mime: String): Boolean {
        if (!accepts(name, mime) || file.length() !in 1..MAX_BYTES) return false
        val prefix = file.inputStream().use { input ->
            val bytes = ByteArray(16)
            var size = 0
            while (size < bytes.size) {
                val n = input.read(bytes, size, bytes.size - size)
                if (n < 0) break
                size += n
            }
            bytes.copyOf(size)
        }
        fun starts(vararg values: Int) = prefix.size >= values.size &&
            values.indices.all { (prefix[it].toInt() and 255) == values[it] }
        return when (name.substringAfterLast('.').lowercase(Locale.ROOT)) {
            "pdf" -> starts(0x25,0x50,0x44,0x46,0x2d)
            "png" -> starts(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)
            "jpg", "jpeg" -> starts(0xff,0xd8,0xff)
            "xlsx" -> runCatching {
                ZipFile(file).use { zip ->
                    val entries = zip.entries().asSequence().map { it.name }.toList()
                    "[Content_Types].xml" in entries && "xl/workbook.xml" in entries &&
                        entries.none { it.equals("AndroidManifest.xml", true) || it.startsWith("lib/") ||
                            packageName.containsMatchIn(it) || it.contains("vbaProject", true) || it.contains("embeddings/", true) }
                }
            }.getOrDefault(false)
            else -> {
                val beginning = prefix.toString(Charsets.UTF_8).trimStart('\uFEFF', ' ', '\t', '\r', '\n')
                !starts(0x50,0x4b) && !starts(0x7f,0x45,0x4c,0x46) && !starts(0x4d,0x5a) &&
                    !beginning.startsWith("<") && file.inputStream().buffered().use { stream ->
                        val buffer = ByteArray(8192)
                        var clean = true
                        while (clean) {
                            val n = stream.read(buffer)
                            if (n < 0) break
                            clean = (0 until n).none { buffer[it] == 0.toByte() }
                        }
                        clean
                    }
            }
        }
    }
}
