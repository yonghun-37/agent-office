import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import sources from './sources.json' with { type: 'json' };
import { checkSourceHash, sourceRoot } from './source-paths.mjs';

const cache = fileURLToPath(new URL('../../assets-src/', import.meta.url));
const requested = process.argv.slice(2);
const packs = requested.length ? requested : Object.keys(sources);

async function getOriginal(file, expected, download, page) {
  const path = join(cache, file);
  let bytes;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const manual = `Download the pinned original from ${page} and save it as ${path}.`;
    if (!download) throw new Error(manual);
    try {
      const response = await fetch(download);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (downloadError) {
      throw new Error(`Unable to download ${download}. ${manual}`, { cause: downloadError });
    }
    checkSourceHash(bytes, expected, download);
    await mkdir(cache, { recursive: true });
    await writeFile(path, bytes);
  }
  checkSourceHash(bytes, expected, path);
  return bytes;
}

async function restore(name, source) {
  if (source.repositoryDirectory) {
    const path = fileURLToPath(new URL('../../../' + source.repositoryDirectory + '/', import.meta.url));
    for (const [file, hash] of Object.entries(source.files)) {
      checkSourceHash(await readFile(join(path, file)), hash, file);
    }
    console.log(name + ': verified original files from Git');
    return;
  }
  const original = await getOriginal(source.file, source.sha256, source.download, source.url);
  const files = new Map();
  if (source.directory) {
    const entries = Object.keys(source.files).map(file => [
      file, file === 'License.txt' ? source.license : `${source.directory}/${file}`,
    ]);
    const selected = new Set(entries.map(([, entry]) => entry));
    const archive = unzipSync(original, { filter: ({ name }) => selected.has(name) });
    for (const [file, entry] of entries) {
      if (!archive[entry]) throw new Error(`Missing ${entry} in ${source.file}`);
      files.set(file, archive[entry]);
    }
  } else {
    files.set(source.file, original);
    files.set('License.txt', await getOriginal(source.license, source.files['License.txt'],
      source.licenseDownload, source.licenseDownload));
  }
  for (const [file, bytes] of files) checkSourceHash(bytes, source.files[file], `${name}/${file}`);

  const directory = join(sourceRoot, name);
  // Keep edits to an existing source file. Delete it explicitly to restore the upstream original.
  for (const [file, bytes] of files) {
    const path = join(directory, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes, { flag: 'wx' }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
  }
  console.log(`${name}: verified upstream files and restored missing sources`);
}

for (const name of packs) {
  if (!Object.hasOwn(sources, name)) throw new Error(`Unknown source pack: ${name}`);
  await restore(name, sources[name]);
}
