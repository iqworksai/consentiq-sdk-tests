import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const schema = read('schema/vectors.schema.json');
const vectors = read('vectors/vectors.json');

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

  const keys = new Set();
  for (const { key } of vectors.idempotencyKey.cases) {
    if (keys.has(key)) errors.push(`idempotencyKey.cases: duplicate key "${key}"`);
    keys.add(key);
  }
}

if (errors.length > 0) {
  console.error(`vectors/vectors.json does not match the schema:\n${errors.map((e) => `  ${e}`).join('\n')}`);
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
