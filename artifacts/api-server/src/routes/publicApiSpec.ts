// The canonical spec still drives internal generation. Only these reviewed
// method/path pairs can appear in anonymous developer documentation.
const approved = {
  "/healthz": ["get"],
  "/auth/login": ["post"],
  "/auth/me": ["get"],
  "/auth/logout": ["post"],
  "/auth/merchant/otp/request": ["post"],
  "/auth/merchant/otp/verify": ["post"],
  "/auth/merchant/password/forgot": ["post"],
  "/auth/merchant/password/reset": ["post"],
  "/transactions": ["get"],
  "/transactions/{id}": ["get"],
  "/qr-codes": ["get", "post"],
  "/qr-codes/{id}": ["get"],
  "/virtual-accounts": ["get", "post"],
  "/payment-links": ["get", "post"],
  "/ledger": ["get"],
  "/settlements": ["get"],
  "/withdrawals": ["get", "post"],
  "/withdrawals/{id}": ["get"],
  "/payout-beneficiaries": ["get", "post"],
  "/payout-beneficiaries/{id}": ["get", "delete"],
  "/merchant/payin/status": ["get"],
  "/merchant/payin/orders": ["post"],
  "/merchant/payin/orders/{publicOrderId}": ["get"],
} as const;

const anonymous = new Set([
  "get /healthz", "post /auth/login", "post /auth/merchant/otp/request",
  "post /auth/merchant/otp/verify", "post /auth/merchant/password/forgot",
  "post /auth/merchant/password/reset",
]);
type Obj = Record<string, unknown>;
function object(value: unknown): Obj {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
}
const omitted = new Set(["example", "examples", "externalDocs", "operationRef", "operationId"]);
function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(object(value)).filter(([key]) =>
    !omitted.has(key) && !key.startsWith("x-")).map(([key, item]) => [key, clean(item)]));
}

export function publicApiSpec(input: unknown) {
  const spec = object(input), allPaths = object(spec.paths);
  const paths: Obj = {}, schemas: Obj = {};
  for (const [name, methods] of Object.entries(approved)) {
    const path = object(allPaths[name]), picked: Obj = {};
    for (const method of methods) {
      if (!path[method]) continue;
      const op = object(clean(path[method]));
      delete op.servers;
      delete op.callbacks;
      if (!op.security) op.security = anonymous.has(method + " " + name) ? [] : [{ bearerAuth: [] }];
      op.operationId = object(path[method]).operationId;
      picked[method] = op;
    }
    if (Object.keys(picked).length) {
      if (path.parameters) picked.parameters = clean(path.parameters);
      paths[name] = picked;
    }
  }
  const src = object(object(spec.components).schemas);
  function refs(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(refs); return; }
    if (!value || typeof value !== "object") return;
    for (const [key, val] of Object.entries(object(value))) {
      if (key === "$ref") {
        const match = typeof val === "string" ? /^#\/components\/schemas\/([A-Za-z0-9_.-]+)$/.exec(val) : null;
        if (!match || !Object.hasOwn(src, match[1])) throw new Error("Unsupported public documentation reference");
        const id = match[1];
        if (!Object.hasOwn(schemas, id)) { schemas[id] = clean(src[id]); refs(schemas[id]); }
      } else refs(val);
    }
  }
  refs(paths);
  const definitions: Obj = {bearerAuth: {type: "http", scheme: "bearer", bearerFormat: "JWT"}, ...object(object(spec.components).securitySchemes)};
  const securitySchemes: Obj = {};
  function collectSecurity(value: unknown) {
    if (!Array.isArray(value)) return;
    for (const entry of value) for (const name of Object.keys(object(entry))) {
      if (!Object.hasOwn(definitions, name)) throw new Error("Unknown public documentation security scheme");
      securitySchemes[name] = clean(definitions[name]);
    }
  }
  collectSecurity(spec.security);
  for (const item of Object.values(paths)) for (const op of Object.values(object(item))) collectSecurity(object(op).security);
  return {openapi: spec.openapi, info: {title: "RasoKart Merchant API", version: object(spec.info).version}, servers: [{url: "https://rasokart.com/api"}], paths, ...(spec.security ? {security: clean(spec.security)} : {}), components: {schemas, securitySchemes}};
}

export function publicPostman(spec: ReturnType<typeof publicApiSpec>) {
  return {
    info: {name: "RasoKart Merchant API", description: "Starter collection. Set base_url to an authorized test environment and fill JSON request bodies using the public merchant OpenAPI schema before sending. Never save real credentials in a shared collection.", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
    variable: [{key: "base_url", value: ""}, {key: "merchant_token", value: ""}],
    item: Object.entries(spec.paths).flatMap(([url, ops]) => Object.entries(object(ops)).flatMap(([method, value]) => {
      if (method === "parameters") return [];
      const op = object(value);
      const request: Obj = {method: method.toUpperCase(), url: "{{base_url}}" + url.replace(/\{([^}]+)\}/g, "{{$1}}")};
      if (Object.hasOwn(object(object(op.requestBody).content), "application/json")) {
        request.header = [{key: "Content-Type", value: "application/json", type: "text"}];
        request.body = {mode: "raw", raw: '{{merchant_request_json}}', options: {raw: {language: "json"}}};
        request.description = "Replace the raw body with JSON matching this operation in the public merchant OpenAPI spec, or set merchant_request_json locally for this request.";
      }
      const requirements = op.security ?? spec.security;
      if (Array.isArray(requirements) && requirements.some(entry => Object.hasOwn(object(entry), "bearerAuth"))) {
        request.auth = {type: "bearer", bearer: [{key: "token", value: "{{merchant_token}}", type: "string"}]};
      }
      return [{name: op.summary ?? method.toUpperCase() + " " + url, request}];
    })),
  };
}
