# Dependency failure patterns for .NET

Read only the sections relevant to the change. Check installed package versions and the repository's existing resilience setup before using any API below.

## Decision table

| Dependency | If it fails | Typical behavior |
| --- | --- | --- |
| Cache (Redis, in-memory distributed cache) | Slow or down | Treat as miss, read source, bounded timeout, breaker, stampede protection |
| Primary database | Slow or down | Fail fast, sanitized 503/500 per API contract; no invented data |
| Read-only enrichment API | Slow or down | Omit the enrichment or use clearly marked last-known value |
| Payment / authorization / identity | Slow or down | Fail closed; never approve on failure |
| Email, analytics, audit-lite events | Slow or down | Outbox/queue and process later; do not fail the request |
| Message broker (publish) | Down | Outbox so the business change is not lost; backlog alert |
| Rate limiter / lock store | Down | Decide per flow; protective limits fail closed, best-effort limits may fail open with an alarm |

Record the decision in code comments or docs where the owner can review it.

## Worked example: Redis timeout must not break the request

Goal: a Redis outage or slowdown degrades to the source of truth within a bounded time and does not overload it.

1. **Client configuration (StackExchange.Redis).** Set `AbortOnConnectFail = false` so the app starts and reconnects in the background even if Redis is down, and set explicit `ConnectTimeout` and `AsyncTimeout` values below the request deadline. Reuse one multiplexer; never create connections per request.
2. **Cache access wrapper.** Catch only dependency failures (`RedisConnectionException`, `RedisTimeoutException`, `TimeoutException`), not programming errors. Do not catch the caller's cancellation. On failure, return a miss and record a metric.
3. **Bounded per-call time.** Link the caller's token with a short cache-specific timeout so a hung Redis call cannot consume the whole request budget.
4. **Circuit breaker.** After repeated failures, skip Redis for a break period, then probe. While open, go straight to the source without waiting for a timeout.
5. **Protect the source.** On a miss, allow one loader per key (single-flight / per-key lock with a bounded wait) and cap overall concurrent loads, since the source now takes the full read load. Consider a small in-process cache with a short TTL as a second layer for hot keys only if it is acceptable for data to be briefly stale.
6. **Writes.** A failed cache write after a successful source write is not a request failure: log, count it, and let the TTL or an invalidation path correct it. Never leave the source of truth unwritten because the cache failed.
7. **Sensitive values.** Credential or token caching has stricter rules in `redis-dotnet`; on cache failure, re-obtain through the normal secure path, never from an unauthenticated fallback.

```csharp
public async Task<T> GetOrLoadAsync<T>(string key, Func<CancellationToken, Task<T>> load, CancellationToken ct)
{
    if (!_breaker.IsOpen)                               // breaker state comes from the resilience pipeline in use
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(_options.CacheTimeout);          // short, cache-specific budget
        try
        {
            var hit = await _cache.GetAsync<T>(key, cts.Token);
            if (hit is not null) return hit;
        }
        catch (Exception ex) when (IsDependencyFailure(ex) && !ct.IsCancellationRequested)
        {
            _metrics.CacheFailure("redis", ex.GetType().Name);
            _logger.LogWarning(ex, "Cache read failed; using source for {Operation}", "GetOrLoad");
        }
    }
    return await _singleFlight.RunAsync(key, load, ct); // source of truth, one loader per key
}
```

Adapt names to the repository's abstractions; the shape matters: bounded cache call, narrow catch, metric, then the source.

## Building blocks

- **Timeouts.** `HttpClient.Timeout`, `CancellationTokenSource.CancelAfter`, command/connect timeouts on database and Redis clients. Total budget at the edge, smaller budgets per hop.
- **Resilience pipelines.** `Microsoft.Extensions.Http.Resilience` (`AddStandardResilienceHandler`, `AddResilienceHandler`) and Polly v8 `ResiliencePipeline` (timeout, circuit breaker, rate limiter, concurrency limiter, fallback). Configure breaker sampling (failure ratio, minimum throughput, sampling duration) and break duration from real traffic; a breaker with minimum throughput never reached never opens. Confirm which strategies the standard handler already applies, and avoid stacking extra ones.
- **Bulkheads.** Per-dependency concurrency limits (`SemaphoreSlim`, `ConcurrencyLimiter`, separate `HttpClient` per upstream, separate connection pools or worker pools for critical vs best-effort work).
- **Load shedding.** ASP.NET Core rate limiting middleware, bounded queues, and returning `503` with `Retry-After` when saturated, rather than accepting work that will time out.
- **Fallback sources.** Last-known-good values with an age limit and a flag in the response; static defaults for non-critical features; feature flags to disable a failing optional feature quickly.
- **Durable deferral.** Outbox pattern for side effects, as described in `distributed-workflows`.
- **Health.** Separate liveness from readiness (`deployment-readiness-dotnet`); a degraded optional dependency may be reported as degraded without failing readiness.

## Pitfalls

- Catching `Exception` broadly and returning defaults hides bugs and data corruption. Catch known dependency failure types and let others propagate.
- A fallback that calls the same failing dependency, or an unbounded fallback, turns one failure into two.
- Timeouts longer than the caller's own timeout do nothing useful; layered timeouts and retries can multiply total wait.
- Failing open on security-relevant checks, or serving stale authorization or pricing data without an explicit decision.
- A breaker per call site instead of per dependency, or one global breaker for unrelated dependencies.
- Silent degradation with no metric, so an outage is discovered by customers.
- Thundering herd when the dependency recovers: the source is hammered by simultaneous reloads, or every instance probes at once.

## Failure-injection tests

- Replace the dependency with a test double that throws timeouts, throws connection errors, and responds slowly; assert that the response matches the chosen behavior (correct data from the source, reduced response, or sanitized error) within the time budget.
- Assert the dependency is **not** called while the breaker is open, and that it is probed and used again after recovery (use `FakeTimeProvider` to advance the break period).
- Assert degradation is observable: the metric increments and the log entry carries no sensitive data.
- Assert concurrent misses result in one source load per key and that total source concurrency stays bounded.
- For real-provider confidence, stop or pause the dependency container in an integration test and verify the application stays responsive and recovers, noting that emulators may not reproduce real timeout behavior.
