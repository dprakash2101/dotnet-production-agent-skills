---
name: fault-tolerance
description: Use when the user wants a .NET system to keep working or degrade safely when a dependency fails, such as Redis, database, HTTP API, or message broker timeouts or outages; covers fallback, graceful degradation, timeouts, circuit breakers, bulkheads, load shedding, and fail-open versus fail-closed decisions. Retries are handled by retry-resilience.
---

# Fault tolerance

Start from the failure, not the pattern. For each dependency the changed code touches, decide what the system must do when it is slow, unavailable, or returns errors, and make that behavior explicit, bounded, and tested. Inspect existing timeouts, handlers, resilience pipelines, health checks, and failure policies first; extend them rather than adding a second mechanism.

1. **Classify the dependency.** Is it an optimization (cache, recommendations, enrichment), required for correctness (primary database, payment, authorization), or a side effect that can be deferred (email, analytics, notifications)? The class decides the behavior.
2. **Choose the failure behavior per class.**
   - Optimization: degrade. Treat Redis timeouts as a miss and use the source of truth, return a reduced response, or skip the enrichment. Protect the source from the extra load.
   - Required for correctness: fail fast with a clear, sanitized error. Never substitute stale or guessed data unless the business accepts it and the response says so.
   - Deferrable side effect: persist the intent durably (outbox/queue) and process later; do not block or fail the user request.
   - Security decisions (authentication, authorization, rate limits, fraud checks, locks that guard invariants): fail **closed** unless the owner has explicitly accepted fail-open for that flow. A cache outage must never grant access.
3. **Bound everything.** Set a timeout shorter than the caller's deadline on every remote call, so a slow dependency cannot consume request threads or connections. Limit concurrency to a dependency so one failure cannot starve unrelated work (bulkhead).
4. **Stop hammering a failing dependency.** Use a circuit breaker or the platform's equivalent so repeated failures short-circuit quickly and probe for recovery, instead of every request waiting for a timeout. Keep the fallback cheap; it must not call the same failing dependency.
5. **Protect what remains.** Shed or queue load when saturated, avoid stampedes when the source must absorb cache misses, and keep recovery gradual so a returning dependency is not flooded.
6. **Make degradation visible.** Emit logs, metrics, and health state that say a fallback is active, how often, and for which dependency. Readiness should reflect inability to serve; a degraded optimization should not remove the instance from rotation. Do not hide failures behind silent fallbacks.

Do not add retries here; apply `retry-resilience` when retries are requested or already required, and ensure policies layered with timeouts and breakers do not multiply attempts. Do not wrap every call in resilience machinery unprompted; apply it where a failure mode matters and the behavior has been decided.

Test the failure, not just the success: inject timeouts, exceptions, and slow responses at the boundary and assert the chosen behavior, the response contract, the metrics, and recovery when the dependency returns. Report which failure modes are covered and which remain unverified.

Read [references/dependency-failure-patterns.md](references/dependency-failure-patterns.md) for a worked Redis example, .NET building blocks, and failure-injection tests; skip it for small changes it does not touch.
