import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ipv4HttpRequest } from "./ipv4HttpRequest";

describe("ipv4HttpRequest — forced IPv4 transport for IP-whitelisted upstreams", () => {
  const servers: http.Server[] = [];

  after(async () => {
    await Promise.all(
      servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))),
    );
  });

  it("sends JSON POST over IPv4 and preserves headers & status", async () => {
    let seenRemoteFamily = "";
    let seenApiKey = "";
    let seenBody = "";

    const srv = http.createServer((req, res) => {
      seenRemoteFamily = req.socket.remoteFamily ?? "";
      seenApiKey = String(req.headers["x-api-key"] ?? "");
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        seenBody = Buffer.concat(chunks).toString("utf8");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: true, data: { ok: 1 } }));
      });
    });
    servers.push(srv);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const { port } = srv.address() as { port: number };

    const res = await ipv4HttpRequest(`http://127.0.0.1:${port}/api/v1/test`, {
      method: "POST",
      headers: { "X-API-KEY": "test_key_123", "Content-Type": "application/json" },
      body: JSON.stringify({ hello: "world" }),
      timeoutMs: 5_000,
    });

    assert.equal(res.status, 200);
    assert.equal(res.ok, true);
    assert.equal(seenRemoteFamily, "IPv4");
    assert.equal(seenApiKey, "test_key_123");
    assert.deepEqual(JSON.parse(seenBody), { hello: "world" });
    assert.deepEqual(JSON.parse(res.text), { status: true, data: { ok: 1 } });
  });

  it("serializes multipart FormData cleanly for BBPS endpoints over IPv4", async () => {
    let seenContentType = "";
    let seenBody = "";

    const srv = http.createServer((req, res) => {
      seenContentType = String(req.headers["content-type"] ?? "");
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        seenBody = Buffer.concat(chunks).toString("utf8");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: true }));
      });
    });
    servers.push(srv);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const { port } = srv.address() as { port: number };

    const form = new FormData();
    form.append("cat_id", "12");
    form.append("biller_id", "JVVNL0000RAJ01");

    const res = await ipv4HttpRequest(`http://127.0.0.1:${port}/api/v1/bbps2/viewbill`, {
      method: "POST",
      headers: { "X-API-KEY": "bbps_key" },
      form,
      timeoutMs: 5_000,
    });

    assert.equal(res.ok, true);
    assert.match(seenContentType, /^multipart\/form-data; boundary=/);
    assert.match(seenBody, /name="cat_id"[\s\S]*12/);
    assert.match(seenBody, /name="biller_id"[\s\S]*JVVNL0000RAJ01/);
  });

  it("rejects with AbortError when upstream exceeds timeoutMs", async () => {
    const srv = http.createServer((_req, _res) => {
      // intentionally hang
    });
    servers.push(srv);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const { port } = srv.address() as { port: number };

    await assert.rejects(
      () => ipv4HttpRequest(`http://127.0.0.1:${port}/slow`, { timeoutMs: 80 }),
      (err: any) => err?.name === "AbortError",
    );
  });
});
