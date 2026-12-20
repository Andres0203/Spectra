import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const source = fileURLToPath(new URL('../', import.meta.url));
const destination = resolve(process.argv[2] ?? join(source, '../dist/Spectra/visual'));
const files = ['index.html', 'manifest.webmanifest', 'style.css'];
for (const directory of ['src', 'assets']) {
  for (const name of (await readdir(join(source, directory))).sort()) files.push(directory + '/' + name);
}
const worker = await readFile(join(source, 'tools/sw.template.js'), 'utf8');
const version = createHash('sha256').update(worker);
for (const path of files) {
  const target = join(destination, path);
  const original = join(source, path);
  version.update(path).update(await readFile(original));
  await mkdir(dirname(target), { recursive: true });
  await copyFile(original, target);
}
await writeFile(join(destination, 'sw.js'), worker
  .replace("'__SPECTRA_VERSION__'", JSON.stringify(version.digest('hex').slice(0, 20)))
  .replace('[/* FILES */]', JSON.stringify(['./', ...files.map(path => './' + path)])));
console.log('Spectra workspace built at ' + destination);
