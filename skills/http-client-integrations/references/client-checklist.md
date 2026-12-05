# Outbound HTTP checklist

Read only the sections relevant to the change. Check the installed `Microsoft.Extensions.Http*` versions and the repository's existing handlers before applying anything here.

## Lifetime and registration

- Register a typed or named client with `AddHttpClient`; let the factory manage handlers. Never create and dispose a raw `HttpClient` per call (socket exhaustion).
- If a long-lived `HttpClient` or typed client must live in a singleton, give it a `SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(2) }` so DNS changes are honored. Do not capture factory-created typed clients in singletons.
- Set `BaseAddress`, default headers, and `Timeout` at registration. Keep per-request state (auth, correlation) in handlers or on the request, not on shared default headers.

## Timeouts and cancellation

- `HttpClient.Timeout` is a single overall limit for the call (including reading the body unless `ResponseHeadersRead` is used). Choose it from the caller's own deadline; the sum of attempts and waits must fit inside that budget.
- Pass the caller's `CancellationToken` to every call. To add a per-call limit, link tokens: `using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct); cts.CancelAfter(limit);`.
- Distinguish outcomes: caller cancelled (`ct.IsCancellationRequested`, propagate), timed out (`TaskCanceledException` with the caller token not cancelled), transport failure (`HttpRequestException`), unsuccessful status, and invalid payload (`JsonException`). Each maps to a different result at your boundary.

## Responses

- Dispose `HttpResponseMessage` (or use `using var`). For large or streamed bodies use `HttpCompletionOption.ResponseHeadersRead` and read from `ReadAsStreamAsync(ct)`; otherwise the whole body is buffered.
- Bound untrusted response sizes (check `Content.Headers.ContentLength`, cap streamed reads). `MaxResponseContentBufferSize` defaults to a very large value.
- `EnsureSuccessStatusCode()` throws away the body. When the upstream error body matters, read a bounded amount before translating, and never forward raw upstream error text to your callers.
- Deserialize with `ReadFromJsonAsync<T>(ct)` and the repository's serializer options; handle empty and `null` bodies explicitly.

## Security

- Build URIs with `Uri`/`UriBuilder` and `Uri.EscapeDataString`, not string concatenation. For user-influenced hosts validate against an allow-list to prevent SSRF; do not follow redirects to a different host with credentials attached (check `AllowAutoRedirect`).
- Attach credentials in a `DelegatingHandler` and cache tokens until shortly before expiry with a single-flight refresh. Never log `Authorization`, cookies, API keys or sensitive bodies; check what the built-in HTTP logging records and redact header values (`RedactLoggedHeaders` where available).
- Use the platform trust store and TLS defaults. Never disable certificate validation outside a clearly scoped test.

## Resilience handlers

- `AddStandardResilienceHandler()` (Microsoft.Extensions.Http.Resilience) bundles rate limiter, total timeout, retry, circuit breaker and attempt timeout. **Its retry applies to all HTTP methods by default**, so a `POST` can be sent more than once. For non-idempotent calls disable retries for unsafe methods (`options.Retry.DisableForUnsafeHttpMethods()`) or require an idempotency key the upstream honors.
- Do not stack your own retry on top of the standard handler or Polly policy already registered; attempts multiply. Confirm the effective total timeout is not shorter than one slow attempt plus backoff.
- Honor `Retry-After`, bound attempts, add jitter, and emit metrics/logs for retries and breaker state.
- Add retries only when requested or already required; see `retry-resilience`.

## Tests

- Test through the real handler pipeline with a stub `HttpMessageHandler`, an in-process fake server (`WebApplicationFactory`/Kestrel), or an HTTP mock server, not by mocking your own wrapper.
- Cover: request shape (method, URI, headers, body), success payload, 4xx/5xx mapping, malformed JSON, empty body, timeout, caller cancellation, and disposal of responses. For retry configuration, assert the number of attempts for safe and unsafe methods.
