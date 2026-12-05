# Background worker patterns

Read only the sections relevant to the change. Follow the existing hosting model (hosted services, Quartz/Hangfire, queue triggers) rather than introducing another.

## Lifecycle facts to design around

- An unhandled exception in `BackgroundService.ExecuteAsync` stops the host by default (`BackgroundServiceExceptionBehavior.StopHost`). Catch per iteration/message, log, and decide deliberately between continue, back off, or crash and let the platform restart.
- Startup is held up until `ExecuteAsync` yields its first `await`. Do synchronous or slow initialization asynchronously (or `await Task.Yield()` first) so the app can start and report readiness.
- On shutdown `stoppingToken` is cancelled, then the host waits up to `HostOptions.ShutdownTimeout` for `StopAsync`. Work still running afterwards is abandoned. Keep the timeout shorter than the orchestrator's termination grace period.
- Treat `OperationCanceledException` caused by `stoppingToken` as normal completion, not an error.

## Periodic work

```csharp
protected override async Task ExecuteAsync(CancellationToken stoppingToken)
{
    using var timer = new PeriodicTimer(_interval, _timeProvider);
    try
    {
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = _scopeFactory.CreateAsyncScope();     // scoped services per run
                await scope.ServiceProvider.GetRequiredService<IJob>().RunAsync(stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogError(ex, "Scheduled run failed");                 // continue to the next tick
            }
        }
    }
    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
}
```

- `PeriodicTimer` does not overlap runs: a slow run delays the next tick. Decide whether skipping, queueing or overlapping is correct.
- Inject `TimeProvider` so tests can advance time with `FakeTimeProvider` instead of sleeping.
- With several instances, scheduled work runs on every instance. Use a lease/lock, a single-instance deployment, or idempotent work.

## Queue-fed workers

- Use a **bounded** `Channel<T>` (`Channel.CreateBounded<T>(new BoundedChannelOptions(capacity) { FullMode = BoundedChannelFullMode.Wait })`) so producers feel backpressure. An unbounded queue hides overload until memory runs out.
- Consume with `await foreach (var item in reader.ReadAllAsync(ct))`; run a fixed number of consumer tasks (or `Parallel.ForEachAsync` with `MaxDegreeOfParallelism`) sized to downstream capacity.
- On stop, complete the writer (`writer.Complete()`), let consumers drain within a bounded window using a linked token with a timeout, and define what happens to remaining items (persisted, re-queued, or lost). In-memory queues lose work on crash; use durable storage when loss is unacceptable.
- Acknowledge an external message only after the work has completed or been durably handed off.

## Failure handling

- Classify per item: transient (retry only if requested or already required by the architecture), permanent/poison (dead-letter or park with context), and ambiguous (outcome unknown, so the retry must be idempotent).
- Make side effects idempotent with a stable key and check-then-act under a unique constraint, not an in-memory set.
- Log with item identifiers that are safe to log, attempt counts and outcome; avoid logging payloads.

## Dependency lifetimes

- Hosted services are singletons. Create a scope per unit of work for scoped services (`DbContext`, per-request clients) and never share one scope across concurrent consumers.
- Do not capture scoped services in fields or lambdas that outlive the scope.

## Tests

- Drive the service with a fake queue and `FakeTimeProvider`; coordinate with `TaskCompletionSource` or awaiting a signal, not `Task.Delay`.
- Cover: cancellation mid-item, host stop with in-flight work, full queue, one failing item not stopping others, duplicate delivery, and scope disposal.
