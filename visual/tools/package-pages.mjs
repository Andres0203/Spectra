import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [labArg, visualArg, outputArg, workflow] = process.argv.slice(2);
if (!labArg || !visualArg || !outputArg || !/^[0-9a-f]{40}$/.test(workflow ?? '')) {
  throw new Error('Usage: package-pages.mjs LAB_REPO VISUAL_REPO NEW_SITE_PATH WORKFLOW_SHA');
}
const labRepo = resolve(labArg);
const visualRepo = resolve(visualArg);
const site = resolve(outputArg);
const head = cwd => execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
const lab = head(labRepo);
const visual = head(visualRepo);

mkdirSync(site, { recursive: true });
if (readdirSync(site).length) throw new Error('Pages destination must be empty.');

const archive = execFileSync('git', ['archive', lab, 'lab/'], { cwd: labRepo });
execFileSync('tar', ['-x', '--strip-components=1', '-C', site], { input: archive });
const labFiles = readdirSync(site);
if (!labFiles.includes('index.html') || !labFiles.includes('manifest.webmanifest') ||
    labFiles.some(name => ['visual', 'revision.json', 'sw.js'].includes(name))) {
  throw new Error('Unexpected LAB-A archive layout.');
}

execFileSync(process.execPath, [join(visualRepo, 'visual/tools/build.mjs'), join(site, 'visual')], { stdio: 'inherit' });
const writeJson = (path, object) => writeFileSync(join(site, path), JSON.stringify(object) + '\n');
writeJson('revision.json', { commit: lab, revisionState: 'clean' });
writeJson('visual/revision.json', { commit: visual, revisionState: 'clean', labCommit: lab, workflowCommit: workflow });

function fileHashes(directory = '') {
  const files = {};
  for (const entry of readdirSync(join(site, directory), { withFileTypes: true })) {
    const path = directory + entry.name;
    if (entry.isDirectory()) Object.assign(files, fileHashes(path + '/'));
    else if (entry.isFile()) files[path] = createHash('sha256').update(readFileSync(join(site, path))).digest('hex');
    else throw new Error('Unexpected file type in artifact: ' + path);
  }
  return files;
}

const files = fileHashes();
// Check the public navigation routes as well as the underlying index files.
files[''] = files['index.html'];
files['visual/'] = files['visual/index.html'];
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, 'lab=' + lab + '\nvisual=' + visual + '\nfiles=' + JSON.stringify(files) + '\n');
}
console.log('LAB-A ' + lab + ' · Visual ' + visual + ' · ' + Object.keys(files).length + ' HTTPS paths to verify');
