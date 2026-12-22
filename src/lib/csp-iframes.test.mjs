import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as storeLocation from './store-location.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

function readPublicFrameSrc() {
  const headers = readFileSync(join(ROOT, 'public/_headers'), 'utf8');
  const cspMatch = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/m);
  assert.ok(cspMatch, 'public/_headers must define a Content-Security-Policy header');
  const directives = cspMatch[1]
    .split(';')
    .map((d) => d.trim())
    .filter(Boolean);
  const frameSrc = directives.find((d) => d.startsWith('frame-src '));
  assert.ok(frameSrc, 'Content-Security-Policy must define frame-src');
  return frameSrc.split(/\s+/).slice(1);
}

/**
 * Matches a URL against a single CSP Level 3 source expression (host/path + 'self').
 * Per W3C CSP3 §6.7.2.4, a path ending in '/' matches as a prefix; any other non-empty
 * path matches only when equal (so https://www.google.com/maps/ does NOT match /maps?q=...).
 */
function matchesCspSource(targetUrl, source) {
  if (source === "'none'") return false;
  if (source === "'self'") return targetUrl.startsWith('/') && !targetUrl.startsWith('//');
  if (source === 'https:') return targetUrl.startsWith('https://');

  let parsedTarget;
  let parsedSource;
  try {
    parsedTarget = new URL(targetUrl);
    parsedSource = new URL(source);
  } catch {
    return false;
  }

  if (parsedTarget.protocol !== parsedSource.protocol) return false;
  if (parsedTarget.port !== parsedSource.port) return false;

  const sourceHost = parsedSource.hostname.toLowerCase();
  const targetHost = parsedTarget.hostname.toLowerCase();
  if (sourceHost.startsWith('*.')) {
    const suffix = sourceHost.slice(1);
    if (!targetHost.endsWith(suffix) || targetHost === sourceHost.slice(2)) return false;
  } else if (targetHost !== sourceHost) {
    return false;
  }

  // Host-only source (e.g. https://example.com) allows any path on that host.
  const hasExplicitPath = /^https?:\/\/[^/]+\//.test(source);
  if (!hasExplicitPath) return true;

  const sourcePath = decodeURIComponent(parsedSource.pathname);
  const targetPath = decodeURIComponent(parsedTarget.pathname);
  if (sourcePath.endsWith('/')) {
    return targetPath.startsWith(sourcePath);
  }
  return targetPath === sourcePath;
}

function frameAllowed(url, sources) {
  return sources.some((src) => matchesCspSource(url, src));
}

function walkFiles(dir, skipDirs = []) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const rel = relative(ROOT, full);
    if (skipDirs.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) continue;
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkFiles(full, skipDirs));
    else if (/\.(astro|tsx|jsx|ts|js|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

function collectPublicIframeSrcs() {
  const files = [
    ...walkFiles(join(ROOT, 'src/pages'), ['src/pages/admin']),
    ...walkFiles(join(ROOT, 'src/components'), ['src/components/email']),
  ];
  const found = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const iframeTags = text.match(/<iframe\b[\s\S]*?>/g) || [];
    for (const tag of iframeTags) {
      const lit = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/);
      if (lit) {
        found.push({ file: relative(ROOT, file), src: lit[1] });
        continue;
      }
      const expr = tag.match(/\bsrc\s*=\s*\{([^}]+)\}/);
      if (expr) {
        const key = expr[1].trim();
        if (typeof storeLocation[key] === 'string') {
          found.push({ file: relative(ROOT, file), src: storeLocation[key] });
        } else {
          found.push({ file: relative(ROOT, file), src: `<unresolved:${key}>` });
        }
      }
    }
  }
  return found;
}

test('public/_headers frame-src rejects the legacy /maps?q= embed URL and allows the official embed URL', () => {
  const sources = readPublicFrameSrc();
  assert.equal(
    frameAllowed('https://www.google.com/maps?q=109A+Oak+Street+Roswell+GA+30075&output=embed', sources),
    false,
    'legacy /maps?q=... URL must be rejected by frame-src https://www.google.com/maps/',
  );
  assert.equal(
    frameAllowed(storeLocation.STORE_MAP_EMBED_URL, sources),
    true,
    'STORE_MAP_EMBED_URL must be allowed by frame-src',
  );
});

test('every public page and component iframe src is allowed by public/_headers frame-src', () => {
  const sources = readPublicFrameSrc();
  const iframes = collectPublicIframeSrcs();
  assert.ok(iframes.length > 0, 'expected to find at least one public iframe (StoreMap.astro)');
  for (const { file, src } of iframes) {
    assert.ok(
      frameAllowed(src, sources),
      `${file} embeds iframe src "${src}", which is blocked by frame-src (${sources.join(' ')})`,
    );
  }
});

test('STORE_GEO matches the coordinates embedded in STORE_MAP_EMBED_URL', () => {
  const lngMatch = storeLocation.STORE_MAP_EMBED_URL.match(/!2d(-?\d+\.\d+)/);
  const latMatch = storeLocation.STORE_MAP_EMBED_URL.match(/!3d(-?\d+\.\d+)/);
  assert.ok(latMatch && lngMatch, 'STORE_MAP_EMBED_URL must include !2d and !3d coordinates');
  assert.ok(
    Math.abs(storeLocation.STORE_GEO.latitude - Number(latMatch[1])) < 0.001,
    'STORE_GEO.latitude must match the Google Maps pin',
  );
  assert.ok(
    Math.abs(storeLocation.STORE_GEO.longitude - Number(lngMatch[1])) < 0.001,
    'STORE_GEO.longitude must match the Google Maps pin',
  );
});

test('city landing page meta descriptions stay within 160 characters', () => {
  const cityFiles = readdirSync(join(ROOT, 'src/pages'))
    .filter((f) => f.startsWith('furniture-store-') && f.endsWith('.astro'));
  assert.equal(cityFiles.length, 6);
  for (const file of cityFiles) {
    const text = readFileSync(join(ROOT, 'src/pages', file), 'utf8');
    const match = text.match(/(?:const description =|description=)\s*['"]([^'"]+)['"]/);
    assert.ok(match, `${file} must have a meta description`);
    assert.ok(
      match[1].length <= 160,
      `${file} description is ${match[1].length} chars (max 160): "${match[1]}"`,
    );
  }
});
