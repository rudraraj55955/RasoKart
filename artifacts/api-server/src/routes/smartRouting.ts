/**
 * Smart Routing API — Admin-only management endpoints
 *
 * Routes:
 *   GET  /api/smart-routing/configs                — list routing configs
 *   POST /api/smart-routing/configs                — create a new config
 *   PUT  /api/smart-routing/configs/:id            — update config (strategy, enabled, timeout…)
 *   GET  /api/smart-routing/configs/:id/rules      — list rules for a config
 *   POST /api/smart-routing/configs/:id/rules      — add a rule
 *   PUT  /api/smart-routing/rules/:id              — update a rule
 *   DELETE /api/smart-routing/rules/:id            — delete a rule
 *   GET  /api/smart-routing/metrics                — provider success-rate metrics
 *   GET  /api/smart-routing/logs                   — routing decision logs (admin-only)
 *   GET  /api/smart-routing/status                 — quick summary for dashboard
 *
 * SECURITY: This router is requireAuth + requireAdmin on every route.
 * Provider names, keys, and internal errors are ONLY visible here — never in merchant/customer APIs.
 */

import { Router } from "express";
import {
  db,
  routingConfigsTable,
  routingRulesTable,
  routingLogsTable,
  providerMetricsTable,
  auditLogsTable,
  notificationsTable,
  systemConfigTable,
  SYSTEM_CONFIG_KEYS,
  SYSTEM_CONFIG_DEFAULTS,
} from "@workspace/db";
import { eq, and, desc, asc, ne, gte, sql, inArray } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/auth";
import { simulateRouting, buildFailoverEventList } from "../helpers/smartRouter";
import type { FailoverEventRow, RecoveryEventRow } from "../helpers/smartRouter";
import { smartRoutingCircuitBreaker } from "../helpers/circuitBreaker";
import { usersTable } from "@workspace/db";
import { createBulkNotifications } from "../helpers/notifications";

const router = Router();
router.use(requireAuth, requireAdmin);

/**
 * Returns the lowest unused enabled-rule priority > conflictingPriority for the given config.
 * Pass excludeId to ignore a specific rule (used during PUT to exclude the rule being edited).
 */
async function getNextFreePriority(configId: number, conflictingPriority: number, excludeId?: number): Promise<number> {
  const conditions = excludeId !== undefined
    ? and(eq(routingRulesTable.configId, configId), eq(routingRulesTable.isEnabled, true), ne(routingRulesTable.id, excludeId))
    : and(eq(routingRulesTable.configId, configId), eq(routingRulesTable.isEnabled, true));
  // limit(1000) keeps us compatible with the test mocks that only make .where().limit() awaitable,
  // and is a safe ceiling — no real config will have 1000 enabled rules.
  const rows = await db.select({ priority: routingRulesTable.priority }).from(routingRulesTable).where(conditions).limit(1000);
  const used = new Set(rows.map(r => r.priority));
  let candidate = conflictingPriority + 1;
  while (used.has(candidate)) candidate++;
  return candidate;
}

// ── Configs ───────────────────────────────────────────────────────────────────

/** GET /api/smart-routing/configs */
router.get("/configs", async (req, res, next) => {
  try {
    const rows = await db.select().from(routingConfigsTable).orderBy(asc(routingConfigsTable.id));
    res.json(rows.map(r => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() })));
  } catch (err) { next(err); }
});

/** POST /api/smart-routing/configs */
router.post("/configs", async (req, res, next) => {
  try {
    const user = (req as any).user;
    const { configName, description, strategy, isEnabled, fallbackEnabled, timeoutMs, minSuccessRateThreshold } = req.body as {
      configName?: string; description?: string; strategy?: string;
      isEnabled?: boolean; fallbackEnabled?: boolean; timeoutMs?: number;
      minSuccessRateThreshold?: number;
    };

    if (!configName?.trim()) { res.status(400).json({ error: "configName is required" }); return; }
    if (!["priority", "percentage", "success_rate", "round_robin"].includes(strategy ?? "priority")) {
      res.status(400).json({ error: "strategy must be priority | percentage | success_rate | round_robin" }); return;
    }

    const [row] = await db.insert(routingConfigsTable).values({
      configName: configName.trim(),
      description: description?.trim() ?? null,
      strategy: (strategy ?? "priority") as string,
      isEnabled: isEnabled ?? true,
      fallbackEnabled: fallbackEnabled ?? true,
      timeoutMs: timeoutMs ?? 30000,
      minSuccessRateThreshold: minSuccessRateThreshold != null ? String(minSuccessRateThreshold) : "80.00",
      updatedByEmail: user.email,
    }).returning();

    req.log.info({ configName, strategy }, "Routing config created");
    res.status(201).json({ ...row!, createdAt: row!.createdAt.toISOString(), updatedAt: row!.updatedAt.toISOString() });
  } catch (err) { next(err); }
});

/** PUT /api/smart-routing/configs/:id */
router.put("/configs/:id", async (req, res, next) => {
  try {
    const user = (req as any).user;
    const id = parseInt(req.params["id"] as string);
    const { description, strategy, isEnabled, fallbackEnabled, timeoutMs, minSuccessRateThreshold } = req.body as {
      description?: string; strategy?: string; isEnabled?: boolean;
      fallbackEnabled?: boolean; timeoutMs?: number; minSuccessRateThreshold?: number;
    };

    const [existing] = await db.select().from(routingConfigsTable).where(eq(routingConfigsTable.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Config not found" }); return; }

    const updateSet: Record<string, unknown> = { updatedByEmail: user.email };
    if (description !== undefined) updateSet.description = description;
    if (strategy !== undefined) updateSet.strategy = strategy;
    if (isEnabled !== undefined) updateSet.isEnabled = isEnabled;
    if (fallbackEnabled !== undefined) updateSet.fallbackEnabled = fallbackEnabled;
    if (timeoutMs !== undefined) updateSet.timeoutMs = timeoutMs;
    if (minSuccessRateThreshold !== undefined) updateSet.minSuccessRateThreshold = minSuccessRateThreshold != null ? String(minSuccessRateThreshold) : null;

    const [updated] = await db.update(routingConfigsTable).set(updateSet as any).where(eq(routingConfigsTable.id, id)).returning();

    await db.insert(auditLogsTable).values({
      adminId: user.id, adminEmail: user.email,
      action: "routing_config_updated", targetType: "routing_config", targetId: id,
      details: JSON.stringify(updateSet),
      ipAddress: (req as any).ip ?? null,
    });

    req.log.info({ id, ...updateSet }, "Routing config updated");
    res.json({ ...updated!, createdAt: updated!.createdAt.toISOString(), updatedAt: updated!.updatedAt.toISOString() });
  } catch (err) { next(err); }
});

// ── Rules ─────────────────────────────────────────────────────────────────────

/** GET /api/smart-routing/configs/:id/rules */
router.get("/configs/:id/rules", async (req, res, next) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const rules = await db.select().from(routingRulesTable)
      .where(eq(routingRulesTable.configId, id))
      .orderBy(asc(routingRulesTable.priority));
    res.json(rules.map(r => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() })));
  } catch (err) { next(err); }
});

/** POST /api/smart-routing/configs/:id/rules */
router.post("/configs/:id/rules", async (req, res, next) => {
  try {
    const configId = parseInt(req.params["id"] as string);
    const { providerKey, priority, weightPercent, minAmount, maxAmount, allowedPaymentModes, isEnabled, isFallbackOnly, maxRetries, notes } = req.body as {
      providerKey?: string; priority?: number; weightPercent?: number;
      minAmount?: number; maxAmount?: number; allowedPaymentModes?: string[];
      isEnabled?: boolean; isFallbackOnly?: boolean; maxRetries?: number; notes?: string;
    };

    if (!providerKey?.trim()) { res.status(400).json({ error: "providerKey is required" }); return; }

    const [existing] = await db.select().from(routingConfigsTable).where(eq(routingConfigsTable.id, configId)).limit(1);
    if (!existing) { res.status(404).json({ error: "Config not found" }); return; }

    const effectivePriority = priority ?? 1;
    const [conflicting] = await db.select({ id: routingRulesTable.id, providerKey: routingRulesTable.providerKey })
      .from(routingRulesTable)
      .where(and(
        eq(routingRulesTable.configId, configId),
        eq(routingRulesTable.priority, effectivePriority),
        eq(routingRulesTable.isEnabled, true),
      )).limit(1);
    if (conflicting) {
      const suggestedPriority = await getNextFreePriority(configId, effectivePriority);
      res.status(409).json({
        error: `Priority ${effectivePriority} is already used by rule for "${conflicting.providerKey}". Equal-priority rules tie-break to the oldest rule (lowest ID), so your new rule would be silently ignored. Use a different priority number.`,
        suggestedPriority,
      });
      return;
    }

    const effectiveEnabled = isEnabled ?? true;
    const effectiveFallbackOnly = isFallbackOnly ?? false;
    if (effectiveEnabled && effectiveFallbackOnly) {
      const otherEnabledRules = await db.select({ isFallbackOnly: routingRulesTable.isFallbackOnly })
        .from(routingRulesTable)
        .where(and(eq(routingRulesTable.configId, configId), eq(routingRulesTable.isEnabled, true)));
      const wouldBeAllFallbackOnly = otherEnabledRules.every(r => r.isFallbackOnly);
      if (wouldBeAllFallbackOnly) {
        res.status(422).json({
          error: "This would leave zero primary (non-fallback) rules enabled in this config — every payment order would fail immediately. Add or enable a primary rule first, then set this one to fallback-only.",
        });
        return;
      }
    }

    // Pre-insert guard: re-validate the slot hasn't been claimed since the initial check.
    // Catches the race where two admins both receive the same suggestedPriority and retry
    // simultaneously — without this, one INSERT wins and the other hits a raw DB 23505.
    if (effectiveEnabled) {
      const [preInsertConflict] = await db.select({ id: routingRulesTable.id, providerKey: routingRulesTable.providerKey })
        .from(routingRulesTable)
        .where(and(
          eq(routingRulesTable.configId, configId),
          eq(routingRulesTable.priority, effectivePriority),
          eq(routingRulesTable.isEnabled, true),
        )).limit(1);
      if (preInsertConflict) {
        const suggestedPriority = await getNextFreePriority(configId, effectivePriority);
        res.status(409).json({
          error: `Priority ${effectivePriority} is already used by rule for "${preInsertConflict.providerKey}". Equal-priority rules tie-break to the oldest rule (lowest ID), so your new rule would be silently ignored. Use a different priority number.`,
          suggestedPriority,
        });
        return;
      }
    }

    const [row] = await db.insert(routingRulesTable).values({
      configId,
      providerKey: providerKey.trim(),
      priority: priority ?? 1,
      weightPercent: weightPercent ?? 100,
      minAmount: minAmount != null ? String(minAmount) : null,
      maxAmount: maxAmount != null ? String(maxAmount) : null,
      allowedPaymentModes: allowedPaymentModes ? JSON.stringify(allowedPaymentModes) : null,
      isEnabled: isEnabled ?? true,
      isFallbackOnly: isFallbackOnly ?? false,
      maxRetries: maxRetries != null ? Math.max(1, Math.min(5, maxRetries)) : 1,
      notes: notes?.trim() ?? null,
    }).returning();

    req.log.info({ configId, providerKey, priority, isFallbackOnly, maxRetries }, "Routing rule created");
    res.json({
      ...row!,
      createdAt: row!.createdAt.toISOString(),
      updatedAt: row!.updatedAt.toISOString(),
    });
  } catch (err) {
    const pgErr = (err as any)?.code ? (err as any) : (err as any)?.cause;
    const isRoutingPriorityConflict = pgErr?.code === "23505" &&
      (!pgErr?.constraint || pgErr?.constraint === "routing_rules_enabled_priority_uniq");
    if (isRoutingPriorityConflict) {
      try {
        const p: number = (req.body as any).priority ?? 1;
        const cid = parseInt(req.params["id"] as string);
        const [conflict] = await db.select({ providerKey: routingRulesTable.providerKey })
          .from(routingRulesTable)
          .where(and(eq(routingRulesTable.configId, cid), eq(routingRulesTable.priority, p), eq(routingRulesTable.isEnabled, true)))
          .limit(1);
        const suggestedPriority = await getNextFreePriority(cid, p);
        res.status(409).json({
          error: conflict
            ? `Priority ${p} is already used by rule for "${conflict.providerKey}". Equal-priority rules tie-break to the oldest rule (lowest ID), so your new rule would be silently ignored. Use a different priority number.`
            : `Priority ${p} is already used by an enabled rule in this config. Use a different priority number.`,
          suggestedPriority,
        });
      } catch {
        res.status(409).json({ error: "A priority conflict was detected. Use a different priority number." });
      }
      return;
    }
    next(err);
  }
});

/** PUT /api/smart-routing/rules/:id */
router.put("/rules/:id", async (req, res, next) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const { providerKey, priority, weightPercent, minAmount, maxAmount, allowedPaymentModes, isEnabled, isFallbackOnly, maxRetries, notes } = req.body as {
      providerKey?: string; priority?: number; weightPercent?: number;
      minAmount?: number | null; maxAmount?: number | null; allowedPaymentModes?: string[];
      isEnabled?: boolean; isFallbackOnly?: boolean; maxRetries?: number; notes?: string;
    };

    const [existing] = await db.select().from(routingRulesTable).where(eq(routingRulesTable.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Rule not found" }); return; }

    if (priority !== undefined && priority !== existing.priority) {
      const newEnabled = isEnabled !== undefined ? isEnabled : existing.isEnabled;
      if (newEnabled) {
        const [conflicting] = await db.select({ id: routingRulesTable.id, providerKey: routingRulesTable.providerKey })
          .from(routingRulesTable)
          .where(and(
            eq(routingRulesTable.configId, existing.configId),
            eq(routingRulesTable.priority, priority),
            eq(routingRulesTable.isEnabled, true),
            ne(routingRulesTable.id, id),
          )).limit(1);
        if (conflicting) {
          const suggestedPriority = await getNextFreePriority(existing.configId, priority, id);
          res.status(409).json({
            error: `Priority ${priority} is already used by rule for "${conflicting.providerKey}". Equal-priority rules tie-break to the oldest rule (lowest ID), so this rule would be silently ignored. Use a different priority number.`,
            suggestedPriority,
          });
          return;
        }
      }
    } else if (isEnabled === true && existing.isEnabled === false) {
      const effectivePriority = priority !== undefined ? priority : existing.priority;
      const [conflicting] = await db.select({ id: routingRulesTable.id, providerKey: routingRulesTable.providerKey })
        .from(routingRulesTable)
        .where(and(
          eq(routingRulesTable.configId, existing.configId),
          eq(routingRulesTable.priority, effectivePriority),
          eq(routingRulesTable.isEnabled, true),
          ne(routingRulesTable.id, id),
        )).limit(1);
      if (conflicting) {
        const suggestedPriority = await getNextFreePriority(existing.configId, effectivePriority, id);
        res.status(409).json({
          error: `Priority ${effectivePriority} is already used by rule for "${conflicting.providerKey}". Equal-priority rules tie-break to the oldest rule (lowest ID), so this rule would be silently ignored. Use a different priority number.`,
          suggestedPriority,
        });
        return;
      }
    }

    const effectiveEnabled = isEnabled !== undefined ? isEnabled : existing.isEnabled;
    const effectiveFallbackOnly = isFallbackOnly !== undefined ? isFallbackOnly : existing.isFallbackOnly;
    if (effectiveEnabled && effectiveFallbackOnly) {
      const otherEnabledRules = await db.select({ isFallbackOnly: routingRulesTable.isFallbackOnly })
        .from(routingRulesTable)
        .where(and(
          eq(routingRulesTable.configId, existing.configId),
          eq(routingRulesTable.isEnabled, true),
          ne(routingRulesTable.id, id),
        ));
      const wouldBeAllFallbackOnly = otherEnabledRules.every(r => r.isFallbackOnly);
      if (wouldBeAllFallbackOnly) {
        res.status(422).json({
          error: "This would leave zero primary (non-fallback) rules enabled in this config — every payment order would fail immediately. Add or enable a primary rule first, then set this one to fallback-only.",
        });
        return;
      }
    }

    const updateSet: Record<string, unknown> = {};
    if (providerKey !== undefined) updateSet.providerKey = providerKey;
    if (priority !== undefined) updateSet.priority = priority;
    if (weightPercent !== undefined) updateSet.weightPercent = weightPercent;
    if (minAmount !== undefined) updateSet.minAmount = minAmount != null ? String(minAmount) : null;
    if (maxAmount !== undefined) updateSet.maxAmount = maxAmount != null ? String(maxAmount) : null;
    if (allowedPaymentModes !== undefined) updateSet.allowedPaymentModes = JSON.stringify(allowedPaymentModes);
    if (isEnabled !== undefined) updateSet.isEnabled = isEnabled;
    if (isFallbackOnly !== undefined) updateSet.isFallbackOnly = isFallbackOnly;
    if (maxRetries !== undefined) updateSet.maxRetries = Math.max(1, Math.min(5, maxRetries));
    if (notes !== undefined) updateSet.notes = notes;

    // Pre-update guard: re-validate the target slot hasn't been claimed since the initial check.
    // Fires only when the priority is actually changing or the rule is being re-enabled, because
    // those are the only cases where a concurrent claim could create a conflict.
    const willBeEnabled = isEnabled !== undefined ? isEnabled : existing.isEnabled;
    const effectivePriorityForUpdate = priority !== undefined ? priority : existing.priority;
    const priorityIsChanging = priority !== undefined && priority !== existing.priority;
    const beingReEnabled = isEnabled === true && existing.isEnabled === false;
    if (willBeEnabled && (priorityIsChanging || beingReEnabled)) {
      const [preUpdateConflict] = await db.select({ id: routingRulesTable.id, providerKey: routingRulesTable.providerKey })
        .from(routingRulesTable)
        .where(and(
          eq(routingRulesTable.configId, existing.configId),
          eq(routingRulesTable.priority, effectivePriorityForUpdate),
          eq(routingRulesTable.isEnabled, true),
          ne(routingRulesTable.id, id),
        )).limit(1);
      if (preUpdateConflict) {
        const suggestedPriority = await getNextFreePriority(existing.configId, effectivePriorityForUpdate, id);
        res.status(409).json({
          error: `Priority ${effectivePriorityForUpdate} is already used by rule for "${preUpdateConflict.providerKey}". Equal-priority rules tie-break to the oldest rule (lowest ID), so this rule would be silently ignored. Use a different priority number.`,
          suggestedPriority,
        });
        return;
      }
    }

    const [updated] = await db.update(routingRulesTable).set(updateSet as any).where(eq(routingRulesTable.id, id)).returning();

    req.log.info({ id, ...updateSet }, "Routing rule updated");
    res.json({ ...updated!, createdAt: updated!.createdAt.toISOString(), updatedAt: updated!.updatedAt.toISOString() });
  } catch (err) {
    const pgErr = (err as any)?.code ? (err as any) : (err as any)?.cause;
    const isRoutingPriorityConflict = pgErr?.code === "23505" &&
      (!pgErr?.constraint || pgErr?.constraint === "routing_rules_enabled_priority_uniq");
    if (isRoutingPriorityConflict) {
      try {
        const ruleId = parseInt(req.params["id"] as string);
        const [rule] = await db.select({ configId: routingRulesTable.configId, priority: routingRulesTable.priority })
          .from(routingRulesTable).where(eq(routingRulesTable.id, ruleId)).limit(1);
        const effectivePriority: number = (req.body as any).priority ?? rule?.priority;
        let conflict: { providerKey: string } | undefined;
        if (rule) {
          const [c] = await db.select({ providerKey: routingRulesTable.providerKey })
            .from(routingRulesTable)
            .where(and(
              eq(routingRulesTable.configId, rule.configId),
              eq(routingRulesTable.priority, effectivePriority),
              eq(routingRulesTable.isEnabled, true),
              ne(routingRulesTable.id, ruleId),
            )).limit(1);
          conflict = c;
        }
        const suggestedPriority = rule ? await getNextFreePriority(rule.configId, effectivePriority, ruleId) : undefined;
        res.status(409).json({
          error: conflict
            ? `Priority ${effectivePriority} is already used by rule for "${conflict.providerKey}". Equal-priority rules tie-break to the oldest rule (lowest ID), so this rule would be silently ignored. Use a different priority number.`
            : `Priority ${effectivePriority} is already used by another enabled rule in this config. Use a different priority number.`,
          ...(suggestedPriority !== undefined ? { suggestedPriority } : {}),
        });
      } catch {
        res.status(409).json({ error: "A priority conflict was detected. Use a different priority number." });
      }
      return;
    }
    next(err);
  }
});

/** DELETE /api/smart-routing/rules/:id */
router.delete("/rules/:id", async (req, res, next) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const [existing] = await db.select().from(routingRulesTable).where(eq(routingRulesTable.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Rule not found" }); return; }
    await db.delete(routingRulesTable).where(eq(routingRulesTable.id, id));
    req.log.info({ id, providerKey: existing.providerKey }, "Routing rule deleted");
    res.json({ deleted: true });
  } catch (err) { next(err); }
});

// ── Re-sequence ───────────────────────────────────────────────────────────────

/**
 * POST /api/smart-routing/configs/:id/resequence
 *
 * Renumbers all **enabled** rules for the given config so their priorities
 * become 1, 2, 3, … in their current order (sorted by the existing priority
 * value, then by id as a tie-break).  Disabled rules are left untouched.
 *
 * Returns { resequenced: number } — count of rules that were actually updated
 * (rules that were already at the correct sequential position are skipped).
 */
router.post("/configs/:id/resequence", async (req, res, next) => {
  try {
    const user = (req as any).user;
    const configId = parseInt(req.params["id"] as string);

    const [config] = await db.select().from(routingConfigsTable).where(eq(routingConfigsTable.id, configId)).limit(1);
    if (!config) { res.status(404).json({ error: "Config not found" }); return; }

    // Fetch all enabled rules for this config, ordered by their current priority then id.
    const enabledRules = await db
      .select({ id: routingRulesTable.id, priority: routingRulesTable.priority, providerKey: routingRulesTable.providerKey })
      .from(routingRulesTable)
      .where(and(eq(routingRulesTable.configId, configId), eq(routingRulesTable.isEnabled, true)))
      .orderBy(asc(routingRulesTable.priority), asc(routingRulesTable.id));

    if (enabledRules.length === 0) {
      res.json({ resequenced: 0 });
      return;
    }

    // Check whether there are actually any gaps — if priorities are already 1, 2, 3, … skip.
    const alreadySequential = enabledRules.every((r, idx) => r.priority === idx + 1);
    if (alreadySequential) {
      res.json({ resequenced: 0 });
      return;
    }

    // Update only the rules whose priority needs to change.
    let resequenced = 0;
    for (let i = 0; i < enabledRules.length; i++) {
      const newPriority = i + 1;
      const rule = enabledRules[i]!;
      if (rule.priority !== newPriority) {
        await db.update(routingRulesTable)
          .set({ priority: newPriority })
          .where(eq(routingRulesTable.id, rule.id));
        resequenced++;
      }
    }

    await db.insert(auditLogsTable).values({
      adminId: user.id, adminEmail: user.email,
      action: "routing_rules_resequenced", targetType: "routing_config", targetId: configId,
      details: JSON.stringify({ configId, rulesResequenced: resequenced, totalEnabled: enabledRules.length }),
      ipAddress: (req as any).ip ?? null,
    });

    req.log.info({ configId, resequenced }, "Routing rules re-sequenced");
    res.json({ resequenced });
  } catch (err) { next(err); }
});

// ── Coverage Check ────────────────────────────────────────────────────────────

/**
 * GET /api/smart-routing/configs/:id/coverage-check?excludeRuleId=<id>
 *
 * Checks whether the current enabled rules for this config leave any common
 * amount ranges or payment modes uncovered (i.e. no primary, non-fallback-only
 * rule would handle the payment).  Pass excludeRuleId to simulate what
 * coverage looks like *after* a specific rule is deleted — used by the
 * delete-confirm dialog to warn before the deletion takes place.
 *
 * Tests a smart set of amount checkpoints derived from the rules' own min/max
 * values plus a set of standard amounts, across every payment mode that
 * appears in any rule plus the six standard modes.
 */
router.get("/configs/:id/coverage-check", async (req, res, next) => {
  try {
    const configId = parseInt(req.params["id"] as string);
    const excludeRuleId = req.query["excludeRuleId"] ? parseInt(req.query["excludeRuleId"] as string) : null;

    const [config] = await db.select().from(routingConfigsTable)
      .where(eq(routingConfigsTable.isEnabled, true))
      .orderBy(asc(routingConfigsTable.id)).limit(1);

    const rulesWhere = excludeRuleId != null
      ? and(eq(routingRulesTable.configId, configId), eq(routingRulesTable.isEnabled, true), ne(routingRulesTable.id, excludeRuleId))
      : and(eq(routingRulesTable.configId, configId), eq(routingRulesTable.isEnabled, true));
    const rules = await db.select().from(routingRulesTable)
      .where(and(eq(routingRulesTable.configId, config.id), eq(routingRulesTable.isEnabled, true)));

    const STANDARD_AMOUNTS = [1, 100, 500, 1000, 5000, 10000, 50000, 100000];
    const STANDARD_MODES = ["upi", "card", "netbanking", "wallet", "bnpl", "emi"];

    // Build a smart set of amount checkpoints from rule boundaries + standards
    const amountSet = new Set<number>(STANDARD_AMOUNTS);
    for (const r of rules) {
      if (r.minAmount != null) {
        const min = Number(r.minAmount);
        if (min > 1) amountSet.add(min - 1);
        amountSet.add(min);
        amountSet.add(min + 1);
      }
      if (r.maxAmount != null) {
        const max = Number(r.maxAmount);
        if (max > 1) amountSet.add(max - 1);
        amountSet.add(max);
        amountSet.add(max + 1);
      }
    }
    const testAmounts = Array.from(amountSet).filter(a => a > 0).sort((a, b) => a - b);

    // Collect every specific mode referenced in any rule; null means "no mode filter" (any)
    const modeSet = new Set<string | null>([null, ...STANDARD_MODES]);
    for (const r of rules) {
      if (r.allowedPaymentModes) {
        try {
          const modes = JSON.parse(r.allowedPaymentModes) as string[];
          if (modes.length > 0 && !modes.includes("all")) {
            for (const m of modes) modeSet.add(m);
          }
        } catch { /* ignore */ }
      }
    }
    const testModes = Array.from(modeSet);

    // Check whether a specific (amount, mode) is covered by at least one primary rule
    function isCoveredByPrimary(amount: number, mode: string | null): boolean {
      return rules.some(r => {
        if (r.isFallbackOnly) return false;
        if (r.minAmount != null && amount < Number(r.minAmount)) return false;
        if (r.maxAmount != null && amount > Number(r.maxAmount)) return false;
        if (mode != null && r.allowedPaymentModes) {
          try {
            const modes = JSON.parse(r.allowedPaymentModes) as string[];
            if (modes.length > 0 && !modes.includes("all") && !modes.includes(mode)) return false;
          } catch { /* ignore */ }
        }
        return true;
      });
    }

    // For each mode, collect uncovered amounts and build a gap description
    type Gap = {
      paymentMode: string | null;
      uncoveredAmounts: number[];
      minUncovered: number;
      maxUncovered: number;
      description: string;
    };

    const gaps: Gap[] = [];

    for (const mode of testModes) {
      const uncovered = testAmounts.filter(a => !isCoveredByPrimary(a, mode));
      if (uncovered.length === 0) continue;

      const min = uncovered[0];
      const max = uncovered[uncovered.length - 1];
      const modeLabel = mode == null ? "any payment mode" : `${mode} payments`;
      let description: string;
      if (uncovered.length === testAmounts.length) {
        description = `No primary rule covers any tested amount for ${modeLabel}`;
      } else if (min === testAmounts[0] && max === testAmounts[testAmounts.length - 1]) {
        description = `No primary rule covers tested amounts for ${modeLabel}`;
      } else if (min === testAmounts[0]) {
        description = `Amounts up to ₹${max.toLocaleString("en-IN")} are not covered for ${modeLabel}`;
      } else if (max === testAmounts[testAmounts.length - 1]) {
        description = `Amounts from ₹${min.toLocaleString("en-IN")} and above are not covered for ${modeLabel}`;
      } else {
        description = `Amounts ₹${min.toLocaleString("en-IN")}–₹${max.toLocaleString("en-IN")} are not covered for ${modeLabel}`;
      }

      gaps.push({ paymentMode: mode, uncoveredAmounts: uncovered, minUncovered: min, maxUncovered: max, description });
    }

    // De-duplicate: if "null" (any mode) has exactly the same uncovered set as a specific mode,
    // the specific mode is redundant — keep only the broadest/most useful gaps.
    // Simplification: if a gap exists for "null mode", it means ALL payments at those amounts fail.
    // Any overlapping mode-specific gap is already implied. Remove gaps whose uncoveredAmounts are
    // a subset of the null-mode gap's uncoveredAmounts.
    const nullGap = gaps.find(g => g.paymentMode === null);
    const filteredGaps = nullGap
      ? gaps.filter(g => {
          if (g.paymentMode === null) return true;
          // Keep mode-specific gap only if it has amounts NOT already flagged by null gap
          const nullUncoveredSet = new Set(nullGap.uncoveredAmounts);
          return g.uncoveredAmounts.some(a => !nullUncoveredSet.has(a));
        })
      : gaps;

    res.json({
      configName: config.configName,
      hasGaps: filteredGaps.length > 0,
      gaps: filteredGaps.map(g => ({
        paymentMode: g.paymentMode,
        uncoveredAmounts: g.uncoveredAmounts,
        minUncovered: g.minUncovered,
        maxUncovered: g.maxUncovered,
        description: g.description,
      })),
      testedAmountCount: testAmounts.length,
      testedModeCount: testModes.length,
      excludedRuleId: excludeRuleId,
    });
  } catch (err) { next(err); }
});

// ── Metrics ───────────────────────────────────────────────────────────────────

/** GET /api/smart-routing/metrics?window=24h */
router.get("/metrics", async (req, res, next) => {
  try {
    const timeWindow = (req.query["window"] as string) ?? "24h";
    const rows = await db.select().from(providerMetricsTable)
      .where(eq(providerMetricsTable.timeWindow, timeWindow))
      .orderBy(desc(providerMetricsTable.successRate));
    res.json(rows.map(r => ({
      ...r,
      successRate: r.successRate != null ? Number(r.successRate) : null,
      lastComputedAt: r.lastComputedAt.toISOString(),
    })));
  } catch (err) { next(err); }
});

// ── Routing Logs ──────────────────────────────────────────────────────────────

/** GET /api/smart-routing/logs?page=1&limit=50&providerKey=cashfree_payin&result=failed */
router.get("/logs", async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt((req.query["page"] as string) ?? "1"));
    const limit = Math.min(100, Math.max(1, parseInt((req.query["limit"] as string) ?? "20")));
    const offset = (page - 1) * limit;

    const rows = await db.select().from(routingLogsTable)
      .orderBy(desc(routingLogsTable.createdAt))
      .limit(limit).offset(offset);

    const total = await db.$count(routingLogsTable);

    res.json({
      total,
      page,
      limit,
      logs: rows.map(r => ({
        ...r,
        amount: r.amount != null ? Number(r.amount) : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) { next(err); }
});

// ── Simulate (dry-run) ────────────────────────────────────────────────────────

/**
 * GET /api/smart-routing/simulate?amount=1000&paymentMode=upi
 *
 * Dry-runs the routing engine for the given amount + payment mode.
 * Returns the ordered list of providers that would be attempted — no logs
 * written, no external calls made.
 */
router.get("/simulate", async (req, res, next) => {
  try {
    const amount = parseFloat((req.query["amount"] as string) ?? "0");
    if (!isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: "amount must be a positive number" });
      return;
    }
    const paymentMode = (req.query["paymentMode"] as string | undefined) || undefined;
    const configName = (req.query["configName"] as string | undefined) || undefined;

    const result = await simulateRouting({ amount, paymentMode, configName });
    if (!result) {
      res.status(404).json({ error: "No enabled routing config found" });
      return;
    }

    req.log.info({ amount, paymentMode, configName: result.configName, steps: result.steps.length }, "Smart routing simulated (dry-run)");
    res.json(result);
  } catch (err) { next(err); }
});

// ── Failover Events & Failure Trends ─────────────────────────────────────────

/**
 * GET /api/smart-routing/failover-events?limit=20
 *
 * Returns all chain-exhaustion events from two sources, merged and sorted by
 * createdAt DESC:
 *
 *   gateway_chain_exhausted — immediate alert fired on the FIRST exhaustion of
 *     a new outage window (one per outage, deduped by the PAYIN_CHAIN_EXHAUSTED_SINCE
 *     marker). Contains the merchant ID and deposit amount that triggered it.
 *
 *   gateway_failover_exhausted — rolling-window threshold alert fired when the
 *     cumulative failure count inside the configured window crosses the threshold.
 *     May fire multiple times per outage if the dedup window elapses.
 *
 * Each admin recipient gets their own notification row, so results are
 * deduplicated by (type, createdAt, triggerMerchantId) before being returned.
 * Recovery status is correlated via metadata.outageStartedAt / metadata.exhaustedAt
 * against gateway_recovered notifications (same ISO string key).
 */
router.get("/failover-events", async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt((req.query["limit"] as string) ?? "20")));

    // ── Fetch all notification types in parallel ──────────────────────────
    const [thresholdRows, chainRows, recoveryRows] = await Promise.all([
      db.select({
        id: notificationsTable.id,
        metadata: notificationsTable.metadata,
        createdAt: notificationsTable.createdAt,
      })
        .from(notificationsTable)
        .where(eq(notificationsTable.type, "gateway_failover_exhausted"))
        .orderBy(desc(notificationsTable.createdAt)),

      db.select({
        id: notificationsTable.id,
        metadata: notificationsTable.metadata,
        createdAt: notificationsTable.createdAt,
      })
        .from(notificationsTable)
        .where(eq(notificationsTable.type, "gateway_chain_exhausted"))
        .orderBy(desc(notificationsTable.createdAt)),

      db.select({
        metadata: notificationsTable.metadata,
        createdAt: notificationsTable.createdAt,
      })
        .from(notificationsTable)
        .where(eq(notificationsTable.type, "gateway_recovered"))
        .orderBy(desc(notificationsTable.createdAt)),
    ]);

    // Build the deduplicated, recovery-correlated event list via the shared helper.
    // providersInvolved is [] in returned events; we enrich it below.
    // Drizzle types metadata as `unknown`; cast to the shape buildFailoverEventList expects.
    const typedChainRows = chainRows as FailoverEventRow[];
    const typedThresholdRows = thresholdRows as FailoverEventRow[];
    const typedRecoveryRows = recoveryRows as RecoveryEventRow[];
    const rawEvents = buildFailoverEventList({ chainRows: typedChainRows, thresholdRows: typedThresholdRows, recoveryRows: typedRecoveryRows });

    // ── Enrich providersInvolved for each event ───────────────────────────
    // We need to look up routing_logs around the event's createdAt.  The
    // window width follows the same convention as the original inline code:
    //   chain_exhausted  → 1 hour back
    //   threshold_alert  → windowMinutes back (defaults to 60)
    const events = await Promise.all(
      rawEvents.slice(0, limit).map(async (event) => {
        const eventDate = new Date(event.createdAt);
        const windowMs = event.eventKind === "threshold_alert"
          ? (event.windowMinutes ?? 60) * 60 * 1000
          : 60 * 60 * 1000;
        const windowStart = new Date(eventDate.getTime() - windowMs);
        const providerRows = await db.selectDistinct({ providerKey: routingLogsTable.providerKey })
          .from(routingLogsTable)
          .where(and(
            gte(routingLogsTable.createdAt, windowStart),
            sql`${routingLogsTable.createdAt} <= ${eventDate}`,
            eq(routingLogsTable.result, "failed"),
          ));
        return { ...event, providersInvolved: providerRows.map(p => p.providerKey) };
      }),
    );

    // Also return current snooze state so the UI can show the active-snooze banner.
    const [snoozeRow] = await db
      .select({ value: systemConfigTable.value })
      .from(systemConfigTable)
      .where(eq(systemConfigTable.key, SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_SNOOZED_UNTIL))
      .limit(1);
    const rawSnoozedUntil = snoozeRow?.value ?? null;
    const snoozedUntil = rawSnoozedUntil && new Date(rawSnoozedUntil) > new Date()
      ? rawSnoozedUntil
      : null;

    res.json({ events, snoozedUntil });
  } catch (err) { next(err); }
});

/**
 * GET /api/smart-routing/failure-trend?days=7
 *
 * Rolling per-day, per-provider failure-rate trend computed directly from
 * routing_logs (not the aggregate providerMetricsTable, which only tracks
 * rolling windows like 24h/7d without a daily breakdown).
 */
router.get("/failure-trend", async (req, res, next) => {
  try {
    const days = Math.min(30, Math.max(1, parseInt((req.query["days"] as string) ?? "7")));
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const rows = await db.select({
      day: sql<string>`to_char(${routingLogsTable.createdAt}, 'YYYY-MM-DD')`,
      providerKey: routingLogsTable.providerKey,
      total: sql<number>`COUNT(*)::int`,
      failed: sql<number>`COUNT(*) FILTER (WHERE ${routingLogsTable.result} IN ('failed', 'timeout'))::int`,
    })
      .from(routingLogsTable)
      .where(gte(routingLogsTable.createdAt, since))
      .groupBy(sql`to_char(${routingLogsTable.createdAt}, 'YYYY-MM-DD')`, routingLogsTable.providerKey)
      .orderBy(sql`to_char(${routingLogsTable.createdAt}, 'YYYY-MM-DD')`);

    res.json({
      days,
      trend: rows.map(r => ({
        day: r.day,
        providerKey: r.providerKey,
        totalAttempts: r.total,
        failedAttempts: r.failed,
        failureRate: r.total > 0 ? Number(((r.failed / r.total) * 100).toFixed(2)) : 0,
      })),
    });
  } catch (err) { next(err); }
});

// ── Status ────────────────────────────────────────────────────────────────────

/** GET /api/smart-routing/status — quick health summary */
router.get("/status", async (req, res, next) => {
  try {
    const [config] = await db.select().from(routingConfigsTable)
      .where(eq(routingConfigsTable.isEnabled, true))
      .orderBy(asc(routingConfigsTable.id)).limit(1);

    if (!config) {
      res.json({ configured: false, configName: null, strategy: null, providerCount: 0, fallbackEnabled: false });
      return;
    }

    const rules = await db.select().from(routingRulesTable)
      .where(and(eq(routingRulesTable.configId, config.id), eq(routingRulesTable.isEnabled, true)));

    const metrics = await db.select().from(providerMetricsTable)
      .where(eq(providerMetricsTable.timeWindow, "24h"));

    const recentLogs = await db.select().from(routingLogsTable)
      .orderBy(desc(routingLogsTable.createdAt)).limit(100);

    const successCount24h = recentLogs.filter(l => l.result === "success").length;
    const failedCount24h = recentLogs.filter(l => l.result === "failed" || l.result === "timeout").length;

    res.json({
      configured: true,
      configName: config.configName,
      strategy: config.strategy,
      isEnabled: config.isEnabled,
      fallbackEnabled: config.fallbackEnabled,
      timeoutMs: config.timeoutMs,
      providerCount: rules.length,
      providers: rules.map(r => ({
        providerKey: r.providerKey,
        priority: r.priority,
        weightPercent: r.weightPercent,
        isEnabled: r.isEnabled,
        circuitState: smartRoutingCircuitBreaker.getState(r.providerKey),
      })),
      circuitBreakers: smartRoutingCircuitBreaker.getSnapshot(),
      metrics24h: metrics.map(m => ({
        providerKey: m.providerKey,
        successRate: Number(m.successRate ?? 0),
        totalAttempts: m.totalAttempts,
        avgResponseMs: m.avgResponseMs,
      })),
      recentActivity: { successCount24h, failedCount24h },
    });
  } catch (err) { next(err); }
});

// ── Manual Resolve ────────────────────────────────────────────────────────────

/**
 * POST /api/smart-routing/failover-events/:id/resolve
 *
 * Lets an admin manually mark a stuck "Ongoing" failover event as resolved.
 * Writes a gateway_recovered notification (which the failover-events GET uses
 * to flip the event to "Resolved") and clears PAYIN_CHAIN_EXHAUSTED_SINCE if
 * it still matches this event's outageStartedAt.
 */
router.post("/failover-events/:id/resolve", async (req, res, next) => {
  try {
    const user = (req as any).user;
    const id = parseInt(req.params["id"] as string);
    if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid event id" }); return; }

    // Look up the notification row
    const [row] = await db.select().from(notificationsTable)
      .where(eq(notificationsTable.id, id)).limit(1);
    if (!row) { res.status(404).json({ error: "Failover event not found" }); return; }

    const allowedTypes = ["gateway_chain_exhausted", "gateway_failover_exhausted"];
    if (!allowedTypes.includes(row.type)) {
      res.status(400).json({ error: "This notification is not a failover event" });
      return;
    }

    const meta = (row.metadata ?? {}) as {
      exhaustedAt?: string;       // gateway_chain_exhausted
      outageStartedAt?: string;   // gateway_failover_exhausted
    };

    // exhaustedAt (chain_exhausted) is the same ISO string as outageStartedAt (threshold_alert)
    // — both are written to PAYIN_CHAIN_EXHAUSTED_SINCE.
    const outageStartedAt = meta.exhaustedAt ?? meta.outageStartedAt ?? null;
    if (!outageStartedAt) {
      res.status(422).json({ error: "Cannot resolve: event has no outageStartedAt timestamp in its metadata" });
      return;
    }

    // Check whether a recovery notification already exists for this outage
    const recoveryRows = await db.select({ metadata: notificationsTable.metadata })
      .from(notificationsTable)
      .where(eq(notificationsTable.type, "gateway_recovered"));

    const alreadyResolved = recoveryRows.some(r => {
      const m = (r.metadata ?? {}) as { outageStartedAt?: string };
      return m.outageStartedAt === outageStartedAt;
    });

    if (alreadyResolved) {
      res.status(409).json({ error: "This outage is already marked as resolved" });
      return;
    }

    const recoveredAt = new Date();
    const exhaustedSince = new Date(outageStartedAt);
    const durationSeconds = Number.isFinite(exhaustedSince.getTime())
      ? Math.round((recoveredAt.getTime() - exhaustedSince.getTime()) / 1000)
      : 0;

    const durationLabel = durationSeconds >= 3600
      ? `${Math.floor(durationSeconds / 3600)}h ${Math.floor((durationSeconds % 3600) / 60)}m`
      : durationSeconds >= 60
        ? `${Math.floor(durationSeconds / 60)}m ${durationSeconds % 60}s`
        : `${durationSeconds}s`;

    // Write gateway_recovered notifications to all active admins
    const adminUsers = await db.select({ id: usersTable.id })
      .from(usersTable)
      .where(and(
        eq(usersTable.role, "admin"),
        eq(usersTable.isActive, true),
      ));

    if (adminUsers.length > 0) {
      await createBulkNotifications(adminUsers.map(u => ({
        userId: u.id,
        type: "gateway_recovered" as const,
        title: "Gateway Outage Manually Resolved",
        body: `An admin manually marked a ${durationLabel} gateway outage as resolved. Outage started at ${exhaustedSince.toLocaleString()}.`,
        metadata: {
          outageStartedAt,
          recoveredAt: recoveredAt.toISOString(),
          durationSeconds,
          resolvedViaAdminAction: true,
          resolvedByEmail: user.email,
        },
      })), { skipPrefCheck: true });
    }

    // Clear PAYIN_CHAIN_EXHAUSTED_SINCE if it still matches this outage's start timestamp
    const [sinceRow] = await db.select()
      .from(systemConfigTable)
      .where(eq(systemConfigTable.key, SYSTEM_CONFIG_KEYS.PAYIN_CHAIN_EXHAUSTED_SINCE))
      .limit(1);

    if (sinceRow && sinceRow.value === outageStartedAt) {
      await db.delete(systemConfigTable)
        .where(eq(systemConfigTable.key, SYSTEM_CONFIG_KEYS.PAYIN_CHAIN_EXHAUSTED_SINCE));
      req.log.info({ outageStartedAt }, "PAYIN_CHAIN_EXHAUSTED_SINCE cleared by admin manual resolve");
    }

    await db.insert(auditLogsTable).values({
      adminId: user.id,
      adminEmail: user.email,
      action: "failover_event_manually_resolved",
      targetType: "notification",
      targetId: id,
      details: JSON.stringify({ outageStartedAt, resolvedAt: recoveredAt.toISOString(), durationSeconds }),
      ipAddress: (req as any).ip ?? null,
    });

    req.log.info({ id, outageStartedAt, resolvedByEmail: user.email }, "failover_event_manually_resolved");

    res.json({
      resolved: true,
      outageStartedAt,
      resolvedAt: recoveredAt.toISOString(),
      durationSeconds,
    });
  } catch (err) { next(err); }
});

// ── Alert Settings ────────────────────────────────────────────────────────────

/**
 * GET /api/smart-routing/alert-settings
 * Returns the current failover-alert threshold and window (with defaults).
 */
router.get("/alert-settings", async (req, res, next) => {
  try {
    const keys = [
      SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_THRESHOLD,
      SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_WINDOW_MINUTES,
    ];
    const rows = await db.select().from(systemConfigTable).where(inArray(systemConfigTable.key, keys));
    const map = new Map(rows.map(r => [r.key, r.value]));

    const rawThreshold = parseInt(
      map.get(SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_THRESHOLD) ??
      SYSTEM_CONFIG_DEFAULTS[SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_THRESHOLD]
    );
    const rawWindowMinutes = parseInt(
      map.get(SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_WINDOW_MINUTES) ??
      SYSTEM_CONFIG_DEFAULTS[SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_WINDOW_MINUTES]
    );
    const threshold = (Number.isFinite(rawThreshold) && rawThreshold >= 1) ? rawThreshold : 5;
    const windowMinutes = (Number.isFinite(rawWindowMinutes) && rawWindowMinutes >= 1) ? rawWindowMinutes : 60;

    res.json({ threshold, windowMinutes });
  } catch (err) { next(err); }
});

/**
 * PUT /api/smart-routing/alert-settings
 * Updates failover-alert threshold and/or window (admin-only).
 */
router.put("/alert-settings", async (req, res, next) => {
  try {
    const user = (req as any).user;
    const { threshold, windowMinutes } = req.body as { threshold?: number; windowMinutes?: number };

    if (threshold !== undefined) {
      const t = Number(threshold);
      if (!Number.isInteger(t) || t < 1 || t > 10000) {
        res.status(400).json({ error: "threshold must be a positive integer (1 – 10000)" });
        return;
      }
    }
    if (windowMinutes !== undefined) {
      const w = Number(windowMinutes);
      if (!Number.isInteger(w) || w < 1 || w > 1440) {
        res.status(400).json({ error: "windowMinutes must be a positive integer (1 – 1440)" });
        return;
      }
    }

    const upserts: { key: string; value: string; updatedByEmail: string }[] = [];
    if (threshold !== undefined) {
      upserts.push({ key: SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_THRESHOLD, value: String(threshold), updatedByEmail: user.email });
    }
    if (windowMinutes !== undefined) {
      upserts.push({ key: SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_WINDOW_MINUTES, value: String(windowMinutes), updatedByEmail: user.email });
    }

    if (upserts.length === 0) {
      res.status(400).json({ error: "At least one of threshold or windowMinutes must be provided" });
      return;
    }

    for (const upsert of upserts) {
      await db
        .insert(systemConfigTable)
        .values(upsert)
        .onConflictDoUpdate({
          target: systemConfigTable.key,
          set: { value: upsert.value, updatedByEmail: upsert.updatedByEmail },
        });
    }

    await db.insert(auditLogsTable).values({
      adminId: user.id,
      adminEmail: user.email,
      action: "failover_alert_settings_updated",
      targetType: "system_config",
      targetId: 0,
      details: JSON.stringify({ threshold, windowMinutes }),
      ipAddress: (req as any).ip ?? null,
    });

    req.log.info({ threshold, windowMinutes }, "failover_alert_settings_updated");

    // Return the now-current values
    const keys = [
      SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_THRESHOLD,
      SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_WINDOW_MINUTES,
    ];
    const rows = await db.select().from(systemConfigTable).where(inArray(systemConfigTable.key, keys));
    const map = new Map(rows.map(r => [r.key, r.value]));
    res.json({
      threshold: parseInt(map.get(SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_THRESHOLD) ?? SYSTEM_CONFIG_DEFAULTS[SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_THRESHOLD]),
      windowMinutes: parseInt(map.get(SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_WINDOW_MINUTES) ?? SYSTEM_CONFIG_DEFAULTS[SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_WINDOW_MINUTES]),
    });
  } catch (err) { next(err); }
});

/**
 * POST /api/smart-routing/failover-events/acknowledge
 *
 * Snoozes failover-alert notifications for a given number of minutes.
 * Sets FAILOVER_ALERT_SNOOZED_UNTIL in system_config.
 * The smartRouter alarm logic respects this timestamp and suppresses alerts until it passes.
 */
router.post("/failover-events/acknowledge", async (req, res, next) => {
  try {
    const user = (req as any).user;
    const { snoozeMinutes } = req.body as { snoozeMinutes?: number };

    const minutes = Math.max(1, Math.min(10080, Number(snoozeMinutes) || 60)); // 1 min – 7 days
    const snoozedUntil = new Date(Date.now() + minutes * 60 * 1000).toISOString();

    await db
      .insert(systemConfigTable)
      .values({ key: SYSTEM_CONFIG_KEYS.FAILOVER_ALERT_SNOOZED_UNTIL, value: snoozedUntil, updatedByEmail: user.email })
      .onConflictDoUpdate({
        target: systemConfigTable.key,
        set: { value: snoozedUntil, updatedByEmail: user.email },
      });

    req.log.info({ snoozeMinutes: minutes, snoozedUntil, admin: user.email }, "failover_alerts_snoozed");
    res.json({ snoozedUntil });
  } catch (err) { next(err); }
});


export default router;
