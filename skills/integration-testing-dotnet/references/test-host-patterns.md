# Integration test patterns

Read only the sections relevant to the boundary. Follow the repository's framework (xUnit, NUnit, MSTest) and existing fixtures first.

## ASP.NET Core over HTTP

- Use `WebApplicationFactory<Program>`. With top-level statements expose the entry point (`public partial class Program;`) or use the repository's existing approach.
- Override only what must differ in `ConfigureTestServices` or `ConfigureAppConfiguration` (connection strings, external client base addresses, time). Keep real routing, middleware, validation, serialization and DI wiring in play.
- Create clients with `factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false })` so redirects are asserted, not followed.
- Authentication: register a test authentication scheme that issues claims for the scenario, but keep the real authorization policies so 401/403/ownership rules are tested. Include an unauthenticated case and a different-user case for resource authorization.
- Assert the wire: status code, headers, and JSON body (`ProblemDetails` shape, field names, enum strings, null vs missing), not only deserialized C# objects. Confirm failures do not leak stack traces or internal messages.

## Persistence

- Use the real provider in a disposable container (for example Testcontainers) when constraints, transactions, collation, JSON columns or SQL translation matter. EF Core's in-memory provider does not enforce relational behavior; SQLite is not a substitute for PostgreSQL or Oracle semantics.
- Build the schema through the real migrations (`Database.MigrateAsync()`) so migration defects are caught.
- Share one container per test collection/class fixture (`IAsyncLifetime`), and isolate tests with a reset between tests (a reset tool such as Respawn, per-test transaction rollback where code does not manage its own transactions, or unique tenant/keys).
- Never point a test at shared, staging or production databases. Read connection strings only from test configuration.

## Messaging and external services

- Prefer the vendor emulator or a container (Pub/Sub, Firestore, Redis, queues) with isolated topic/subscription/key names per test run. Emulators are selected by environment variables such as `PUBSUB_EMULATOR_HOST` and `FIRESTORE_EMULATOR_HOST`; verify the client reads them.
- For third-party HTTP APIs use an in-process fake or mock server and assert the outbound request, not just your response. State plainly what the fake does not cover (auth flows, rate limits, real error shapes).
- Test at-least-once behavior: deliver the same message twice and assert one effect; kill/cancel mid-handling and assert redelivery is safe.

## Determinism

- Inject `TimeProvider` and use `FakeTimeProvider`; do not depend on wall-clock time.
- Replace `Task.Delay`/sleeps with a bounded polling helper (poll a condition with a timeout and a clear failure message) or a signal such as `TaskCompletionSource`.
- Make tests order-independent and safe under parallel execution: unique names/IDs, no shared mutable static state, collection fixtures where parallelism would collide.
- Keep each test's data and created resources owned and cleaned up; run the test twice to prove repeatability.

## Scope and reporting

- Cover representative success and failure paths per boundary rather than every combination; unit tests handle branch-level logic.
- Run the narrow affected suite. Report tests skipped or not run (for example, container runtime unavailable) and what remains unverified.
