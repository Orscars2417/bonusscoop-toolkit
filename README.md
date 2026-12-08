# bonusscoop-toolkit

Small, dependency-free tools we use to run [bonusscoop.com](https://bonusscoop.com) — a static
site that tracks US signup bonuses and re-checks the terms weekly.

The site itself is not in this repo. What is here is the part that generalises: the two pieces
of tooling we would have wanted on day one, plus the verification standard the content is held to.

## What is in here

| Path | What it does |
|---|---|
| `scripts/seo-lint.mjs` | Lints a built static site: truncated or duplicate titles, missing canonicals, internal links to pages that do not exist, sitemap/page-count drift, `lastmod` in the future, JSON-LD that does not parse. No dependencies. |
| `scripts/indexnow.mjs` | Submits a sitemap to [IndexNow](https://www.indexnow.org/) (Bing, Yandex, Seznam, Naver). Bing's index feeds ChatGPT Search and Copilot, so this covers the search surface Google Search Console does not report on. |
| `docs/verification-standard.md` | The five checks an offer has to pass before it gets a page, and what our two badges actually mean. |

## seo-lint

```bash
node scripts/seo-lint.mjs --dist ../mysite/dist --site https://example.com
```

Exits `1` when there is a blocker, `0` otherwise. Warnings do not fail the build on purpose —
a linter people mute is worse than no linter. Wire the exit code into CI or your deploy script:

```bash
node scripts/seo-lint.mjs --dist dist --site https://example.com && npx wrangler pages deploy dist
```

What counts as a blocker versus a warning:

- **Blocker**: missing title, duplicate title across indexable pages, missing canonical,
  internal link to a path that does not exist, `h1` count not equal to one, unparseable
  JSON-LD, sitemap URL with no matching page, `lastmod` dated in the future.
- **Warning**: title over 60 characters, description over 160, missing `og:title`/`og:description`,
  internal link missing its trailing slash, sitemap count drifting from the real page count.

## indexnow

One-time setup: generate a hex key, put it in `<key>.txt` at the site root, make sure that file
is publicly reachable. That file is how the endpoint verifies you own the host — you do **not**
need an account for this.

```bash
node scripts/indexnow.mjs --host example.com --sitemap dist/sitemap.xml
```

Expect `202 Accepted`. Then check Bing Webmaster Tools in a day or two; if the URLs are still
not indexed, the problem is usually that the key file 404s at the exact URL in `keyLocation`.

## Why these two

Both are cases where the fix is tiny and the payoff is asymmetric. A truncated title costs
click-through on every impression the page ever earns. Not submitting to Bing means the
half of AI search that runs on Bing's index has no idea you exist. Neither takes an hour
to build, and both are trivial to forget for months.

## Licence

MIT. Use them, fork them, no attribution needed.

## Contact

Corrections about the tools: open an issue.
Corrections about a bonus offer on the site: editor@bonusscoop.com.
