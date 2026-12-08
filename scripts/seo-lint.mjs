#!/usr/bin/env node
/**
 * seo-lint — a dependency-free linter for static sites.
 *
 * Point it at a build output directory and the live origin; it reports the things
 * that quietly cost you impressions: truncated titles, duplicate titles, missing
 * canonicals, internal links to pages that do not exist, sitemap/page-count drift,
 * and JSON-LD that does not parse.
 *
 * Usage:
 *   node scripts/seo-lint.mjs --dist ../mysite/dist --site https://example.com
 *   node scripts/seo-lint.mjs --dist dist --site https://example.com --quiet
 *
 * Exit code 1 when a blocker is found, 0 otherwise. Warnings never fail the build
 * on their own — that is deliberate: a linter people mute is worse than no linter.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const DIST = getArg('dist', 'dist');
const SITE = getArg('site', '').replace(/\/$/, '');
const QUIET = args.includes('--quiet');

if (!SITE) {
  console.error('Missing --site https://example.com (canonical and internal-link checks need it).');
  process.exit(2);
}
if (!fs.existsSync(DIST)) {
  console.error(`No build output at ${DIST}. Run your build first.`);
  process.exit(2);
}

const findings = [];
const add = (level, rule, where, detail = '') =>
  findings.push({ level, rule, where, detail });

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full.split(path.sep).join('/'));
  }
  return out;
}

const strip = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const files = walk(DIST);
const htmlFiles = files.filter((f) => f.endsWith('.html'));

// url path -> html, so internal links can be checked against what actually exists
const pages = new Map();
const titles = new Map();

for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8');
  const dir = path.posix.dirname(file.slice(DIST.length).replace(/^\/+/, ''));
  const urlPath = dir === '.' || dir === '' ? '/' : `/${dir}/`;
  pages.set(urlPath, { html, file });
}

for (const [urlPath, { html, file }] of pages) {
  const canonicalUrl = urlPath === '/' ? `${SITE}/` : `${SITE}${urlPath}`;
  const noindex = /<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html);

  // noindex pages are exempt from the on-page rules. A redirect stub deliberately sets its
  // canonical to the destination and has no reason to carry social cards — nagging about that
  // is how a linter trains people to ignore it.
  if (noindex) continue;

  // --- title ---
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : '';
  if (!title) add('BLOCKER', 'title-missing', file);
  else {
    if (title.length > 60) add('WARN', 'title-too-long', file, `${title.length} chars`);
    if (title.length < 15) add('WARN', 'title-too-short', file, `${title.length} chars`);
    if (!noindex) {
      if (titles.has(title)) add('BLOCKER', 'title-duplicate', file, `also on ${titles.get(title)}`);
      else titles.set(title, file);
    }
  }

  // --- description ---
  const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i);
  const desc = descMatch ? descMatch[1] : '';
  if (!desc) add('WARN', 'description-missing', file);
  else if (desc.length > 160) add('WARN', 'description-too-long', file, `${desc.length} chars`);

  // --- headings ---
  const h1s = (html.match(/<h1[\s>]/gi) || []).length;
  if (!noindex && h1s !== 1) add('BLOCKER', 'h1-not-exactly-one', file, `found ${h1s}`);

  // --- canonical / og ---
  const canonMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);
  if (!canonMatch) add('BLOCKER', 'canonical-missing', file);
  else if (canonMatch[1].replace(/\/$/, '') !== canonicalUrl.replace(/\/$/, '')) {
    add('WARN', 'canonical-mismatch', file, `${canonMatch[1]} vs ${canonicalUrl}`);
  }
  if (!/<meta[^>]+property=["']og:title["']/i.test(html)) add('WARN', 'og-title-missing', file);
  if (!/<meta[^>]+property=["']og:description["']/i.test(html)) add('WARN', 'og-description-missing', file);

  // --- internal links resolve ---
  for (const m of html.matchAll(/href=["'](\/[^"'#?]*)/g)) {
    const target = m[1];
    if (target.startsWith('/_') || /\.(png|jpg|jpeg|svg|webp|ico|css|js|xml|txt|json|webmanifest)$/i.test(target)) continue;
    const normalized = target.endsWith('/') ? target : `${target}/`;
    const exists = pages.has(normalized) || pages.has(target);
    if (!exists) add('BLOCKER', 'internal-link-404', file, target);
    if (!target.endsWith('/') && !target.includes('.')) {
      add('WARN', 'internal-link-no-trailing-slash', file, target);
    }
  }

  // --- JSON-LD parses ---
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      JSON.parse(m[1]);
    } catch (err) {
      add('BLOCKER', 'jsonld-invalid', file, err.message.slice(0, 80));
    }
  }
}

// --- sitemap vs actual indexable pages ---
const sitemapPath = path.join(DIST, 'sitemap.xml');
if (fs.existsSync(sitemapPath)) {
  const sitemap = fs.readFileSync(sitemapPath, 'utf8');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const indexable = [...pages.entries()].filter(
    ([, { html }]) => !/<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html)
  );
  if (locs.length !== indexable.length) {
    add('WARN', 'sitemap-count-drift', 'sitemap.xml', `${locs.length} URLs vs ${indexable.length} indexable pages`);
  }
  for (const loc of locs) {
    const p = loc.replace(SITE, '');
    const normalized = p.endsWith('/') || p === '' ? (p || '/') : `${p}/`;
    if (!pages.has(normalized)) add('BLOCKER', 'sitemap-url-missing-page', 'sitemap.xml', loc);
  }
  // lastmod in the future is always a mistake
  const today = new Date().toISOString().slice(0, 10);
  for (const m of sitemap.matchAll(/<lastmod>([^<]+)</g)) {
    if (m[1] > today) add('BLOCKER', 'sitemap-future-lastmod', 'sitemap.xml', m[1]);
  }
} else {
  add('WARN', 'sitemap-missing', DIST);
}

// --- report ---
const blockers = findings.filter((f) => f.level === 'BLOCKER');
const warns = findings.filter((f) => f.level === 'WARN');

if (!QUIET) {
  const group = (list) => {
    const byRule = new Map();
    for (const f of list) {
      if (!byRule.has(f.rule)) byRule.set(f.rule, []);
      byRule.get(f.rule).push(f);
    }
    for (const [rule, items] of byRule) {
      console.log(`\n${rule} (${items.length})`);
      for (const item of items.slice(0, 8)) {
        console.log(`  ${item.where}${item.detail ? `  —  ${item.detail}` : ''}`);
      }
      if (items.length > 8) console.log(`  ... ${items.length - 8} more`);
    }
  };
  const checked = pages.size - [...pages.values()].filter(({ html }) => /<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html)).length;
  console.log(`Scanned ${pages.size} HTML files in ${DIST} — ${checked} indexable, ${pages.size - checked} noindex (skipped)`);
  if (blockers.length) group(blockers);
  if (warns.length) group(warns);
}

console.log(`\n${blockers.length} blocker(s) / ${warns.length} warning(s)`);
process.exit(blockers.length ? 1 : 0);
