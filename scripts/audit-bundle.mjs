/**
 * Production MV3 Bundle & Chrome Web Store Policy Auditor.
 *
 * Inspects `.output/chrome-mv3/` after `pnpm build` and enforces:
 * 1. Manifest V3 version, exact strict CSP (`script-src 'self'; object-src 'self'`),
 *    no permanent `<all_urls>` host permissions, no unexpected `content_scripts`,
 *    `externally_connectable`, `optional_permissions`, or `sandbox`, empty
 *    `web_accessible_resources`, and required 16/32/48/128 PNG icons.
 * 2. Zero remotely hosted executable code (`<script src="http..."|"//...">`,
 *    `importScripts(...)`, dynamic `import("http...")`, `new Worker("http...")`,
 *    or remote `.js`/`.mjs`/`.wasm` URLs) across all built HTML/JS/CSS files.
 * 3. Zero bundled developer API keys (`AIza...`, `sk-...`, `sk-ant-...`).
 * 4. Bundle size budgets and strict popup isolation (PDF.js never preloaded by popup).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

const OUT_DIR = resolve(process.cwd(), '.output/chrome-mv3');
const MAX_TOTAL_BYTES = 5 * 1024 * 1024; // 5 MB total bundle budget
const MAX_POPUP_ENTRY_BYTES = 50 * 1024; // 50 KB budget for popup entrypoint chunk
const MAX_POPUP_TOTAL_JS_BYTES = 500 * 1024; // 500 KB budget for popup + shared React/UI chunks

function walkFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

const failures = [];
const warnings = [];

// 1. Audit manifest.json
const manifestPath = join(OUT_DIR, 'manifest.json');
let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
} catch (err) {
  console.error(`FAIL: Could not read ${manifestPath}. Run "pnpm build" first.`, err);
  process.exit(1);
}

if (manifest.manifest_version !== 3) {
  failures.push(`manifest_version must be 3, got ${String(manifest.manifest_version)}`);
}

const permissions = Array.isArray(manifest.permissions) ? manifest.permissions : [];
const allowedPermissions = new Set([
  'storage',
  'activeTab',
  'scripting',
  'sidePanel',
  'alarms',
  'idle',
]);
for (const perm of permissions) {
  if (!allowedPermissions.has(perm)) {
    failures.push(`Unexpected permanent permission in manifest.json: "${perm}"`);
  }
}

const hostPermissions = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
if (hostPermissions.length > 0) {
  failures.push(
    `Permanent host_permissions must be empty by default; found: ${hostPermissions.join(', ')}`,
  );
}

if (Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0) {
  failures.push(
    `Static content_scripts must be empty (JobFit uses on-demand scripting); found ${manifest.content_scripts.length}.`,
  );
}
if (manifest.externally_connectable) {
  failures.push('externally_connectable must not be configured in manifest.json.');
}
if (Array.isArray(manifest.optional_permissions) && manifest.optional_permissions.length > 0) {
  failures.push(
    `Unexpected optional_permissions found: ${manifest.optional_permissions.join(', ')}`,
  );
}
if (manifest.sandbox) {
  failures.push('Manifest sandbox pages must not be configured.');
}

const cspObj = manifest.content_security_policy;
const normalizedCsp =
  typeof cspObj?.extension_pages === 'string'
    ? cspObj.extension_pages.trim().replace(/\s+/g, ' ')
    : '';
if (normalizedCsp !== "script-src 'self'; object-src 'self'") {
  failures.push(
    `extension_pages CSP must equal "script-src 'self'; object-src 'self'"; got "${normalizedCsp}"`,
  );
}
if (cspObj?.sandbox) {
  failures.push(
    `Unexpected content_security_policy.sandbox directive: "${String(cspObj.sandbox)}"`,
  );
}

const war = manifest.web_accessible_resources;
if (Array.isArray(war) && war.length > 0) {
  failures.push(`web_accessible_resources must remain empty; found ${war.length} entries.`);
}

const icons = manifest.icons;
for (const size of ['16', '32', '48', '128']) {
  const rel = icons?.[size];
  if (!rel) {
    failures.push(`Missing manifest icon for size ${size}px.`);
  } else {
    try {
      const iconPath = join(OUT_DIR, rel);
      const st = statSync(iconPath);
      if (st.size === 0) failures.push(`Icon ${rel} is empty.`);
    } catch {
      failures.push(`Icon ${rel} referenced in manifest.json does not exist in bundle.`);
    }
  }
}

// 2. Audit popup.html script/modulepreload graph to ensure PDF.js never leaks into Popup (M4)
try {
  const popupHtml = readFileSync(join(OUT_DIR, 'popup.html'), 'utf-8');
  const assetRefs = [...popupHtml.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)].map(
    (m) => m[1],
  );
  let popupTotalJsBytes = 0;
  for (const ref of assetRefs) {
    if (!ref) continue;
    const cleanRef = ref.replace(/^\/+/, '');
    if (/(?:pdf|docx)[-.]?(?:parser|worker)/i.test(cleanRef)) {
      failures.push(`Heavy document parser asset leaked into popup.html: ${cleanRef}`);
    }
    if (cleanRef.endsWith('.js') || cleanRef.endsWith('.mjs')) {
      try {
        popupTotalJsBytes += statSync(join(OUT_DIR, cleanRef)).size;
      } catch {
        failures.push(`popup.html references missing asset: ${cleanRef}`);
      }
    }
  }
  if (popupTotalJsBytes > MAX_POPUP_TOTAL_JS_BYTES) {
    failures.push(
      `Popup total preloaded JS (${popupTotalJsBytes} B) exceeds ${MAX_POPUP_TOTAL_JS_BYTES} B budget.`,
    );
  }
} catch (err) {
  failures.push(`Failed reading popup.html: ${err instanceof Error ? err.message : String(err)}`);
}

// 3. Audit all output files for remote code, bundled secrets, and size budgets
const files = walkFiles(OUT_DIR);
let totalBytes = 0;

const REMOTE_EXEC_PATTERNS = [
  {
    name: 'Remote or protocol-relative <script src=...>',
    re: /<script[^>]+src\s*=\s*["'](?:https?:)?\/\//i,
  },
  { name: 'Remote importScripts()', re: /importScripts\s*\(\s*["'`]\s*(?:https?:)?\/\//i },
  { name: 'Remote dynamic import()', re: /\bimport\s*\(\s*["'`]\s*(?:https?:)?\/\//i },
  { name: 'Remote Worker()', re: /\bnew\s+(?:Shared)?Worker\s*\(\s*["'`]\s*(?:https?:)?\/\//i },
  {
    name: 'Remote executable JS/MJS/WASM URL',
    re: /https?:\/\/[^"'\s`<>]+\.(?:js|mjs|wasm)(?:\?[^"'\s`<>]*)?(?:["'`]|$)/i,
  },
];

const BUNDLED_SECRET_PATTERNS = [
  { name: 'Google API key literal', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'OpenAI/Anthropic secret key literal', re: /\bsk-(?:proj-|ant-)?[0-9A-Za-z_-]{24,}\b/ },
];

const fileSummary = [];

for (const file of files) {
  const rel = relative(OUT_DIR, file).replace(/\\/g, '/');
  const bytes = statSync(file).size;
  totalBytes += bytes;
  fileSummary.push({ path: rel, bytes });

  if (rel.startsWith('chunks/popup-') && extname(rel) === '.js' && bytes > MAX_POPUP_ENTRY_BYTES) {
    failures.push(`Popup bundle ${rel} (${bytes} B) exceeds ${MAX_POPUP_ENTRY_BYTES} B budget.`);
  }

  const ext = extname(rel).toLowerCase();
  if (!['.js', '.mjs', '.html', '.css', '.json'].includes(ext)) {
    continue;
  }

  const content = readFileSync(file, 'utf-8');

  for (const pat of REMOTE_EXEC_PATTERNS) {
    if (pat.re.test(content)) {
      failures.push(`Remotely hosted code indicator (${pat.name}) detected in ${rel}`);
    }
  }
  for (const pat of BUNDLED_SECRET_PATTERNS) {
    if (pat.re.test(content)) {
      failures.push(`Possible bundled API secret (${pat.name}) detected in ${rel}`);
    }
  }

  if (
    !rel.includes('pdf.worker') &&
    !rel.includes('pdf-parser') &&
    (/\beval\s*\(/.test(content) || /\bnew\s+Function\s*\(/.test(content))
  ) {
    warnings.push(
      `Dynamic code evaluation pattern found in ${rel} — verify it is dead/unreachable.`,
    );
  }
}

if (totalBytes > MAX_TOTAL_BYTES) {
  failures.push(
    `Total extension bundle size (${(totalBytes / 1024 / 1024).toFixed(2)} MB) exceeds ${(MAX_TOTAL_BYTES / 1024 / 1024).toFixed(2)} MB budget.`,
  );
}

console.log('=== JobFit MV3 Production Bundle Audit ===');
console.log(`Bundle directory: ${OUT_DIR}`);
console.log(`Total files: ${files.length}`);
console.log(`Total size: ${(totalBytes / 1024 / 1024).toFixed(2)} MB (${totalBytes} bytes)`);
console.log(`Permissions: ${permissions.join(', ')}`);
console.log(`CSP: ${normalizedCsp}`);
for (const item of fileSummary.sort((a, b) => b.bytes - a.bytes).slice(0, 8)) {
  console.log(`  - ${item.path.padEnd(46)} ${(item.bytes / 1024).toFixed(1)} kB`);
}

for (const w of warnings) {
  console.warn(`WARN: ${w}`);
}

if (failures.length > 0) {
  for (const f of failures) {
    console.error(`FAIL: ${f}`);
  }
  process.exit(1);
}

console.log('PASS: All MV3 manifest, CSP, no-remote-code, secret, and bundle-size checks passed.');
