import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const schema = read('schema/vectors.schema.json');
const vectors = read('vectors/vectors.json');
const webhookSchemas = read('webhooks/schemas.json');

const errors = [];
const validate = new Ajv2020({ allErrors: true, strict: true }).compile(schema);
if (!validate(vectors)) {
  for (const e of validate.errors) errors.push(`${e.instancePath || '/'} ${e.message}`);
}

if (errors.length === 0) {
  try {
    new RegExp(vectors.idempotencyKey.pattern);
  } catch (e) {
    errors.push(`/idempotencyKey/pattern is not a valid regular expression: ${e.message}`);
  }

  const groups = {
    'identityToken.normalization': vectors.identityToken.normalization,
    'identityToken.sign': vectors.identityToken.sign,
    'webhookSignature.sign': vectors.webhookSignature.sign,
    'webhookSignature.verify': vectors.webhookSignature.verify,
  };
  for (const [name, cases] of Object.entries(groups)) {
    const seen = new Set();
    for (const { id } of cases) {
      if (seen.has(id)) errors.push(`${name}: duplicate id "${id}"`);
      seen.add(id);
    }
  }

  // The expected values are recomputed here, independently of the server, so a hand edit or a broken
  // generator cannot ship a signature no SDK could reproduce.
  const hmac = (algorithm, secret, message) => createHmac(algorithm, secret).update(message, 'utf8').digest('hex');
  for (const c of vectors.webhookSignature.sign) {
    const expected = `t=${c.timestamp},v1=${hmac('sha256', c.secret, `${c.timestamp}.${c.body}`)}`;
    if (c.expected !== expected) errors.push(`webhookSignature.sign "${c.id}": expected ${expected}, the file says ${c.expected}`);
  }
  for (const c of vectors.identityToken.sign) {
    const exp = c.now + c.ttlSeconds;
    if (c.exp !== exp) errors.push(`identityToken.sign "${c.id}": exp should be ${exp}, the file says ${c.exp}`);
    if (c.ttlSeconds > vectors.identityToken.maxTtlSeconds) errors.push(`identityToken.sign "${c.id}": ttlSeconds is over maxTtlSeconds`);
    const expected = `v2.${exp}.${hmac('sha512', c.secret, `${c.normalizedIdentifier}:${c.consentPointToken}:${exp}`)}`;
    if (c.expected !== expected) errors.push(`identityToken.sign "${c.id}": expected ${expected}, the file says ${c.expected}`);
  }

  const keys = new Set();
  for (const { key } of vectors.idempotencyKey.cases) {
    if (keys.has(key)) errors.push(`idempotencyKey.cases: duplicate key "${key}"`);
    keys.add(key);
  }
}

// Postgres validates payloads with these schemas through pg_jsonschema, which resolves no references.
const webhookTypes = Object.keys(webhookSchemas);
if (webhookTypes.length === 0) errors.push('webhooks/schemas.json has no event types');
for (const [type, eventSchema] of Object.entries(webhookSchemas)) {
  if (eventSchema.$schema !== 'https://json-schema.org/draft/2020-12/schema') errors.push(`webhooks/schemas.json "${type}": $schema is not draft 2020-12`);
  if (JSON.stringify(eventSchema).includes('"$ref"')) errors.push(`webhooks/schemas.json "${type}": contains a $ref`);
  if (eventSchema.properties?.type?.const !== type) errors.push(`webhooks/schemas.json "${type}": properties.type.const is not "${type}"`);
  try {
    new Ajv2020({ strict: true, validateFormats: false }).compile(eventSchema);
  } catch (e) {
    errors.push(`webhooks/schemas.json "${type}": ${e.message}`);
  }
}

if (errors.length > 0) {
  console.error(`vectors/vectors.json or webhooks/schemas.json is not valid:\n${errors.map((e) => `  ${e}`).join('\n')}`);
  process.exit(1);
}

const count = [
  vectors.identityToken.normalization,
  vectors.identityToken.sign,
  vectors.webhookSignature.sign,
  vectors.webhookSignature.verify,
  vectors.idempotencyKey.cases,
].reduce((n, cases) => n + cases.length, 0);
console.log(`vectors/vectors.json is valid: ${count} cases`);
console.log(`webhooks/schemas.json is valid: ${webhookTypes.length} event types`);
