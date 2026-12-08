#!/usr/bin/env node
/**
 * indexnow — submit a static site's URLs to IndexNow (Bing, Yandex, Seznam, Naver).
 *
 * Why bother: Bing's index feeds ChatGPT Search and Copilot. Google Search Console
 * tells you nothing about that surface, so this is the other half of the door.
 *
 * Setup (one time):
 *   1. Generate a key: an 8–128 character hex string.
 *   2. Put the key in a text file named <key>.txt at the site root, containing the key.
 *      It must be publicly reachable at https://yourdomain.com/<key>.txt — that file is
 *      how the endpoint proves you own the host. No account needed.
 *
 * Usage:
 *   node scripts/indexnow.mjs --host example.com --sitemap dist/sitemap.xml --keyfile dist/<key>.txt
 *   node scripts/indexnow.mjs --host example.com --urls /,/about/        (submit specific paths)
 *
 * Exit codes: 0 accepted, 2 rejected by the endpoint, 1 bad local input.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const host = getArg('host', '');
const sitemapPath = getArg('sitemap', 'dist/sitemap.xml');
const keyFileArg = getArg('keyfile', '');
const pathsArg = getArg('urls', '');

if (!host) {
  console.error('Missing --host example.com');
  process.exit(1);
}
const origin = `https://${host.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;

// Find the key file: explicit flag, or any <hex>.txt sitting next to the sitemap / in dist root
function findKeyFile() {
  if (keyFileArg && fs.existsSync(keyFileArg)) return keyFileArg;
  const candidates = [];
  const searchDirs = [path.dirname(sitemapPath), 'dist', 'public', '.'];
  for (const dir of searchDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (/^[0-9a-f]{8,128}\.txt$/i.test(f)) candidates.push(path.join(dir, f));
    }
  }
  return candidates[0] || null;
}

const keyFile = findKeyFile();
if (!keyFile) {
  console.error('No IndexNow key file found. Create <key>.txt at the site root (see header).');
  process.exit(1);
}
const keyName = path.basename(keyFile);
const key = fs.readFileSync(keyFile, 'utf8').trim();
if (keyName.replace(/\.txt$/i, '') !== key) {
  console.error(`Key file name (${keyName}) does not match its contents.`);
  process.exit(1);
}
const keyLocation = `${origin}/${keyName}`;

let urlList;
if (pathsArg) {
  urlList = pathsArg.split(',').map((p) => origin + (p.trim().startsWith('/') ? p.trim() : `/${p.trim()}`));
} else {
  if (!fs.existsSync(sitemapPath)) {
    console.error(`Sitemap not found at ${sitemapPath} — pass --sitemap or --urls.`);
    process.exit(1);
  }
  const sitemap = fs.readFileSync(sitemapPath, 'utf8');
  urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  // IndexNow accepts up to 10,000 URLs per request; chunk if you are ever that big
  if (urlList.length > 10000) urlList = urlList.slice(0, 10000);
}

if (!urlList.length) {
  console.error('No URLs to submit.');
  process.exit(1);
}

console.log(`host         ${host}`);
console.log(`keyLocation  ${keyLocation}`);
console.log(`submitting   ${urlList.length} URL(s)`);

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: host.replace(/^https?:\/\//, '').replace(/\/$/, ''), key, keyLocation, urlList }),
});

console.log(`HTTP ${res.status} ${res.statusText}`);
const body = await res.text();
if (body) console.log(body.slice(0, 400));

if (res.status === 200 || res.status === 202) {
  console.log('Accepted. Bing usually picks these up within minutes to hours.');
} else {
  console.log('Rejected. Check that the key file is publicly reachable and every URL belongs to this host.');
  process.exit(2);
}
