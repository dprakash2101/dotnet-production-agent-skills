# Deployment readiness checks

Read only the sections relevant to the change. Confirm each item against the repository's real pipeline and manifests before asserting it.

## Health endpoints

- Keep **liveness** and **readiness** separate. Liveness answers "is the process wedged?" and must not call databases or other services; a dependency outage must never cause restarts.
- Readiness answers "can this instance accept work now?". Include only dependencies the instance cannot serve without, with short timeouts. Tag checks and map each endpoint with a predicate:

```csharp
builder.Services.AddHealthChecks()
    .AddCheck("self", () => HealthCheckResult.Healthy(), tags: ["live"])
    .AddNpgSql(connectionString, tags: ["ready"]);   // provider check package as already used

app.MapHealthChecks("/health/live",  new() { Predicate = r => r.Tags.Contains("live") });
app.MapHealthChecks("/health/ready", new() { Predicate = r => r.Tags.Contains("ready") });
```

- Do not expose detailed health output (versions, connection strings, exception text) publicly. Check authorization and network exposure of the endpoints.
- Configure startup probes for slow starts instead of loosening liveness.

## Startup and configuration

- Fail fast on missing or invalid configuration: bind options with `ValidateDataAnnotations().ValidateOnStart()` so a bad deployment never becomes ready.
- Nested keys map to environment variables with a double underscore (`ConnectionStrings__Main`, `Section__Key`). Verify names and casing in the manifest.
- Secrets come from the platform secret store, not the image, source control, build args, or logs. Confirm nothing prints configuration at startup.
- Check `ASPNETCORE_ENVIRONMENT`, listening ports/URLs, and that development-only behavior (developer exception page, Swagger exposure, seed data) is off.
- Behind a proxy or load balancer, verify `UseForwardedHeaders` with trusted proxies/networks, HTTPS redirection, HSTS, and data-protection key persistence shared across instances.
- Do not run EF migrations automatically at startup in a multi-instance rollout; use a controlled migration step with an ordering plan.

## Container and runtime

- Match the image's runtime to the target framework; prefer the repository's base image policy and pinned tags/digests.
- Run as non-root where the image supports it and make writable paths (temp, data protection keys, logs) explicit.
- Set memory and CPU limits deliberately; .NET reads container limits, so confirm the limit leaves headroom for GC, native memory and spikes.
- Prefer stdout/stderr structured logging over local files in containers.

## Graceful shutdown

- Orchestrator grace period must exceed `HostOptions.ShutdownTimeout` plus the load balancer's deregistration delay; otherwise in-flight requests are killed.
- On termination the instance should fail readiness first, stop accepting new work, finish bounded in-flight work, then exit. Check hosted services honor the stopping token (see `background-services-dotnet`).

## Rollout and rollback

- Write down the order: schema (expand) → application → backfill → cleanup (contract). Old and new application versions must both work against the intermediate schema.
- State what is reversible. Application rollback is usually cheap; destructive migrations, queue message format changes and external contract changes are not.
- Define go/no-go signals before rollout (error rate, latency, saturation, queue depth, business metric) and who watches them. Prefer canary/gradual exposure when the platform supports it.
- Feature flags need an owner and a removal plan; confirm the default is safe when the flag service is unreachable.

## Report

List prerequisites, the commands actually run, what remains unverified in the real environment, and the rollback path.
