#!/usr/bin/env node
/**
 * Fails if the code reads a process.env.<NAME> that .env.example doesn't
 * document, or .env.example documents a variable the code never reads.
 * See docs/docker/02-config-and-secrets.md (phase 2 acceptance criteria).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const readEnvExampleKeys = (filePath) => {
  const content = fs.readFileSync(filePath, 'utf8');
  const keys = new Set();
  for (const match of content.matchAll(/^#*\s*([A-Z][A-Z0-9_]*)=/gm)) {
    keys.add(match[1]);
  }
  return keys;
};

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
};

const readCodeKeys = () => {
  const keys = new Set();
  const files = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'scripts'))];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    // Direct process.env reads, for anything not yet migrated to config.x.
    for (const match of content.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) {
      keys.add(match[1]);
    }
  }
  // src/config/env.js's Joi schema is the authoritative list for anything
  // read through config.x instead of process.env directly — its top-level
  // schema keys are two-space-indented NAME: lines.
  const envConfigSource = fs.readFileSync(path.join(ROOT, 'src/config/env.js'), 'utf8');
  for (const match of envConfigSource.matchAll(/^  ([A-Z][A-Z0-9_]*):/gm)) {
    keys.add(match[1]);
  }
  // NODE_ENV is platform-provided, not something .env.example needs to set.
  // _FILE companions are synthesized by config/env.js, not documented individually.
  keys.delete('NODE_ENV');
  return new Set([...keys].filter((k) => !k.endsWith('_FILE')));
};

const exampleKeys = readEnvExampleKeys(path.join(ROOT, '.env.example'));
exampleKeys.delete('NODE_ENV');
const codeKeys = readCodeKeys();

const missingFromExample = [...codeKeys].filter((k) => !exampleKeys.has(k)).sort();
const missingFromCode = [...exampleKeys].filter((k) => !codeKeys.has(k)).sort();

if (missingFromExample.length || missingFromCode.length) {
  if (missingFromExample.length) {
    console.error('Read by code but missing from .env.example:', missingFromExample.join(', '));
  }
  if (missingFromCode.length) {
    console.error('Listed in .env.example but never read by code:', missingFromCode.join(', '));
  }
  process.exit(1);
}

console.log('.env.example matches the code exactly.');
