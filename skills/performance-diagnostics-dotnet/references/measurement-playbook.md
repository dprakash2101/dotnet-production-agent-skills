# Performance measurement playbook

Read only the sections relevant to the symptom. Measure first; every change needs a before/after number.

## Frame the problem

Record: workload (request mix, data size, concurrency), the metric that matters (p50/p95/p99 latency, throughput, memory, CPU), the target, build configuration (Release), runtime version, GC mode, host size, and warmup. Reproduce with the smallest representative workload before changing anything.

## Pick the tool

| Question | Tool |
| --- | --- |
| Live runtime health (CPU, GC, thread pool, exceptions) | `dotnet-counters monitor --process-id <pid> System.Runtime` |
| Where is CPU time going | `dotnet-trace collect --process-id <pid> --profile cpu-sampling` (open in PerfView, Visual Studio or speedscope) |
| What allocates | allocation/GC events via `dotnet-trace`, `dotnet-gcdump collect`, or the IDE allocation profiler |
| Why are requests stuck | `dotnet-stack report -p <pid>` and counters (thread-pool queue length) |
| Is this micro-change faster | BenchmarkDotNet, Release mode, `[MemoryDiagnoser]`, realistic inputs |
| Slow SQL or remote calls | provider query logs/plans, OpenTelemetry traces, `EXPLAIN`/execution plans |

Prefer sampling and counters over heavy tracing in production. `dotnet-dump`/full dumps contain memory contents (tokens, PII); capture only with authorization, store and delete according to policy.

## Symptom guide

- **High latency with low CPU, thread-pool queue growing, thread count climbing**: suspect thread-pool starvation from sync-over-async (`.Result`, `.Wait()`), blocking I/O on request threads, or heavy synchronous work on request threads. Fix the blocking call; raising minimum threads only hides it.
- **High CPU**: sample first. Common causes: serialization of large payloads, regex backtracking, LINQ over large in-memory sets, logging at high volume, tight retry loops.
- **High allocation rate / frequent Gen0/Gen1**: find top allocators; look for string concatenation in loops, per-request large buffers, `ToList()` on large sequences, boxing, closures in hot paths.
- **Gen2 growth or large-object-heap churn** (objects over ~85,000 bytes): look for big arrays/strings, unbounded caches, static collections, event handler leaks. Use `dotnet-gcdump` before and after load to compare retained types.
- **Contention**: `monitor-lock-contention-count`, long `lock` regions, a single hot `ConcurrentDictionary` key, one `SemaphoreSlim`.
- **Database-dominated time**: N+1 queries, missing indexes, unbounded result sets, tracking overhead, chatty round trips; verify with query logging before touching C#.
- **Slow only at startup**: check JIT/ReadyToRun/tiered settings and eager initialization before micro-optimizing.

## Change discipline

1. Change one thing; keep the diff small and behavior identical.
2. Re-run the same workload and compare like-for-like (same machine state, warmup, iterations). Note run-to-run variance; treat differences inside the noise as no change.
3. Run the relevant tests for correctness; performance work must not change results, ordering or error behavior.
4. Do not add pooling, `Span<T>` rewrites, caches or parallelism unless a measurement shows a benefit that justifies the complexity and risk.

## Report

State the workload, environment, baseline and after numbers, what evidence identified the bottleneck, and what remains uncertain.
