# Observability signals for .NET

Read only the sections relevant to the change. Reuse the repository's existing OpenTelemetry/exporter setup.

## Traces

- Register your own `ActivitySource` once (`static readonly ActivitySource Source = new("Company.Service")`) and include it with `AddSource("Company.Service")`. Spans are created only for registered, sampled sources.
- ASP.NET Core and `HttpClient` instrumentation already create server/client spans and propagate W3C `traceparent`. Do not duplicate them with manual spans.
- Add manual spans for meaningful units of work (a message handler, a business operation, a significant batch step), not for every method. Use `ActivityKind.Producer/Consumer` for messaging.
- **Messaging does not propagate automatically** unless the client library instruments it. Inject `traceparent` (and `tracestate`) into message attributes when publishing and extract it with `Propagators.DefaultTextMapPropagator` when consuming, then start the consumer span from that parent context (or add a link for batch/fan-in).
- Record failures with `activity.SetStatus(ActivityStatusCode.Error, shortMessage)`; keep exception messages and stack traces free of sensitive data.
- Baggage is sent to every downstream service, including third parties. Never put identifiers or personal data in baggage.

## Metrics

- Use `System.Diagnostics.Metrics`: `Meter` created once, `Counter<T>` for counts, `Histogram<T>` for durations and sizes, `UpDownCounter<T>` for in-flight/queue depth, observable gauges for sampled values. Register with `AddMeter(...)`.
- Name by what is measured with units (`orders.processing.duration` in seconds, `queue.depth`). Follow existing naming and semantic conventions.
- Tags must be **bounded**: route template (not raw URL), status class, operation name, outcome. Never use user, tenant, order, request IDs, emails, or free-text error messages as tags; each distinct value creates a new time series and cost.
- Cover the four signals that drive action: traffic, errors, latency distribution, saturation (queue depth, pool usage, in-flight work).

## Logs, correlation and redaction

- Logs should carry the active trace/span IDs via the logging integration so one request can be followed across signals.
- Redact at the source. Tokens, credentials, connection strings, full request/response bodies and personal data must not appear in logs, span attributes, metric tags, exception data or baggage. Prefer allow-lists of attributes over block-lists.
- Follow the approved retention policy; telemetry is often retained longer and read by more people than application data.

## Sampling

- Head sampling (`ParentBasedSampler` over a ratio sampler) is cheap but blind to outcome; tail sampling in a collector can keep all errors and slow traces. Make sure error and high-latency traces are not sampled away.
- Respect the parent's sampling decision so traces are not broken across services.
- Estimate volume and cost before raising sampling rates or adding high-volume spans.

## Alerts

- Alert on user-visible symptoms (error rate, latency, availability, backlog age) before internal causes. Each alert needs an owner, a threshold rationale, and a runbook or next action.
- Avoid alerts that fire constantly or cannot be acted on; they train people to ignore them.

## Testing

- Assert spans with an `ActivityListener` (name, kind, status, parent, and absence of sensitive tags) and metrics with `MeterListener` or the OpenTelemetry in-memory exporter.
- Test propagation across the actual boundary used (HTTP handler, message round trip) and a redaction case where sensitive input is present.
