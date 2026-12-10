// Verify locally pinned inputs and every deployable file without Blender or npm packages.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSourceHash, sourceRoot } from './source-paths.mjs';
import sources from './sources.json' with { type: 'json' };

const repo = fileURLToPath(new URL('../../', import.meta.url));
const runtime = join(repo, 'assets/runtime');
const deployed = new Set();
let inputs = 0;
for (const [pack, source] of Object.entries(sources)) {
  const directory = source.repositoryDirectory ? join(repo, source.repositoryDirectory) : join(sourceRoot, pack);
  for (const [file, hash] of Object.entries(source.files)) {
    const path = join(directory, file);
    await verify(path, hash);
    if (directory === runtime || directory.startsWith(runtime + sep)) deployed.add(relative(runtime, path));
    else inputs++;
    if (pack === 'authored') {
      const copy = join('characters', file);
      await verify(join(runtime, copy), hash);
      deployed.add(copy);
    }
  }
}
const entries = await readdir(runtime, { recursive: true, withFileTypes: true });
const shipped = entries.filter(entry => entry.isFile()).map(entry => relative(runtime, join(entry.parentPath, entry.name)));
assert.deepEqual(shipped.sort(), [...deployed].sort(), 'Runtime file list differs from sources.json');
console.log(`SHA-256 verified for ${inputs} source files and ${deployed.size} runtime files.`);

async function verify(path, hash) {
  checkSourceHash(await readFile(path), hash, relative(repo, path));
}
