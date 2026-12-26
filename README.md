# consentiq-sdk-tests

Shared conformance vectors for the ConsentIQ server SDKs (Node, Python, Java, .NET, PHP, Go and Ruby).
Every SDK runs the same cases in CI, so an identity token signed in one language, or a webhook verified
in another, behaves exactly as the ConsentIQ server does.

| Path | What it is |
|---|---|
| [`vectors/vectors.json`](vectors/vectors.json) | The cases and their expected results |
| [`schema/vectors.schema.json`](schema/vectors.schema.json) | JSON Schema (draft 2020-12) for that file; SDKs can rely on its shape |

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

Emails are trimmed and lowercased; phone numbers become E.164 (`+` and digits only).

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
| `malformed_signature` | The header cannot be parsed: no `t`, no `v1`, an empty or non-hex `v1`, or a `t` that is not a plain non-negative integer |
| `timestamp_out_of_tolerance` | `t` is more than `toleranceSeconds` before or after `now` |
| `signature_mismatch` | No `v1` value matches the HMAC of the raw body |
| `invalid_payload` | The signature is valid but the body is not a ConsentIQ event |

The cases also pin down these rules:

- The checks run in the order of the table above, so a stale timestamp is reported even when the
  signature would also mismatch.
- The tolerance is inclusive: exactly `toleranceSeconds` either side is accepted.
- Unknown schemes (such as `v0=`) are ignored, a space after a comma is allowed, and hex is compared
  without regard to case.
- The signature covers the raw bytes received. A body parsed and re-serialized does not verify.
- A hex `v1` of the wrong length is a signature mismatch.
- When `t` or `v1` appears more than once, the last one counts.

### Idempotency keys: `idempotencyKey.cases`

The `Idempotency-Key` header must match `idempotencyKey.pattern` over the whole string. For each case,
the SDK's own key check must agree with `valid`, so an invalid key is refused before any request is
sent.

`pattern` is written for JavaScript, where `$` without the `m` flag matches only at the end. In Python,
PHP, Ruby, Java and .NET, `$` also matches before a trailing newline, and Ruby's `^` matches after any
newline, so the cases include keys with a newline. Anchor with `\A` and `\z` (`\Z` in Python), or check
the length and the characters directly.

## Using the vectors in an SDK

Check this repository out at a pinned tag in CI, load `vectors/vectors.json`, and assert every case in
every group. A skipped case counts as a failure. In GitHub Actions:

```yaml
- uses: actions/checkout@v7
  with:
    repository: iqworksai/consentiq-sdk-tests
    ref: v1.0.0
    path: consentiq-sdk-tests
```

Then point the SDK's test suite at `consentiq-sdk-tests/vectors/vectors.json`. Moving to a newer tag is
a deliberate change in the SDK, made in its own pull request.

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

`npm test` validates `vectors/vectors.json` against the schema and checks that case IDs are unique. CI
runs the same check on every pull request.

## License

[MIT](LICENSE)
