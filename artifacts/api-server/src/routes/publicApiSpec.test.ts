import assert from "node:assert/strict";
import test from "node:test";
import { publicApiSpec, publicPostman } from "./publicApiSpec";

const input = {
  openapi: "3.1.0",
  info: {version: "0.1.0"},
  paths: {
    "/healthz": {get: {operationId: "health", example: "strip-this"}},
    "/auth/login": {post: {operationId: "merchantLogin", requestBody: {required: true, content: {"application/json": {schema: {type: "object"}}}}}},
    "/transactions": {get: {operationId: "list", responses: {"200": {$ref: "#/components/schemas/Txn"}}}, delete: {operationId: "privateDelete"}},
    "/admin/transactions": {get: {operationId: "adminList"}},
    "/iam/audit": {get: {operationId: "audit"}},
  },
  components: {schemas: {Txn: {properties: {item: {$ref: "#/components/schemas/Amount"}}}, Amount: {type: "number"}, InternalOnly: {type: "string"}}},
};

test("publishes only explicitly listed methods and recursively required schemas", () => {
  const spec = publicApiSpec(input);
  assert.deepEqual(Object.keys(spec.paths).sort(), ["/auth/login", "/healthz", "/transactions"]);
  assert.deepEqual(Object.keys(spec.paths["/transactions"] as object), ["get"]);
  assert.deepEqual(Object.keys(spec.components.schemas).sort(), ["Amount", "Txn"]);
  assert.equal(JSON.stringify(spec).includes("strip-this"), false);
});

test("Postman shares the same allowlist; it does not target production by default", () => {
  const spec = publicApiSpec(input);
  const postman = publicPostman(spec);
  assert.equal(postman.item.length, 3);
  assert.equal(postman.variable.find(i => i.key === "base_url")?.value, "");
  const login = postman.item.find(i => i.request.url === "{{base_url}}/auth/login")?.request;
  assert.equal(login?.auth, undefined);
  assert.deepEqual(login?.header, [{key: "Content-Type", value: "application/json", type: "text"}]);
  assert.equal((login?.body as {raw: string}).raw, "{{merchant_request_json}}");
  assert.equal(postman.item.find(i => i.request.url === "{{base_url}}/transactions")?.request.body, undefined);
  assert.ok(postman.item.find(i => i.request.url === "{{base_url}}/transactions")?.request.auth);
});

test("rejects an unsupported schema reference instead of serving an unfiltered document", () => {
  assert.throws(() => publicApiSpec({paths: {"/healthz": {get: {$ref: "https://example.invalid/private-schema"}}}}), /Unsupported public documentation reference/);
});
