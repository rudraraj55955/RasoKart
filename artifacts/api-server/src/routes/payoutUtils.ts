import { Router } from "express";
import { requireAuth } from "../middlewares/auth";
import {
  normalizeIfsc,
  isValidIfsc,
  mapRazorpayIfscPayload,
  extractJsonFromVisionText,
  type IfscLookupResult,
} from "../helpers/payoutUtilsLogic";

const router = Router();
router.use(requireAuth);

const IFSC_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const IFSC_CACHE_MAX_ENTRIES = 2000;
const ifscCache = new Map<string, { value: IfscLookupResult; expiresAt: number }>();

function getCachedIfsc(code: string): IfscLookupResult | null {
  const hit = ifscCache.get(code);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    ifscCache.delete(code);
    return null;
  }
  return hit.value;
}

function setCachedIfsc(code: string, value: IfscLookupResult): void {
  if (ifscCache.size >= IFSC_CACHE_MAX_ENTRIES) {
    const oldestKey = ifscCache.keys().next().value;
    if (oldestKey) ifscCache.delete(oldestKey);
  }
  ifscCache.set(code, { value, expiresAt: Date.now() + IFSC_CACHE_TTL_MS });
}

/**
 * GET /api/payout-utils/ifsc/:code
 * Server-side proxy + cache for Indian IFSC lookup (avoids browser CORS/CSP issues).
 */
router.get("/ifsc/:code", async (req, res) => {
  const code = normalizeIfsc(String(req.params["code"] ?? ""));
  if (!isValidIfsc(code)) {
    res.status(400).json({ valid: false, ifsc: code, error: "Invalid IFSC format (expected 11 chars like HDFC0001234)" });
    return;
  }

  const cached = getCachedIfsc(code);
  if (cached) {
    res.json({ ...cached, cached: true });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`https://ifsc.razorpay.com/${encodeURIComponent(code)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);

    if (resp.status === 404) {
      const notFound: IfscLookupResult = { valid: false, ifsc: code, error: "IFSC code not found in RBI directory" };
      setCachedIfsc(code, notFound);
      res.status(404).json(notFound);
      return;
    }

    if (!resp.ok) {
      res.status(502).json({ valid: false, ifsc: code, error: "IFSC directory temporarily unavailable" });
      return;
    }

    const payload = (await resp.json()) as Record<string, unknown>;
    const mapped = mapRazorpayIfscPayload(code, payload);
    setCachedIfsc(code, mapped);
    res.json(mapped);
  } catch {
    res.status(502).json({ valid: false, ifsc: code, error: "Could not verify IFSC right now" });
  }
});

/**
 * POST /api/payout-utils/scan-image
 * Extracts Indian bank / UPI payout details from an uploaded screenshot, passbook,
 * or cancelled cheque image when server vision OCR (`GEMINI_API_KEY`) is available.
 */
router.post("/scan-image", async (req, res) => {
  const { imageBase64, mimeType } = (req.body ?? {}) as { imageBase64?: string; mimeType?: string };
  if (!imageBase64 || typeof imageBase64 !== "string") {
    res.status(400).json({ ok: false, error: "imageBase64 is required" });
    return;
  }

  const cleanedBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "").trim();
  if (cleanedBase64.length > 5_500_000) {
    res.status(413).json({ ok: false, error: "Image is too large (max ~4MB)" });
    return;
  }

  const apiKey = (process.env["GEMINI_API_KEY"] ?? "").trim();
  if (!apiKey) {
    res.status(503).json({
      ok: false,
      ocrUnavailable: true,
      error: "Image OCR is not configured on this server yet. Use UPI QR scan or 1-tap Smart Paste.",
    });
    return;
  }

  const safeMime =
    typeof mimeType === "string" && /^image\/(png|jpeg|jpg|webp|heic)$/i.test(mimeType)
      ? mimeType
      : "image/jpeg";

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const geminiResp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text:
                    "Extract Indian bank/UPI payout details from this image (bank passbook, cancelled cheque, WhatsApp screenshot, or UPI QR). " +
                    "Return ONLY valid JSON with keys: beneficiaryName, accountNumber, ifsc, bankName, upiId, mobile, amount, rawText. " +
                    "Use null for any field not clearly visible. Do not guess digits.",
                },
                {
                  inline_data: {
                    mime_type: safeMime,
                    data: cleanedBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: { temperature: 0 },
        }),
      },
    );
    clearTimeout(timer);

    if (!geminiResp.ok) {
      res.status(502).json({ ok: false, error: "Image OCR provider returned an error" });
      return;
    }

    const data = (await geminiResp.json()) as any;
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const extracted = extractJsonFromVisionText(String(text));
    if (!extracted) {
      res.status(422).json({ ok: false, error: "Could not read clear bank or UPI details from this image" });
      return;
    }

    res.json({ ok: true, fields: extracted });
  } catch {
    res.status(502).json({ ok: false, error: "Image scan timed out — try a clearer photo or paste text" });
  }
});

export default router;
