# API contract checks

Read only the sections relevant to the change. Anything a client can observe is part of the contract.

## Before and after evidence

- Capture the current OpenAPI document (for example `swagger tofile`, or the build-time document generation the repository already uses) and diff it after the change with the repository's tooling (such as `oasdiff`). Review each reported difference as potentially breaking.
- Capture representative real responses (success, validation failure, not found, unauthorized, server error) and compare the serialized JSON, headers and status codes, not C# equality.
- Run or write a compatibility test that uses a representative existing consumer, generated client, or recorded request.

## Serialization traps (System.Text.Json unless the repository uses Newtonsoft)

| Change | Why it breaks clients |
| --- | --- |
| Renaming a property or changing `[JsonPropertyName]` | The old JSON name disappears |
| Changing naming policy or serializer defaults | Every property name or casing can change |
| Changing enum representation (`JsonStringEnumConverter` added/removed) | Wire values switch between numbers and strings |
| Adding a new enum member | Strict or exhaustive clients fail on unknown values; confirm consumers tolerate it |
| `JsonIgnoreCondition.WhenWritingNull` / default changes | "null" and "missing" are different to clients |
| `required`, `[Required]`, or non-nullable reference types on request DTOs | Previously optional input is now rejected (400) |
| Changing numeric types, `decimal` precision, or number-as-string handling | Overflow, rounding, or parse failures |
| `DateTime` vs `DateTimeOffset`, UTC/offset or format changes | Shifted or unparseable timestamps |
| Changing `JsonUnmappedMemberHandling` or adding strict binding | Previously ignored unknown input is rejected |
| Switching Newtonsoft ↔ System.Text.Json | Differences in case sensitivity, null handling, enum and date handling |

## HTTP semantics

- Status codes: do not change 200/201/202/204, or 400/404/409/422, for an existing condition. `204` has no body; changing between `200` with a body and `204` breaks parsers.
- Error bodies: preserve the `ProblemDetails`/custom error shape, `type`/`title`/`errors` fields and error codes clients switch on. `[ApiController]` automatic 400 responses are part of the contract.
- Routes and verbs: route templates, constraints, casing, trailing slashes, route order, and `[HttpX]` verbs. Moving a parameter between route, query, header and body (`[FromQuery]`/`[FromBody]`) is breaking.
- Headers and behaviors: pagination (`Link`, total counts), caching and ETag, content negotiation, CORS, rate-limit headers, authentication scheme, scopes/roles and authorization policies. Tightening authorization is a breaking change.
- Defaults: default page size, sort order, filter semantics, and omitted-parameter behavior.

## Evolving safely

- Prefer additive changes: new optional fields, new endpoints, new optional parameters with the old behavior as default.
- When a break is unavoidable, use the repository's versioning mechanism (URL, header, or media type via a package such as Asp.Versioning), keep the old version working through the deprecation window, and follow `api-endpoint-deprecation`.
- Do not assume consumers are only the ones in the repository; check gateways, generated clients, mobile apps, partner integrations and documented examples.

## Test checklist

- Serialized request and response samples compared against stored expectations (snapshot or approval style).
- Missing vs null vs empty vs default for each changed field.
- Enum wire values, including an unknown value from the client.
- Validation failure payload and each status code the change can produce.
- Authorization: unauthenticated, wrong role, wrong owner.
