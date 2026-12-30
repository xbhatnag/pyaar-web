// What ships is what the source says, and the API types are what the server says. Both are generated files that are
// committed (so installing the package needs no Node), which makes them easy to forget to regenerate: these tests fail
// until someone does.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

// The tests run from build/test, so the repo root is two levels up.
const root = resolve(import.meta.dirname, '..', '..');
const shipped = join(root, 'src', 'pyaar_web', 'static', 'js');

function files(dir: string, base = dir): Record<string, string> {
  const found: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(found, files(path, base));
    else found[relative(base, path)] = readFileSync(path, 'utf8');
  }
  return found;
}

test('the compiled client in the package is up to date with ts/ (run `npm run build`)', () => {
  const out = mkdtempSync(join(tmpdir(), 'pyaar-web-'));
  execFileSync(join(root, 'node_modules', '.bin', 'tsc'), ['-p', 'tsconfig.build.json', '--outDir', out], { cwd: root });
  const fresh = files(out);
  const have = files(shipped);
  assert.deepEqual(Object.keys(have).sort(), Object.keys(fresh).sort(), 'the set of shipped files differs from a fresh build: run `npm run build`');
  for (const [name, text] of Object.entries(fresh)) assert.equal(have[name], text, `${name} is stale: run \`npm run build\``);
});

test('the shipped client has no way to turn a string into markup or code, and loads nothing from elsewhere', () => {
  for (const [name, text] of Object.entries(files(shipped))) {
    for (const unsafe of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', 'http://', 'https://']) {
      assert.ok(!text.replace(/\/\/.*$/gm, '').includes(unsafe), `${name} uses ${unsafe}`);
    }
  }
});

test('the API types are up to date with the server (run `npm run types`)', (t) => {
  const server = resolve(root, '..', 'pyaar-server');
  if (!existsSync(server)) return t.skip('the server is not checked out next to this repo');
  const scratch = mkdtempSync(join(tmpdir(), 'pyaar-types-'));
  const spec = join(scratch, 'openapi.json');
  writeFileSync(spec, execFileSync('uv', ['run', '--project', server, 'pyaar-server', 'openapi'], { cwd: root }));
  const out = join(scratch, 'api-types.d.ts');
  execFileSync(join(root, 'node_modules', '.bin', 'openapi-typescript'), [spec, '-o', out, '--default-non-nullable', 'false'], { cwd: root });
  assert.equal(readFileSync(join(root, 'ts', 'api-types.d.ts'), 'utf8'), readFileSync(out, 'utf8'), 'ts/api-types.d.ts is stale: run `npm run types`');
  return undefined;
});
