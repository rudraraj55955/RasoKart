import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GatewayCircuitBreaker } from "./circuitBreaker";

describe("GatewayCircuitBreaker", () => {
  it("stays closed below threshold and opens on reaching consecutive failure threshold", () => {
    const cb = new GatewayCircuitBreaker({ failureThreshold: 3, baseCooldownMs: 10_000, maxCooldownMs: 40_000 });
    const t0 = 1_000_000;

    cb.recordOutcome("cashfree", "failed", t0);
    cb.recordOutcome("cashfree", "timeout", t0 + 100);
    assert.equal(cb.getState("cashfree", t0 + 200), "closed");
    assert.equal(cb.isAvailable("cashfree", t0 + 200), true);

    cb.recordOutcome("cashfree", "failed", t0 + 300);
    assert.equal(cb.getState("cashfree", t0 + 400), "open");
    assert.equal(cb.isAvailable("cashfree", t0 + 400), false);
  });

  it("transitions to half_open after cooldown and closes immediately on probe success", () => {
    const cb = new GatewayCircuitBreaker({ failureThreshold: 2, baseCooldownMs: 5_000, maxCooldownMs: 20_000 });
    const t0 = 2_000_000;

    cb.recordOutcome("razorpay", "failed", t0);
    cb.recordOutcome("razorpay", "failed", t0 + 100);
    assert.equal(cb.getState("razorpay", t0 + 1_000), "open");

    const afterCooldown = t0 + 5_200;
    assert.equal(cb.getState("razorpay", afterCooldown), "half_open");
    assert.equal(cb.isAvailable("razorpay", afterCooldown), true);

    cb.markProbeDispatched("razorpay", afterCooldown);
    assert.equal(cb.isAvailable("razorpay", afterCooldown + 10), false);

    cb.recordOutcome("razorpay", "success", afterCooldown + 50);
    assert.equal(cb.getState("razorpay", afterCooldown + 60), "closed");
    assert.equal(cb.isAvailable("razorpay", afterCooldown + 60), true);
  });

  it("doubles cooldown with exponential backoff capped at maxCooldownMs when half_open probe fails", () => {
    const cb = new GatewayCircuitBreaker({ failureThreshold: 2, baseCooldownMs: 5_000, maxCooldownMs: 12_000 });
    const t0 = 3_000_000;

    cb.recordOutcome("payu", "timeout", t0);
    cb.recordOutcome("payu", "timeout", t0 + 100); // opens for 5_000 -> until t0 + 5_100
    assert.equal(cb.isAvailable("payu", t0 + 5_099), false);
    assert.equal(cb.isAvailable("payu", t0 + 5_100), true);

    // Probe fails at t0 + 5_100 -> opens for 10_000 -> until t0 + 15_100
    cb.recordOutcome("payu", "failed", t0 + 5_100);
    assert.equal(cb.isAvailable("payu", t0 + 15_099), false);
    assert.equal(cb.isAvailable("payu", t0 + 15_100), true);

    // Next probe fails -> capped at 12_000 -> until t0 + 27_100
    cb.recordOutcome("payu", "failed", t0 + 15_100);
    assert.equal(cb.isAvailable("payu", t0 + 27_099), false);
    assert.equal(cb.isAvailable("payu", t0 + 27_100), true);
  });

  it("skips open providers and fails open ordered by earliest expiry when all providers are tripped", () => {
    const cb = new GatewayCircuitBreaker({ failureThreshold: 1, baseCooldownMs: 10_000, maxCooldownMs: 30_000 });
    const t0 = 4_000_000;

    cb.recordOutcome("gw_a", "failed", t0); // expires t0 + 10_000
    const res1 = cb.filterHealthy([{ providerKey: "gw_a" }, { providerKey: "gw_b" }], t0 + 500);
    assert.equal(res1.allTripped, false);
    assert.deepEqual(res1.healthy.map((r) => r.providerKey), ["gw_b"]);

    cb.recordOutcome("gw_b", "failed", t0 + 2_000); // expires t0 + 12_000
    const res2 = cb.filterHealthy([{ providerKey: "gw_b" }, { providerKey: "gw_a" }], t0 + 2_500);
    assert.equal(res2.allTripped, true);
    assert.deepEqual(res2.healthy.map((r) => r.providerKey), ["gw_a", "gw_b"]);
  });
});
