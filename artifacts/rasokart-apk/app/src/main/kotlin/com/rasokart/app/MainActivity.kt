package com.rasokart.app

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.UUID

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: View
    private lateinit var webView: WebView
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private lateinit var progressBar: ProgressBar
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingDocument: StagedDocument? = null
    private var documentInProgress = false

    // Only a validated, locally staged document can reach the Android save picker.
    private val saveDocumentLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val pending = pendingDocument
            pendingDocument = null
            val destination = result.data?.data
            if (pending == null) {
                documentInProgress = false
                if (result.resultCode == RESULT_OK) {
                    Toast.makeText(this, "The staged document is no longer available. Download it again.", Toast.LENGTH_LONG).show()
                }
                return@registerForActivityResult
            }
            val staged = pending.file
            if (result.resultCode != RESULT_OK || destination == null) {
                staged.delete()
                documentInProgress = false
                return@registerForActivityResult
            }
            Thread {
                val saved = runCatching {
                    check(DocumentDownloadPolicy.validContent(staged, pending.name, pending.mime))
                    contentResolver.openOutputStream(destination, "w")?.use { out ->
                        staged.inputStream().use { it.copyTo(out) }
                    } ?: error("Cannot open export destination")
                }.isSuccess
                staged.delete()
                runOnUiThread {
                    documentInProgress = false
                    Toast.makeText(this, if (saved) "Document saved." else "Could not save document.", Toast.LENGTH_SHORT).show()
                }
            }.start()
        }


    // On-demand WebView permission callbacks (Play Store friendly — never blast all permissions on launch)
    private var locationDisclosureAccepted = false
    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null
    private var pendingCameraRequest: PermissionRequest? = null

    // Tracks an in-flight UIDAI RD Service capture request from WebView JS
    @Volatile
    private var pendingBioRequestId: String? = null

    // Thread-safe snapshot of the current top-level URL for @JavascriptInterface origin checks
    @Volatile
    private var currentPageUrl: String? = null

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            filePathCallback?.onReceiveValue(
                if (result.resultCode == RESULT_OK)
                    WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
                else null
            )
            filePathCallback = null
        }

    private val rdCaptureLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val reqId = pendingBioRequestId ?: return@registerForActivityResult
            pendingBioRequestId = null

            val pidData = result.data?.getStringExtra("PID_DATA")?.trim()
            if (result.resultCode == RESULT_OK && !pidData.isNullOrEmpty()) {
                deliverBiometricResult(reqId, pidData, null)
            } else {
                val err = result.data?.getStringExtra("DNC")
                    ?: result.data?.getStringExtra("DNR")
                    ?: "Fingerprint capture cancelled or RD Service returned no PID data."
                deliverBiometricResult(reqId, null, err)
            }
        }

    private val locationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
            val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
                grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
            val origin = pendingGeoOrigin
            val cb = pendingGeoCallback
            pendingGeoOrigin = null
            pendingGeoCallback = null
            if (origin != null && cb != null) {
                cb.invoke(origin, granted && isTrustedOrigin(origin), false)
            }
        }

    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val req = pendingCameraRequest
            pendingCameraRequest = null
            if (req != null) {
                if (granted && isTrustedOrigin(req.origin?.toString())) {
                    req.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    req.deny()
                }
            }
        }

    private val bluetoothPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (!granted) {
                Toast.makeText(this, "Grant Bluetooth permission to print receipts.", Toast.LENGTH_SHORT).show()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        // The result registry dispatches after onCreate. Restore the private staged
        // file reference first, including when Android recreates the process.
        pendingDocument = StagedDocument.restore(
            cacheDir,
            savedInstanceState?.getString(KEY_PENDING_DOCUMENT_FILE),
            savedInstanceState?.getString(KEY_PENDING_DOCUMENT_NAME),
            savedInstanceState?.getString(KEY_PENDING_DOCUMENT_MIME)
        )
        documentInProgress = pendingDocument != null

        // Banking-grade screen protection: prevent screenshots, screen recording, and Recents thumbnail leaks
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        )

        clearCacheOnFirstLaunch()

        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.root_container)
        webView       = findViewById(R.id.webview)
        swipeRefresh  = findViewById(R.id.swipe_refresh)
        progressBar   = findViewById(R.id.progress_bar)

        // Android 15 (API 35) edge-to-edge safe inset padding
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        setupWebView()
        setupSwipeRefresh()
        setupBackNavigation()

        if (savedInstanceState == null) {
            webView.loadUrl(APP_URL)
        } else {
            webView.restoreState(savedInstanceState)
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        })
    }

    private fun isTrustedOrigin(rawUrl: String?): Boolean {
        if (rawUrl.isNullOrBlank()) return false
        val uri = runCatching { Uri.parse(rawUrl) }.getOrNull() ?: return false
        return uri.scheme == "https" && uri.host?.lowercase() in TRUSTED_HOSTS &&
            uri.userInfo == null && (uri.port == -1 || uri.port == 443)
    }

    private fun clearCacheOnFirstLaunch() {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_CACHE_CLEARED, false)) {
            WebStorage.getInstance().deleteAllData()
            CookieManager.getInstance().removeAllCookies(null)
            prefs.edit().putBoolean(KEY_CACHE_CLEARED, true).apply()
        }
    }

    private fun hasLocationPermission(): Boolean {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun injectNativeBridgeShims(view: WebView, url: String?) {
        if (!isTrustedOrigin(url)) return
        val shimJs = """
            (function() {
              if (window.__rasokartBridgeInstalled) return;
              window.__rasokartBridgeInstalled = true;
              var pending = {};
              window.__rasokartBioResolve = function(id, xml) {
                var p = pending[id];
                if (p) { delete pending[id]; p.resolve(xml); }
              };
              window.__rasokartBioReject = function(id, msg) {
                var p = pending[id];
                if (p) { delete pending[id]; p.reject(new Error(msg || 'Biometric capture failed')); }
              };
              window.RasoKartBiometricBridge = {
                captureFingerprint: function(pidOptionsXml) {
                  return new Promise(function(resolve, reject) {
                    var id = 'bio_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
                    pending[id] = { resolve: resolve, reject: reject };
                    try {
                      window.RasoKartAndroidNative.startRdCapture(id, String(pidOptionsXml || ''));
                    } catch (e) {
                      delete pending[id];
                      reject(e);
                    }
                  });
                }
              };
              window.RasoKartPrinterBridge = {
                printReceipt: function(text) {
                  return window.RasoKartAndroidNative.printBluetoothReceipt(String(text || ''));
                },
                listPairedPrinters: function() {
                  return window.RasoKartAndroidNative.listPairedPrinters();
                }
              };
            })();
        """.trimIndent()
        view.evaluateJavascript(shimJs, null)
    }

    private fun deliverBiometricResult(requestId: String, pidXml: String?, errorMessage: String?) {
        val safeId = JSONObject.quote(requestId)
        val js = if (pidXml != null) {
            "window.__rasokartBioResolve && window.__rasokartBioResolve($safeId, ${JSONObject.quote(pidXml)});"
        } else {
            "window.__rasokartBioReject && window.__rasokartBioReject($safeId, ${JSONObject.quote(errorMessage ?: "Biometric capture failed")});"
        }
        runOnUiThread {
            if (isTrustedOrigin(webView.url)) {
                webView.evaluateJavascript(js, null)
            }
        }
    }

    private inner class AndroidNativeBridge {
        @JavascriptInterface
        fun startRdCapture(requestId: String, pidOptionsXml: String) {
            runOnUiThread {
                if (!isTrustedOrigin(webView.url)) {
                    deliverBiometricResult(requestId, null, "Untrusted origin")
                    return@runOnUiThread
                }
                if (pendingBioRequestId != null) {
                    deliverBiometricResult(requestId, null, "Another fingerprint scan is already in progress.")
                    return@runOnUiThread
                }
                pendingBioRequestId = requestId
                try {
                    val intent = Intent(ACTION_UIDAI_CAPTURE).apply {
                        putExtra("PID_OPTIONS", pidOptionsXml)
                    }
                    rdCaptureLauncher.launch(intent)
                } catch (_: ActivityNotFoundException) {
                    pendingBioRequestId = null
                    deliverBiometricResult(
                        requestId,
                        null,
                        "No UIDAI RD Service app found. Install Mantra MFS110 / Morpho L1 / Startek RD Service from Play Store."
                    )
                } catch (e: Exception) {
                    pendingBioRequestId = null
                    deliverBiometricResult(requestId, null, "RD Service launch error: ${e.message}")
                }
            }
        }

        @JavascriptInterface
        @SuppressLint("MissingPermission")
        fun listPairedPrinters(): String {
            if (!isTrustedOrigin(currentPageUrl)) return "[]"
            if (!hasBluetoothPermission()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    runOnUiThread { bluetoothPermissionLauncher.launch(Manifest.permission.BLUETOOTH_CONNECT) }
                }
                return "[]"
            }
            val adapter = getBluetoothAdapter() ?: return "[]"
            val arr = JSONArray()
            runCatching {
                adapter.bondedDevices?.forEach { dev ->
                    arr.put(JSONObject().apply {
                        put("name", dev.name ?: "Bluetooth Device")
                        put("address", dev.address ?: "")
                    })
                }
            }
            return arr.toString()
        }

        @JavascriptInterface
        @SuppressLint("MissingPermission")
        fun printBluetoothReceipt(receiptText: String): Boolean {
            if (!isTrustedOrigin(currentPageUrl)) return false
            if (receiptText.isBlank()) return false
            if (!hasBluetoothPermission()) {
                runOnUiThread {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        bluetoothPermissionLauncher.launch(Manifest.permission.BLUETOOTH_CONNECT)
                    } else {
                        Toast.makeText(this@MainActivity, "Grant Bluetooth permission to print receipts.", Toast.LENGTH_SHORT).show()
                    }
                }
                return false
            }
            val adapter = getBluetoothAdapter()
            if (adapter == null || !adapter.isEnabled) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Turn on Bluetooth and pair your 58mm thermal printer.", Toast.LENGTH_SHORT).show()
                }
                return false
            }

            runOnUiThread {
                if (!isTrustedOrigin(webView.url)) return@runOnUiThread
                Thread {
                    val bonded = runCatching { adapter.bondedDevices?.toList().orEmpty() }.getOrDefault(emptyList())
                    val printer: BluetoothDevice? =
                        bonded.firstOrNull { d ->
                            val n = (d.name ?: "").lowercase()
                            n.contains("print") || n.contains("mtp") || n.contains("pos") || n.contains("rpp") || n.contains("58") || n.contains("thermal")
                        } ?: bonded.firstOrNull()

                    if (printer == null) {
                        runOnUiThread {
                            Toast.makeText(this@MainActivity, "No paired Bluetooth thermal printer found.", Toast.LENGTH_SHORT).show()
                        }
                        return@Thread
                    }

                    val printed = runCatching {
                        val socket = printer.createRfcommSocketToServiceRecord(SPP_UUID)
                        socket.use { s ->
                            s.connect()
                            val out = s.outputStream
                            out.write(byteArrayOf(0x1B, 0x40))
                            out.write(receiptText.toByteArray(StandardCharsets.UTF_8))
                            out.write(byteArrayOf(0x0A, 0x0A, 0x0A))
                            out.flush()
                        }
                        true
                    }.getOrDefault(false)

                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            if (printed) "Receipt printed on ${printer.name ?: "thermal printer"}" else "Could not connect to thermal printer.",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }.start()
            }
            return true
        }
    }

    private fun hasBluetoothPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun getBluetoothAdapter(): BluetoothAdapter? {
        val mgr = getSystemService(BLUETOOTH_SERVICE) as? BluetoothManager
        return mgr?.adapter
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        with(webView.settings) {
            javaScriptEnabled        = true
            domStorageEnabled        = true
            databaseEnabled          = true
            allowFileAccess          = false
            allowContentAccess       = true
            setGeolocationEnabled(true)
            loadsImagesAutomatically = true
            mixedContentMode         = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode                = WebSettings.LOAD_DEFAULT
            userAgentString          = "$userAgentString RasoKartApp/2.2.2"
        }

        webView.addJavascriptInterface(AndroidNativeBridge(), "RasoKartAndroidNative")

        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                if (url != null && DocumentDownloadPolicy.isBlockedTarget(url)) {
                    view.stopLoading()
                    currentPageUrl = null
                    progressBar.visibility = View.GONE
                    Toast.makeText(this@MainActivity, "This download is not supported. Use Google Play for app updates.", Toast.LENGTH_SHORT).show()
                    return
                }
                currentPageUrl            = url
                progressBar.visibility    = View.VISIBLE
                swipeRefresh.isRefreshing = false
            }

            override fun onPageFinished(view: WebView, url: String?) {
                currentPageUrl            = url
                progressBar.visibility    = View.GONE
                swipeRefresh.isRefreshing = false
                injectNativeBridgeShims(view, url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                return when {
                    DocumentDownloadPolicy.isBlockedTarget(url) -> true
                    isTrustedOrigin(url) || url == "about:blank" -> false
                    DocumentDownloadPolicy.isAllowedExternalNavigation(url) -> {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                        true
                    }
                    else -> true
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePath: ValueCallback<Array<Uri>>,
                params: FileChooserParams
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = filePath
                return try {
                    fileChooserLauncher.launch(params.createIntent())
                    true
                } catch (_: Exception) {
                    filePathCallback = null
                    false
                }
            }

            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback
            ) {
                if (!isTrustedOrigin(origin)) {
                    callback.invoke(origin, false, false)
                    return
                }
                if (hasLocationPermission() && locationDisclosureAccepted) {
                    callback.invoke(origin, true, false)
                } else {
                    // A merchant must be told what is collected and why before the OS dialog.
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Location for assisted banking")
                        .setMessage("RasoKart requests your device location for the selected registration or verification workflow. Approximate or precise coordinates may be sent to RasoKart and the relevant banking/payment provider. You can decline; a location-dependent feature may not work.")
                        .setPositiveButton("Continue") { _, _ ->
                            if (!isTrustedOrigin(webView.url) || pendingGeoCallback != null) {
                                callback.invoke(origin, false, false)
                            } else {
                                locationDisclosureAccepted = true
                                if (hasLocationPermission()) {
                                    callback.invoke(origin, true, false)
                                } else {
                                    pendingGeoOrigin = origin
                                    pendingGeoCallback = callback
                                    locationPermissionLauncher.launch(
                                        arrayOf(
                                            Manifest.permission.ACCESS_COARSE_LOCATION,
                                            Manifest.permission.ACCESS_FINE_LOCATION,
                                        )
                                    )
                                }
                            }
                        }
                        .setNegativeButton("Not now") { _, _ -> callback.invoke(origin, false, false) }
                        .setOnCancelListener { callback.invoke(origin, false, false) }
                        .show()
                }
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                val allowed = arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                if (!isTrustedOrigin(request.origin?.toString())) {
                    request.deny()
                    return
                }
                val wantsCamera = request.resources.any { it in allowed }
                if (!wantsCamera) {
                    request.deny()
                    return
                }
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) ==
                    PackageManager.PERMISSION_GRANTED
                ) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    pendingCameraRequest?.deny()
                    pendingCameraRequest = request
                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
            if (!DocumentDownloadPolicy.isTrustedDocumentUrl(url) ||
                !DocumentDownloadPolicy.accepts(fileName, mimeType.orEmpty())) {
                Toast.makeText(this, "Only supported documents can be downloaded. App updates are through Google Play.", Toast.LENGTH_SHORT).show()
                return@setDownloadListener
            }
            if (documentInProgress) {
                Toast.makeText(this, "Please finish saving the previous document first.", Toast.LENGTH_SHORT).show()
                return@setDownloadListener
            }
            documentInProgress = true
            val cookie = CookieManager.getInstance().getCookie(url)
            Thread {
                var staged: File? = null
                val validated = runCatching {
                    val conn = URL(url).openConnection() as HttpURLConnection
                    try {
                        // Never delegate a redirecting response to DownloadManager.
                        conn.instanceFollowRedirects = false
                        conn.connectTimeout = 15_000
                        conn.readTimeout = 30_000
                        conn.setRequestProperty("User-Agent", userAgent)
                        if (!cookie.isNullOrBlank()) conn.setRequestProperty("Cookie", cookie)
                        val status = conn.responseCode
                        val responseMime = conn.contentType.orEmpty()
                        val responseName = URLUtil.guessFileName(url, conn.getHeaderField("Content-Disposition"), responseMime)
                        check(DocumentDownloadPolicy.acceptsResponse(status, responseName, responseMime, mimeType.orEmpty(), conn.contentLengthLong))
                        val tmp = File.createTempFile("rk-document-", ".part", cacheDir)
                        staged = tmp
                        conn.inputStream.use { input ->
                            tmp.outputStream().use { out ->
                                val buf = ByteArray(8192)
                                var total = 0L
                                while (true) {
                                    val count = input.read(buf)
                                    if (count < 0) break
                                    total += count
                                    check(total <= DocumentDownloadPolicy.MAX_BYTES)
                                    out.write(buf, 0, count)
                                }
                            }
                        }
                        check(DocumentDownloadPolicy.validContent(tmp, responseName, responseMime))
                        Triple(tmp, responseName, DocumentDownloadPolicy.normalizedMime(responseMime))
                    } finally {
                        conn.disconnect()
                    }
                }.getOrNull()
                runOnUiThread {
                    if (validated == null || isFinishing || isDestroyed) {
                        staged?.delete()
                        documentInProgress = false
                        if (!isFinishing && !isDestroyed) Toast.makeText(this, "Document unavailable or rejected.", Toast.LENGTH_SHORT).show()
                    } else {
                        val (tmp, name, mime) = validated
                        pendingDocument = StagedDocument(tmp, name, mime)
                        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = mime
                            putExtra(Intent.EXTRA_TITLE, name)
                        }
                        runCatching { saveDocumentLauncher.launch(intent) }.onFailure {
                            pendingDocument = null
                            tmp.delete()
                            documentInProgress = false
                            Toast.makeText(this, "Unable to open document save picker.", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }.start()
        }
    }

    override fun onDestroy() {
        // A configuration change or process recreation must not delete the
        // document while the external save picker is still active.
        if (isFinishing) pendingDocument?.file?.delete()
        pendingDocument = null
        super.onDestroy()
    }

    private fun setupSwipeRefresh() {
        swipeRefresh.setColorSchemeColors(getColor(R.color.accent_gold))
        swipeRefresh.setOnRefreshListener { webView.reload() }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
        pendingDocument?.let {
            outState.putString(KEY_PENDING_DOCUMENT_FILE, it.file.name)
            outState.putString(KEY_PENDING_DOCUMENT_NAME, it.name)
            outState.putString(KEY_PENDING_DOCUMENT_MIME, it.mime)
        }
    }

    companion object {
        private const val KEY_PENDING_DOCUMENT_FILE = "rk.pending.document.file"
        private const val KEY_PENDING_DOCUMENT_NAME = "rk.pending.document.name"
        private const val KEY_PENDING_DOCUMENT_MIME = "rk.pending.document.mime"
        private const val APP_URL              = "https://rasokart.com"
        private const val PREFS_NAME           = "rasokart_prefs"
        private const val KEY_CACHE_CLEARED    = "cache_cleared_v4"
        private const val ACTION_UIDAI_CAPTURE = "in.gov.uidai.rdservice.fp.CAPTURE"
        private val SPP_UUID: UUID             = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
        private val TRUSTED_HOSTS              = setOf("rasokart.com", "www.rasokart.com", "superadmin.rasokart.com")
    }
}
