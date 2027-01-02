package com.rasokart.app

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.file.Files

class StagedDocumentTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test fun recreatesPendingReferenceUsingOnlySavedMetadata() {
        val original = File.createTempFile("rk-document-", ".part", tmp.root)
        original.writeText("%PDF-1.7\n")
        val restored = StagedDocument.restore(tmp.root, original.name, "receipt.pdf", "application/pdf")
        assertNotNull(restored)
        assertEquals(original.canonicalFile, restored!!.file)
        assertTrue(DocumentDownloadPolicy.validContent(restored.file, restored.name, restored.mime))
        assertTrue(original.exists())
    }

    @Test fun refusesMissingWrongTypeTraversalOrSymlinkReferences() {
        val original = File.createTempFile("rk-document-", ".part", tmp.root)
        original.writeText("%PDF-1.7\n")
        assertNull(StagedDocument.restore(tmp.root, null, "receipt.pdf", "application/pdf"))
        assertNull(StagedDocument.restore(tmp.root, "rk-document-123.part", "receipt.pdf", "application/pdf"))
        assertNull(StagedDocument.restore(tmp.root, "../" + original.name, "receipt.pdf", "application/pdf"))
        assertNull(StagedDocument.restore(tmp.root, original.name, "app.apk", "application/pdf"))
        val link = File(tmp.root, "rk-document-456.part")
        Files.createSymbolicLink(link.toPath(), original.toPath())
        assertNull(StagedDocument.restore(tmp.root, link.name, "receipt.pdf", "application/pdf"))
    }
}
