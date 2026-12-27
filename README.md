# consentiq-sdk-tests

Shared conformance vectors for the ConsentIQ server SDKs (Node, Python, Java, .NET, PHP, Go and Ruby).
Every SDK runs the same cases in CI, so an identity token signed in one language, or a webhook verified
in another, behaves exactly as the ConsentIQ server does.

| Path | What it is |
|---|---|
| [`vectors/vectors.json`](vectors/vectors.json) | The cases and their expected results |
| [`schema/vectors.schema.json`](schema/vectors.schema.json) | JSON Schema (draft 2020-12) for that file; SDKs can rely on its shape |
| [`webhooks/schemas.json`](webhooks/schemas.json) | One JSON Schema (draft 2020-12) per webhook event type, for validating payloads |

`vectors/vectors.json` is generated from the ConsentIQ server's own signing and normalization code.
**Do not edit it by hand.** A change is made on the server and the file is regenerated, so the expected
values always come from the implementation customers are verified against. All secrets in it are test
values.

## Case groups

All times are Unix seconds. Strings are hashed and signed as UTF-8 bytes.

### Identifier normalization: `identityToken.normalization`

Each case gives a `kind` (`email` or `phone`) and an `input`. The SDK must return exactly `expected`,
or refuse the input (throw, return an error, whatever is idiomatic):

- When `expected` is `null`, the SDK must refuse.
- When the case has `"sdkMayRefuse": true`, the SDK may either return `expected` or refuse. These are
  forms the server accepts but an SDK cannot safely guess at, such as a phone number without its `+`.
- Returning any other value is a failure.

Emails are trimmed and lowercased; phone numbers become E.164 (`+` and digits only). Trimming removes what
JavaScript's `trim()` removes: Unicode whitespace and line terminators, including a byte order mark and a
no-break space, but not NEL (U+0085), which stays part of the address. Lowercasing follows
Unicode's locale-independent rules, as JavaScript's `toLowerCase` does: a final `Σ` becomes `ς`, `İ`
becomes `i̇` (two code points), and `ß` stays `ß`. Use these rules rather than a language default that
depends on the locale.

### Identity token signing: `identityToken.sign`

Format: `v2.<exp>.<hex HMAC-SHA512 of "<normalized identifier>:<consentPointToken>:<exp>">`, where
`exp = now + ttlSeconds` and `ttlSeconds` is at most `identityToken.maxTtlSeconds`. Each case gives the
raw `identifier`, so it also checks normalization; `normalizedIdentifier` and `exp` are included to help
debug a failure. With the clock fixed at `now`, the SDK must produce exactly `expected`.

### Webhook signing: `webhookSignature.sign`

Header `x-iqworks-signature`, format `t=<timestamp>,v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`.
Given `secret`, `body` and `timestamp`, the SDK must produce exactly `expected`.

### Webhook verification: `webhookSignature.verify`

Given `secret`, the raw `body`, the request `headers` and the clock at `now`, the SDK must reach the
outcome in `expected`. An SDK may report the outcome as an exception type, an error code or an enum, but
each outcome must be distinguishable and map one-to-one to these values:

| `expected` | Meaning |
|---|---|
| `ok` | The signature is valid and the body is a ConsentIQ event (a JSON object with a string `type`) |
| `missing_signature` | The signature header is absent or empty |
| `malformed_signature` | No `t`, a `t` that is not 1 to 12 ASCII digits, or no `v1` of exactly 64 hex characters |
| `timestamp_out_of_tolerance` | `t` is more than `toleranceSeconds` before or after `now` |
| `signature_mismatch` | No candidate `v1` matches the HMAC of the raw body |
| `invalid_payload` | The signature is valid but the body is not a ConsentIQ event |

The cases also pin down these rules:

- The checks run in the order of the table above, so a stale timestamp is reported even when the
  signature would also mismatch.
- The tolerance is inclusive: exactly `toleranceSeconds` either side is accepted.
- The header name is matched without regard to case. A header sent more than once is read as its
  values joined with `, ` (a comma and a space), in the order received, as `fetch`'s `Headers` joins them.
- The header is split on `,`. Each part is split at its first `=`; a part with no `=`, or with `=` as
  its first character, is skipped. The key and the value are each trimmed exactly as JavaScript's
  `String.prototype.trim` trims: a byte order mark and a no-break space are removed, but NEL (U+0085) and
  U+001C are not, so a `t` or `v1` carrying one is malformed. Unknown schemes (such as `v0=`) are
  ignored, and hex is compared without regard to case.
- `t` is the last `t` in the header, and it must be 1 to 12 ASCII digits: no sign, exponent or
  non-ASCII digit. The HMAC is computed over `t` exactly as sent, leading zeros included, not over a
  number parsed from it.
- Every `v1` of exactly 64 hex characters is a candidate, and **any** candidate that matches verifies,
  so a webhook signed with an old and a new secret during a rotation passes. A `v1` of any other length
  or with a non-hex character is ignored; a header with no candidate left is `malformed_signature`.
  Compare every candidate in constant time, so the time taken does not say which one matched.
- The signature covers the raw bytes received. A body parsed and re-serialized does not verify.

`webhookSignature.rule` states the same rules in one paragraph.

### Idempotency keys: `idempotencyKey.cases`

The `Idempotency-Key` header must match `idempotencyKey.pattern` over the whole string. For each case,
the SDK's own key check must agree with `valid`, so an invalid key is refused before any request is
sent.

`pattern` is written for JavaScript, where `$` without the `m` flag matches only at the end. In Python,
PHP, Ruby, Java and .NET, `$` also matches before a trailing newline, and Ruby's `^` matches after any
newline, so the cases include keys with a newline. Anchor with `\A` and `\z` (`\Z` in Python), or check
the length and the characters directly.

## Webhook payload schemas: `webhooks/schemas.json`

An object keyed by webhook event type (`consent.created`, `dsr.status_changed`, `webhook.test` and the
rest), each value a JSON Schema (draft 2020-12) for that event's payload. It is generated from the same
OpenAPI description the SDKs are generated from, so it states exactly what a receiver is promised.
**Do not edit it by hand.**

Each schema is self-contained: every reference is inlined and none contains a `$ref`, so a validator
that resolves no references can use it as is. The keywords used are limited to `type`, `properties`,
`required`, `additionalProperties`, `items`, `enum`, `const`, `format` and annotations. `format` is an
annotation in draft 2020-12, so most validators do not enforce it by default. Objects allow
additional properties, since a new field is a minor change.

Enum values, such as a decision's `status`, are closed in this file: a payload with a value the schema
does not list fails validation. A new value is therefore a contract change, announced with a new
contract version in the payload's `version` field. The SDK models are more lenient and still accept
an enum value they do not know, so an SDK receiver keeps working across that change.

To check a payload, pick the schema by the payload's `type` and validate against it. In Postgres with
the `pg_jsonschema` extension:

```sql
select jsonb_matches_schema(schemas -> (payload ->> 'type'), payload)
from (select '<contents of webhooks/schemas.json>'::json as schemas, '<payload>'::jsonb as payload) t;
```

In Node with Ajv:

```js
import Ajv2020 from 'ajv/dist/2020.js';
const validate = new Ajv2020({ validateFormats: false }).compile(schemas[payload.type]);
validate(payload);
```

## Using the vectors in an SDK

Check this repository out in CI at the full commit SHA of a release tag, load `vectors/vectors.json`, and
assert every case in every group. A skipped case counts as a failure. Pin the SHA rather than the tag,
since a tag can be moved. In GitHub Actions:

```yaml
- uses: actions/checkout@v7
  with:
    repository: iqworksai/consentiq-sdk-tests
    ref: <40-character commit SHA of the release tag> # v1.0.0
    path: consentiq-sdk-tests
- run: <the SDK's test command>
  env:
    CONSENTIQ_SDK_VECTORS: ${{ github.workspace }}/consentiq-sdk-tests/vectors/vectors.json
```

The SDK's test suite reads the file's path from `CONSENTIQ_SDK_VECTORS`. Moving to a newer release is a
deliberate change in the SDK, made in its own pull request.

## Versioning

Releases are semver tags `vX.Y.Z`:

- **Major**: an existing case's expected output changes, a case is removed, or the file's shape changes
  in a way that breaks a reader. An SDK that passed before may now fail.
- **Minor**: new cases are added, such as a new failure case, or a new group. Every existing case keeps
  its expected output.
- **Patch**: changes outside the vectors, such as documentation or CI.

The `version` field inside the file identifies its format.

## Checking this repository

```sh
npm ci
npm test
```

`npm test` validates `vectors/vectors.json` against the schema, checks that case IDs are unique, and
recomputes every `identityToken.sign` and `webhookSignature.sign` value with `node:crypto`, failing on any
mismatch. It also compiles every schema in `webhooks/schemas.json` in strict mode and fails on a `$ref`. CI runs the same check on every pull request.

## License

[MIT](LICENSE)
