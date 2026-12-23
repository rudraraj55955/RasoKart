/*!
 * RasoKart Drop-In UPI Checkout SDK v2.0
 * https://rasokart.com
 *
 * CSP & X-Frame-Options: DENY compliant — opens a secure origin-isolated
 * RasoKart checkout window with live postMessage callbacks and automatic
 * redirect fallback when popups are blocked.
 */
(function (global) {
  "use strict";

  var SAFE_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
  var DEFAULT_ORIGIN = (function () {
    try {
      var script = document.currentScript;
      if (script && script.src) {
        var u = new URL(script.src);
        if (u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1") {
          return u.origin;
        }
      }
    } catch (_) {}
    return "https://rasokart.com";
  })();

  var activeSession = null;

  function sanitizeOrigin(customOrigin) {
    if (!customOrigin) return DEFAULT_ORIGIN;
    try {
      var u = new URL(String(customOrigin));
      if (u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1") {
        return u.origin;
      }
    } catch (_) {}
    return DEFAULT_ORIGIN;
  }

  function buildCheckoutUrl(opts, origin) {
    if (opts.slug) {
      if (!SAFE_ID_RE.test(String(opts.slug))) {
        throw new Error("RasoKartCheckout: invalid payment link slug");
      }
      return origin + "/pay/" + encodeURIComponent(String(opts.slug)) + "?embed=1";
    }
    if (opts.qrId != null) {
      if (!SAFE_ID_RE.test(String(opts.qrId))) {
        throw new Error("RasoKartCheckout: invalid qrId");
      }
      return origin + "/qr/" + encodeURIComponent(String(opts.qrId));
    }
    if (opts.vaId != null) {
      if (!SAFE_ID_RE.test(String(opts.vaId))) {
        throw new Error("RasoKartCheckout: invalid vaId");
      }
      return origin + "/va/" + encodeURIComponent(String(opts.vaId));
    }
    throw new Error("RasoKartCheckout.open requires slug, qrId, or vaId");
  }

  function removeBackdrop(backdrop) {
    if (backdrop && backdrop.parentNode) {
      backdrop.parentNode.removeChild(backdrop);
    }
  }

  function createBackdrop(onFocus, onCancel) {
    var el = document.createElement("div");
    el.setAttribute("data-rasokart-checkout-backdrop", "1");
    el.style.cssText =
      "position:fixed;inset:0;z-index:2147483646;background:rgba(2,6,23,0.72);" +
      "backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;" +
      "padding:16px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;";

    var card = document.createElement("div");
    card.style.cssText =
      "width:100%;max-width:380px;border-radius:16px;background:#0b1224;color:#f8fafc;" +
      "border:1px solid rgba(56,189,248,0.28);box-shadow:0 24px 60px rgba(0,0,0,0.55);" +
      "padding:24px;text-align:center;";

    var title = document.createElement("div");
    title.textContent = "RasoKart Secure UPI Checkout";
    title.style.cssText = "font-size:16px;font-weight:700;margin-bottom:8px;";

    var desc = document.createElement("div");
    desc.textContent = "Complete your payment in the open RasoKart window. Status updates automatically.";
    desc.style.cssText = "font-size:13px;color:#94a3b8;line-height:1.5;margin-bottom:18px;";

    var actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:10px;justify-content:center;";

    var focusBtn = document.createElement("button");
    focusBtn.type = "button";
    focusBtn.textContent = "Focus Checkout";
    focusBtn.style.cssText =
      "flex:1;padding:10px 14px;border-radius:10px;border:none;cursor:pointer;" +
      "background:linear-gradient(135deg,#2563eb,#06b6d4);color:#fff;font-weight:600;font-size:13px;";
    focusBtn.onclick = onFocus;

    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "Cancel";
    closeBtn.style.cssText =
      "padding:10px 14px;border-radius:10px;border:1px solid rgba(148,163,184,0.3);cursor:pointer;" +
      "background:transparent;color:#cbd5e1;font-weight:500;font-size:13px;";
    closeBtn.onclick = onCancel;

    actions.appendChild(focusBtn);
    actions.appendChild(closeBtn);
    card.appendChild(title);
    card.appendChild(desc);
    card.appendChild(actions);
    el.appendChild(card);
    document.body.appendChild(el);
    return el;
  }

  function closeActive(reason) {
    if (!activeSession) return;
    var s = activeSession;
    activeSession = null;
    if (s.pollId) clearInterval(s.pollId);
    global.removeEventListener("message", s.onMessage);
    global.removeEventListener("keydown", s.onKeydown);
    removeBackdrop(s.backdrop);
    try {
      if (s.popup && !s.popup.closed) s.popup.close();
    } catch (_) {}
    if (!s.settled && typeof s.onClose === "function") {
      try { s.onClose({ reason: reason || "closed" }); } catch (_) {}
    }
  }

  function open(options) {
    var opts = options || {};
    closeActive("replaced");

    var origin = sanitizeOrigin(opts.baseUrl);
    var url = buildCheckoutUrl(opts, origin);

    if (opts.mode === "redirect") {
      global.location.href = url;
      return;
    }

    var w = 460;
    var h = 740;
    var left = Math.max(0, Math.round((global.screen.width - w) / 2));
    var top = Math.max(0, Math.round((global.screen.height - h) / 2));
    var features =
      "popup=yes,width=" + w + ",height=" + h + ",left=" + left + ",top=" + top +
      ",resizable=yes,scrollbars=yes";

    var popup = null;
    try {
      popup = global.open(url, "rasokart_checkout", features);
    } catch (_) {}

    if (!popup || popup.closed) {
      // Graceful fallback when mobile browsers or WebViews block popups
      global.location.href = url;
      return;
    }

    var session = {
      origin: origin,
      popup: popup,
      backdrop: null,
      pollId: null,
      settled: false,
      onClose: opts.onClose,
      onMessage: null,
      onKeydown: null,
    };

    session.onMessage = function (event) {
      if (event.origin !== session.origin) return;
      var data = event.data;
      if (!data || data.source !== "rasokart_checkout") return;

      if (data.type === "rasokart:payment_success") {
        session.settled = true;
        closeActive("success");
        if (typeof opts.onSuccess === "function") {
          try { opts.onSuccess(data); } catch (_) {}
        }
      } else if (data.type === "rasokart:payment_failed") {
        if (typeof opts.onFailure === "function") {
          try { opts.onFailure(data); } catch (_) {}
        }
      } else if (data.type === "rasokart:close") {
        closeActive("user_closed");
      }
    };

    session.onKeydown = function (e) {
      if (e.key === "Escape") closeActive("escape");
    };

    session.backdrop = createBackdrop(
      function () {
        try { if (session.popup && !session.popup.closed) session.popup.focus(); } catch (_) {}
      },
      function () { closeActive("cancelled"); }
    );

    session.pollId = setInterval(function () {
      if (!session.popup || session.popup.closed) {
        closeActive("popup_closed");
      }
    }, 600);

    global.addEventListener("message", session.onMessage);
    global.addEventListener("keydown", session.onKeydown);
    activeSession = session;
  }

  global.RasoKartCheckout = {
    version: "2.0.0",
    open: open,
    close: function () { closeActive("programmatic"); },
  };
})(typeof window !== "undefined" ? window : globalThis);
