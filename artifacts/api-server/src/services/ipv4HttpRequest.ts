import http from "node:http";
import https from "node:https";
import { URL } from "node:url";

export interface Ipv4HttpOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  headers?: Record<string, string>;
  body?: string | Buffer;
  form?: FormData;
  timeoutMs?: number;
}

export interface Ipv4HttpResponse {
  status: number;
  ok: boolean;
  text: string;
}

/**
 * Performs an HTTP/HTTPS request strictly over IPv4 (`family: 4`).
 *
 * Dual-stack VPS hosts (e.g. Hetzner) prefer IPv6 by default when using Node's
 * global `fetch()` (undici), causing IP-whitelisted banking partners such as
 * CodeCrafts DigiSoft to reject calls with `Unauthorized IP (2a01:...)` even
 * when the server's static IPv4 address is whitelisted.
 */
export async function ipv4HttpRequest(
  rawUrl: string,
  options: Ipv4HttpOptions = {},
): Promise<Ipv4HttpResponse> {
  const url = new URL(rawUrl);
  const method = options.method ?? "GET";
  const timeoutMs = options.timeoutMs ?? 25_000;
  const headers: Record<string, string> = { ...(options.headers ?? {}) };

  let payload: Buffer | undefined;
  if (options.form) {
    // Use Web Fetch Request serialization to produce an exact RFC 7578 multipart boundary
    const serialized = new Request("http://localhost.invalid", {
      method: "POST",
      body: options.form,
    });
    const ct = serialized.headers.get("content-type");
    if (ct) headers["Content-Type"] = ct;
    payload = Buffer.from(await serialized.arrayBuffer());
  } else if (options.body !== undefined) {
    payload = Buffer.isBuffer(options.body)
      ? options.body
      : Buffer.from(options.body, "utf8");
  }

  if (payload !== undefined) {
    headers["Content-Length"] = String(payload.byteLength);
  }

  const transport = url.protocol === "http:" ? http : https;

  return new Promise<Ipv4HttpResponse>((resolve, reject) => {
    let settled = false;
    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port ? Number(url.port) : undefined,
        path: `${url.pathname}${url.search}`,
        method,
        headers,
        family: 4,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const status = res.statusCode ?? 0;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        });
      },
    );

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const abortErr = new Error(`Request timed out after ${timeoutMs}ms`);
      abortErr.name = "AbortError";
      req.destroy(abortErr);
      reject(abortErr);
    }, timeoutMs);

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}
