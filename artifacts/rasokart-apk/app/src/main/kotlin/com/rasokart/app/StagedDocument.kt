package com.rasokart.app

import java.io.File

/** Reconstitute only our own private, previously validated staged file. */
internal data class StagedDocument(val file: File, val name: String, val mime: String) {
    companion object {
        private val stagedName = Regex("rk-document-[0-9]+\\.part")
        fun restore(cache: File, fileName: String?, name: String?, mime: String?): StagedDocument? {
            if (fileName == null || name == null || mime == null ||
                !stagedName.matches(fileName) || !DocumentDownloadPolicy.accepts(name, mime)) return null
            return runCatching {
                val root = cache.canonicalFile
                val file = File(root, fileName)
                if (file.canonicalFile != file || !file.isFile ||
                    file.length() !in 1..DocumentDownloadPolicy.MAX_BYTES) null
                else StagedDocument(file, name, DocumentDownloadPolicy.normalizedMime(mime))
            }.getOrNull()
        }
    }
}
