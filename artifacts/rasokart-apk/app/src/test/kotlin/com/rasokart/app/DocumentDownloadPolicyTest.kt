package com.rasokart.app

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class DocumentDownloadPolicyTest {
    @Test fun rejectsPackageNavigationAndInstallerSchemes() {
        listOf(
            "https://rasokart.com/downloads/rasokart.apk",
            "https://rasokart.com/downloads/RASOKART%2eAPK?x=1",
            "https://example.com/fetch?file=app.aab",
            "https://rasokart.com/redirect?to=https%253a%252f%252fevil.test%252fapp.xapk",
            "intent://install/#Intent;scheme=package;end",
            "package:com.example.app",
            "file:///sdcard/install.apk",
            "content://provider/package"
        ).forEach { assertTrue(it, DocumentDownloadPolicy.isBlockedTarget(it)) }
        listOf("https://rasokart.com/api/receipts/123.pdf", "https://rasokart.com/merchant",
            "upi://pay?pa=merchant@ybl", "tez://upi/pay?pa=merchant@ybl",
            "phonepe://pay?pa=merchant@ybl", "paytmmp://pay?pa=merchant@ybl",
            "bhim://pay?pa=merchant@ybl", "tel:123456", "mailto:support@rasokart.com"
        ).forEach { assertFalse(it, DocumentDownloadPolicy.isBlockedTarget(it)) }
    }

    @Test fun onlyTrustedDirectHttpsUrlsAreDownloadable() {
        assertTrue(DocumentDownloadPolicy.isTrustedDocumentUrl("https://rasokart.com/api/file"))
        listOf("https://rasokart.com.evil.test/file", "https://rasokart.com:444/file",
            "https://other.test/file", "https://rasokart.com@evil.test/file",
            "http://rasokart.com/file", "https://rasokart.com/app.apk"
        ).forEach { assertFalse(it, DocumentDownloadPolicy.isTrustedDocumentUrl(it)) }
    }

    @Test fun acceptsDocumentTypesAndRejectsExecutableOrAmbiguousNames() {
        assertTrue(DocumentDownloadPolicy.accepts("receipt.pdf", "application/pdf"))
        assertTrue(DocumentDownloadPolicy.accepts("statement.csv", "text/csv; charset=utf-8"))
        assertTrue(DocumentDownloadPolicy.accepts("collection.json", "application/json"))
        assertTrue(DocumentDownloadPolicy.accepts("qr.png", "image/png"))
        assertTrue(DocumentDownloadPolicy.accepts("report.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
        assertFalse(DocumentDownloadPolicy.accepts("app.apk", "application/pdf"))
        assertFalse(DocumentDownloadPolicy.accepts("receipt.pdf", "application/vnd.android.package-archive"))
        assertFalse(DocumentDownloadPolicy.accepts("report.pdf.apk", "application/pdf"))
        assertFalse(DocumentDownloadPolicy.accepts("app.pdf", "application/octet-stream"))
        assertFalse(DocumentDownloadPolicy.accepts("../receipt.pdf", "application/pdf"))
    }

    @Test fun rejectsRedirectErrorsMimeSwitchesAndOversizedFiles() {
        assertTrue(DocumentDownloadPolicy.acceptsResponse(200, "report.pdf", "application/pdf", "application/pdf", 80))
        assertTrue(DocumentDownloadPolicy.acceptsResponse(200, "report.pdf", "application/pdf", "application/pdf", -1))
        listOf(301, 302, 307, 308, 403, 404, 500).forEach {
            assertFalse(DocumentDownloadPolicy.acceptsResponse(it, "report.pdf", "application/pdf", "application/pdf", 80))
        }
        assertFalse(DocumentDownloadPolicy.acceptsResponse(200, "report.pdf", "application/vnd.android.package-archive", "application/pdf", 80))
        assertFalse(DocumentDownloadPolicy.acceptsResponse(200, "report.png", "image/png", "application/pdf", 80))
        assertFalse(DocumentDownloadPolicy.acceptsResponse(200, "report.pdf", "application/pdf", "application/pdf", DocumentDownloadPolicy.MAX_BYTES + 1))
    }

    @Test fun keepsKnownExternalPaymentAndContactSchemesButBlocksUnknownInstallerRoutes() {
        listOf("https://example.com/help", "upi://pay?pa=merchant@ybl", "tez://upi/pay?pa=merchant@ybl",
            "phonepe://pay?pa=merchant@ybl", "paytmmp://pay?pa=merchant@ybl", "bhim://pay?pa=merchant@ybl",
            "tel:123456", "mailto:support@rasokart.com", "market://details?id=com.rasokart.app", "upi://pay?pa=merchant@ybl&tn=10%25"
        ).forEach { assertTrue(it, DocumentDownloadPolicy.isAllowedExternalNavigation(it)) }
        listOf("intent://install/#Intent;scheme=package;end", "http://example.test",
            "file:///sdcard/file.pdf", "content://provider/app", "unknown://install", "https://example.test/app.apk"
        ).forEach { assertFalse(it, DocumentDownloadPolicy.isAllowedExternalNavigation(it)) }
    }

    @Test fun xlsxWhitelistDoesNotAcceptGenericZipOrAndroidPackage() {
        fun valid(vararg entries: String): Boolean {
            val f = File.createTempFile("rk-sheet", ".part")
            try {
                ZipOutputStream(f.outputStream()).use { zip ->
                    entries.forEach { zip.putNextEntry(ZipEntry(it)); zip.write("synthetic".toByteArray()); zip.closeEntry() }
                }
                return DocumentDownloadPolicy.validContent(f, "sheet.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            } finally { f.delete() }
        }
        assertTrue(valid("[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"))
        assertFalse(valid("AndroidManifest.xml", "classes.dex"))
        assertFalse(valid("[Content_Types].xml", "xl/workbook.xml", "classes.dex"))
        assertFalse(valid("[Content_Types].xml", "xl/workbook.xml", "xl/embeddings/app.bin"))
    }

    @Test fun validatesDownloadedBytesBeforeSaving() {
        fun valid(bytes: ByteArray, name: String, mime: String): Boolean {
            val f = File.createTempFile("rk-test", ".part")
            return try { f.writeBytes(bytes); DocumentDownloadPolicy.validContent(f, name, mime) }
            finally { f.delete() }
        }
        assertTrue(valid("%PDF-1.7\n".toByteArray(), "x.pdf", "application/pdf"))
        assertTrue(valid("date,total\n2027-01-01,0\n".toByteArray(), "x.csv", "text/csv"))
        assertFalse(valid(byteArrayOf(0x50,0x4b,3,4), "x.pdf", "application/pdf"))
        assertFalse(valid(byteArrayOf(0x50,0x4b,3,4,0), "x.csv", "text/csv"))
        assertFalse(valid("<html>Not a download</html>".toByteArray(), "x.csv", "text/csv"))
    }
}
