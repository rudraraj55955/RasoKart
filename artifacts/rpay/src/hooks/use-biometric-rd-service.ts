import { useState, useCallback } from "react";

export interface BiometricCapturePayload {
  latitude: number;
  longitude: number;
  dc: string;
  ci: string;
  hmac: string;
  mc: string;
  dpId: string;
  PidDatatype: string;
  Piddata: string;
  rdsId: string;
  rdsVer: string;
  sessionKey: string;
  mi: string;
  errInfo: string;
  errCode: string;
  fCount: string;
  fType: string;
  iCount: string;
  iType: string;
  pCount: string;
  pType: string;
  srno: string;
  qScore: string;
  nmPoints: string;
  sysid: string;
  ts: string;
}

export interface DiscoveredRdDevice {
  endpointUrl: string;
  capturePath: string;
  info: string;
  status: string;
}

declare global {
  interface Window {
    /** Native Android WebView bridge injected by rasokart-apk v2.0 for OTG RD Service capture */
    RasoKartBiometricBridge?: {
      captureFingerprint?: (pidOptionsXml: string) => Promise<string> | string;
    };
  }
}

export function buildPidOptionsXml(opts?: { otp?: string; wadh?: string; fType?: "0" | "2" }): string {
  const fType = opts?.fType ?? "2";
  const otpAttr = opts?.otp ? ` otp="${opts.otp.replace(/"/g, "")}"` : "";
  const wadhAttr = opts?.wadh ? ` wadh="${opts.wadh.replace(/"/g, "")}"` : "";
  return (
    `<PidOptions ver="1.0">` +
    `<Opts fCount="1" fType="${fType}" iCount="0" iType="0" pCount="0" pType="0" ` +
    `format="0" pidVer="2.0" timeout="20000" posh="UNKNOWN" env="P"${otpAttr}${wadhAttr} />` +
    `<CustOpts><Param name="mantrakey" value="" /></CustOpts>` +
    `</PidOptions>`
  );
}

/**
 * Parses standard UIDAI <PidData> XML returned by Mantra / Morpho / Startek RD Services
 * into the exact 24 flat fields required by CodeCrafts AEPS Bank 5 & DMT APIs.
 */
export function parsePidDataXml(
  xml: string,
  coords: { latitude: number; longitude: number },
): { ok: true; payload: BiometricCapturePayload } | { ok: false; error: string } {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, "text/xml");
    const resp = doc.querySelector("Resp");
    const deviceInfo = doc.querySelector("DeviceInfo");
    const skey = doc.querySelector("Skey");
    const hmac = doc.querySelector("Hmac");
    const data = doc.querySelector("Data");

    if (!resp || !deviceInfo || !skey || !hmac || !data) {
      return { ok: false, error: "Invalid RD Service PID XML response." };
    }

    const errCode = resp.getAttribute("errCode") ?? "";
    const errInfo = resp.getAttribute("errInfo") ?? "Unknown device error";
    if (errCode !== "0") {
      return { ok: false, error: `Fingerprint capture failed (${errCode}): ${errInfo}` };
    }

    const params = Array.from(doc.querySelectorAll("additional_info Param"));
    const findParam = (names: string[]) => {
      for (const n of names) {
        const match = params.find((p) => (p.getAttribute("name") || "").toLowerCase() === n.toLowerCase());
        if (match?.getAttribute("value")) return match.getAttribute("value")!;
      }
      return "";
    };

    const payload: BiometricCapturePayload = {
      latitude: coords.latitude,
      longitude: coords.longitude,
      dc: deviceInfo.getAttribute("dc") ?? "",
      ci: skey.getAttribute("ci") ?? "",
      hmac: (hmac.textContent ?? "").trim(),
      mc: deviceInfo.getAttribute("mc") ?? "",
      dpId: deviceInfo.getAttribute("dpId") ?? "",
      PidDatatype: data.getAttribute("type") ?? "X",
      Piddata: (data.textContent ?? "").trim(),
      rdsId: deviceInfo.getAttribute("rdsId") ?? "",
      rdsVer: deviceInfo.getAttribute("rdsVer") ?? "",
      sessionKey: (skey.textContent ?? "").trim(),
      mi: deviceInfo.getAttribute("mi") ?? "",
      errInfo,
      errCode,
      fCount: resp.getAttribute("fCount") ?? "1",
      fType: resp.getAttribute("fType") ?? "2",
      iCount: resp.getAttribute("iCount") ?? "0",
      iType: resp.getAttribute("iType") ?? "0",
      pCount: resp.getAttribute("pCount") ?? "0",
      pType: resp.getAttribute("pType") ?? "0",
      srno: findParam(["srno", "serial_number", "DeviceSerialNo"]) || deviceInfo.getAttribute("dc") || "UNKNOWN",
      qScore: resp.getAttribute("qScore") ?? "75",
      nmPoints: resp.getAttribute("nmPoints") ?? "35",
      sysid: findParam(["sysid", "SystemId"]) || "RASOKART-WEB",
      ts: findParam(["ts", "timestamp"]) || new Date().toISOString(),
    };

    if (!payload.Piddata || !payload.sessionKey || !payload.hmac) {
      return { ok: false, error: "Incomplete biometric capture from RD Service. Please scan again." };
    }

    return { ok: true, payload };
  } catch (err: any) {
    return { ok: false, error: `Failed to parse PID XML: ${err?.message ?? "unknown"}` };
  }
}

export async function getBrowserCoordinates(): Promise<{ latitude: number; longitude: number }> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return { latitude: 28.6139, longitude: 77.209 };
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: Number(pos.coords.latitude.toFixed(6)), longitude: Number(pos.coords.longitude.toFixed(6)) }),
      () => resolve({ latitude: 28.6139, longitude: 77.209 }),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60_000 },
    );
  });
}

/**
 * Discovers local Mantra / Morpho / Startek RD Service on ports 11100–11120
 * and captures fresh UIDAI PID XML (or invokes Android WebView Native Bridge when inside rasokart-apk).
 */
export function useBiometricRDService() {
  const [device, setDevice] = useState<DiscoveredRdDevice | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const discoverDevice = useCallback(async (): Promise<DiscoveredRdDevice | null> => {
    setDiscovering(true);
    setLastError(null);
    try {
      if (window.RasoKartBiometricBridge?.captureFingerprint) {
        const nativeDev: DiscoveredRdDevice = {
          endpointUrl: "android://rdservice",
          capturePath: "/capture",
          info: "Android OTG RD Service Bridge",
          status: "READY",
        };
        setDevice(nativeDev);
        return nativeDev;
      }

      const protocols = ["https", "http"];
      for (const proto of protocols) {
        for (let port = 11100; port <= 11120; port++) {
          const base = `${proto}://127.0.0.1:${port}`;
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 700);
          try {
            const res = await fetch(base, { method: "RDSERVICE", signal: controller.signal });
            if (!res.ok) continue;
            const xml = await res.text();
            if (!xml.includes("RDService")) continue;

            const doc = new DOMParser().parseFromString(xml, "text/xml");
            const rd = doc.querySelector("RDService");
            const status = (rd?.getAttribute("status") ?? "NOTREADY").toUpperCase();
            const info = rd?.getAttribute("info") ?? `RD Service (Port ${port})`;
            const capIface = Array.from(doc.querySelectorAll("Interface")).find(
              (el) => (el.getAttribute("id") || "").toUpperCase() === "CAPTURE",
            );
            const capturePath = capIface?.getAttribute("path") || "/rd/capture";

            if (status === "READY") {
              const found: DiscoveredRdDevice = { endpointUrl: base, capturePath, info, status };
              setDevice(found);
              return found;
            }
          } catch {
            // Try next port
          } finally {
            clearTimeout(t);
          }
        }
      }

      setDevice(null);
      setLastError("No READY RD Service found on ports 11100–11120. Plug in Mantra/Morpho/Startek scanner and start RD Service.");
      return null;
    } finally {
      setDiscovering(false);
    }
  }, []);

  const captureFingerprint = useCallback(
    async (opts?: { otp?: string; wadh?: string; fType?: "0" | "2" }): Promise<
      { ok: true; payload: BiometricCapturePayload } | { ok: false; error: string }
    > => {
      setCapturing(true);
      setLastError(null);
      try {
        const coords = await getBrowserCoordinates();
        const pidOptions = buildPidOptionsXml(opts);

        // 1. Native Android Bridge (rasokart-apk v2.0)
        if (window.RasoKartBiometricBridge?.captureFingerprint) {
          const rawXml = await window.RasoKartBiometricBridge.captureFingerprint(pidOptions);
          const parsed = parsePidDataXml(rawXml, coords);
          if (!parsed.ok) setLastError(parsed.error);
          return parsed;
        }

        // 2. Desktop local RD Service HTTP/HTTPS
        const activeDev = device ?? (await discoverDevice());
        if (!activeDev) {
          const err = "Biometric scanner not detected. Connect Mantra/Morpho/Startek RD Service and retry.";
          setLastError(err);
          return { ok: false, error: err };
        }

        const captureUrl = activeDev.capturePath.startsWith("http")
          ? activeDev.capturePath
          : `${activeDev.endpointUrl}${activeDev.capturePath.startsWith("/") ? "" : "/"}${activeDev.capturePath}`;

        const res = await fetch(captureUrl, {
          method: "CAPTURE",
          headers: { "Content-Type": "text/xml; charset=utf-8" },
          body: pidOptions,
        });
        const xml = await res.text();
        const parsed = parsePidDataXml(xml, coords);
        if (!parsed.ok) setLastError(parsed.error);
        return parsed;
      } catch (err: any) {
        const msg = `RD Service capture failed: ${err?.message ?? "device communication error"}`;
        setLastError(msg);
        return { ok: false, error: msg };
      } finally {
        setCapturing(false);
      }
    },
    [device, discoverDevice],
  );

  return { device, discovering, capturing, lastError, discoverDevice, captureFingerprint };
}
