/**
 * In-memory Smart Routing Circuit Breaker for UPI / Payment Gateways.
 *
 * Prevents a degraded or timing-out gateway from stalling customer checkout:
 * - CLOSED:    Normal traffic flows. Consecutive failures/timeouts increment counter.
 * - OPEN:      After `failureThreshold` consecutive failures, provider is skipped for
 *              `baseCooldownMs` (exponential backoff up to `maxCooldownMs`).
 * - HALF_OPEN: Once cooldown expires, one probe request is allowed. Success resets to
 *              CLOSED immediately; failure re-opens with doubled cooldown.
 *
 * Safe Fail-Open Guarantee: If EVERY candidate provider is OPEN, the router falls back
 * to the provider whose cooldown expires soonest rather than failing all checkouts.
 */

export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitBreakerConfig {
  failureThreshold: number;
  baseCooldownMs: number;
  maxCooldownMs: number;
}

export interface ProviderCircuitSnapshot {
  providerKey: string;
  state: CircuitState;
  consecutiveFailures: number;
  openCount: number;
  openedUntil: string | null;
  lastFailureAt: string | null;
}

interface InternalCircuitEntry {
  consecutiveFailures: number;
  openCount: number;
  openedUntilMs: number;
  lastFailureAtMs: number;
  halfOpenInFlight: boolean;
}

const DEFAULT_CONFIG: CircuitBreakerConfig = {
  failureThreshold: 5,
  baseCooldownMs: 60_000,
  maxCooldownMs: 300_000,
};

export class GatewayCircuitBreaker {
  private readonly entries = new Map<string, InternalCircuitEntry>();
  private readonly cfg: CircuitBreakerConfig;

  constructor(config?: Partial<CircuitBreakerConfig>) {
    this.cfg = { ...DEFAULT_CONFIG, ...config };
  }

  private getOrCreate(providerKey: string): InternalCircuitEntry {
    let entry = this.entries.get(providerKey);
    if (!entry) {
      entry = {
        consecutiveFailures: 0,
        openCount: 0,
        openedUntilMs: 0,
        lastFailureAtMs: 0,
        halfOpenInFlight: false,
      };
      this.entries.set(providerKey, entry);
    }
    return entry;
  }

  getState(providerKey: string, nowMs: number = Date.now()): CircuitState {
    const entry = this.entries.get(providerKey);
    if (!entry || entry.openedUntilMs === 0) return "closed";
    if (nowMs < entry.openedUntilMs) return "open";
    return "half_open";
  }

  /**
   * Returns true if this provider should be attempted right now.
   * For a HALF_OPEN provider, permits a single probe attempt at a time.
   */
  isAvailable(providerKey: string, nowMs: number = Date.now()): boolean {
    const entry = this.entries.get(providerKey);
    if (!entry || entry.openedUntilMs === 0) return true;
    if (nowMs < entry.openedUntilMs) return false;
    if (entry.halfOpenInFlight) return false;
    return true;
  }

  /**
   * Filters candidate provider keys, skipping OPEN circuits.
   * Safe fail-open: if every candidate is OPEN, returns all candidates ordered
   * by earliest cooldown expiry so checkout never hard-fails unnecessarily.
   */
  filterHealthy<T extends { providerKey: string }>(
    candidates: T[],
    nowMs: number = Date.now(),
  ): { healthy: T[]; allTripped: boolean } {
    const available = candidates.filter((c) => this.isAvailable(c.providerKey, nowMs));
    if (available.length > 0) {
      return { healthy: available, allTripped: false };
    }
    const sortedByExpiry = [...candidates].sort((a, b) => {
      const aExp = this.entries.get(a.providerKey)?.openedUntilMs ?? 0;
      const bExp = this.entries.get(b.providerKey)?.openedUntilMs ?? 0;
      return aExp - bExp;
    });
    return { healthy: sortedByExpiry, allTripped: candidates.length > 0 };
  }

  markProbeDispatched(providerKey: string, nowMs: number = Date.now()): void {
    const entry = this.entries.get(providerKey);
    if (!entry || entry.openedUntilMs === 0) return;
    if (nowMs >= entry.openedUntilMs) {
      entry.halfOpenInFlight = true;
    }
  }

  recordOutcome(
    providerKey: string,
    result: "success" | "failed" | "timeout" | "disabled" | "skipped",
    nowMs: number = Date.now(),
  ): void {
    if (result === "disabled" || result === "skipped") return;

    if (result === "success") {
      this.entries.delete(providerKey);
      return;
    }

    // result === "failed" || result === "timeout"
    const entry = this.getOrCreate(providerKey);
    entry.consecutiveFailures += 1;
    entry.lastFailureAtMs = nowMs;
    entry.halfOpenInFlight = false;

    const wasHalfOpen = entry.openedUntilMs > 0 && nowMs >= entry.openedUntilMs;
    if (wasHalfOpen || entry.consecutiveFailures >= this.cfg.failureThreshold) {
      entry.openCount += 1;
      const backoffFactor = Math.pow(2, Math.max(0, entry.openCount - 1));
      const cooldown = Math.min(this.cfg.baseCooldownMs * backoffFactor, this.cfg.maxCooldownMs);
      entry.openedUntilMs = nowMs + cooldown;
    }
  }

  getSnapshot(nowMs: number = Date.now()): ProviderCircuitSnapshot[] {
    const out: ProviderCircuitSnapshot[] = [];
    for (const [providerKey, entry] of this.entries.entries()) {
      out.push({
        providerKey,
        state: this.getState(providerKey, nowMs),
        consecutiveFailures: entry.consecutiveFailures,
        openCount: entry.openCount,
        openedUntil: entry.openedUntilMs > 0 ? new Date(entry.openedUntilMs).toISOString() : null,
        lastFailureAt: entry.lastFailureAtMs > 0 ? new Date(entry.lastFailureAtMs).toISOString() : null,
      });
    }
    return out;
  }

  reset(providerKey?: string): void {
    if (providerKey) this.entries.delete(providerKey);
    else this.entries.clear();
  }
}

export const smartRoutingCircuitBreaker = new GatewayCircuitBreaker();
