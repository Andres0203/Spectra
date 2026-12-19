import { execFileSync } from 'node:child_process';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';

const root = new URL('../lab/', import.meta.url);
const types = {
  html: 'text/html;charset=utf-8', css: 'text/css;charset=utf-8', js: 'text/javascript;charset=utf-8',
  json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png',
};
const revision = {
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  revisionState: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() ? 'dirty' : 'clean',
};
const { SPECTRA_TLS_CERT: cert, SPECTRA_TLS_KEY: key, PORT = '3000', HOST = '127.0.0.1' } = process.env;
if (Boolean(cert) !== Boolean(key)) throw new Error('Provide both SPECTRA_TLS_CERT and SPECTRA_TLS_KEY.');
const serve = (request, response) => {
  const path = request.url.split('?')[0];
  if (path === '/revision.json') {
    response.writeHead(200, { 'Content-Type': types.json, 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(revision));
    return;
  }
  const name = path === '/' ? 'index.html' : path.slice(1);
  if (!/^(?:src\/)?[a-z0-9-]+\.(html|js|css|png|webmanifest)$/.test(name)) {
    response.writeHead(404).end();
    return;
  }
  const file = new URL(name, root);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': types[name.split('.').at(-1)], 'Cache-Control': 'no-store' });
  createReadStream(file).pipe(response);
};
const server = cert ? https({ cert: readFileSync(cert), key: readFileSync(key) }, serve) : http(serve);
server.listen(Number(PORT), HOST, () => console.log('Spectra Lab listening on ' + HOST + ':' + PORT));
