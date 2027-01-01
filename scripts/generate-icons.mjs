#!/usr/bin/env node
/**
 * Generates JobFit's editorial italic serif "J" brand icon:
 *   - Vector master: `public/icon/icon.svg`
 *   - Crisp anti-aliased PNGs: `public/icon/{16,32,48,128}.png`
 *
 * Palette: Deep Forest Teal (#123F3C) rounded square with subtle flat depth +
 * Warm Cream (#F6F1E7) hand-tuned editorial italic serif "J" (pure Bézier path,
 * zero system-font dependency so renders are identical across OSes).
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const ICON_COLORS = {
  bg: '#123F3C',
  bgRimLight: 'rgba(255, 255, 255, 0.12)',
  bgRimDark: 'rgba(7, 25, 24, 0.35)',
  glyph: '#F6F1E7',
};

/**
 * Hand-tuned editorial italic serif "J" on a 128x128 coordinate system.
 * Uses a ~13° italic stem, bracketed top serif, modulated curve contrast,
 * and refined teardrop terminal for legibility from 128px down to 16px.
 */
export function buildJobFitIconSvg({ size = 128, fullBleed = false } = {}) {
  const pad = fullBleed ? 0 : 4;
  const box = 128 - pad * 2;
  const rx = fullBleed ? 28 : 26;

  // Optical centering (+2px right, -3px up) and slight 16px boost for Chrome's toolbar.
  const glyphTransform =
    size <= 16 ? 'translate(66 61) scale(1.07) translate(-64 -64)' : 'translate(2 -3)';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128" fill="none">
  <defs>
    <clipPath id="jf-squircle">
      <rect x="${pad}" y="${pad}" width="${box}" height="${box}" rx="${rx}" />
    </clipPath>
  </defs>
  <g clip-path="url(#jf-squircle)">
    <!-- Solid flat Deep Forest Teal base -->
    <rect x="${pad}" y="${pad}" width="${box}" height="${box}" rx="${rx}" fill="${ICON_COLORS.bg}" />
    <!-- Subtle inner depth: crisp top sheen & grounded bottom lip -->
    <rect x="${pad + 1}" y="${pad + 1}" width="${box - 2}" height="${box - 2}" rx="${rx - 1}" stroke="${ICON_COLORS.bgRimLight}" stroke-width="2" />
    <path d="M ${pad} ${128 - pad - 18} V ${128 - pad} H ${128 - pad} V ${128 - pad - 18} C ${128 - pad} ${128 - pad - 4}, ${128 - pad - 10} ${128 - pad}, ${128 - pad - rx} ${128 - pad} H ${pad + rx} C ${pad + 10} ${128 - pad}, ${pad} ${128 - pad - 4}, ${pad} ${128 - pad - 18} Z" fill="${ICON_COLORS.bgRimDark}" />
  </g>

  <!-- Editorial Italic Serif "J" -->
  <g transform="${glyphTransform}">
    <path
      d="M 55.5 28.5
         L 96.5 28.5
         L 94.8 35.0
         C 87.2 35.3, 84.3 37.4, 82.4 45.2
         L 72.1 84.6
         C 67.8 100.8, 57.6 107.8, 43.4 107.8
         C 33.4 107.8, 26.8 102.6, 26.8 95.3
         C 26.8 89.7, 31.1 85.4, 36.6 85.4
         C 41.3 85.4, 44.6 88.6, 44.6 93.1
         C 44.6 95.8, 43.4 97.9, 41.6 99.1
         C 42.9 99.8, 44.6 100.2, 46.6 100.2
         C 53.0 100.2, 56.9 95.8, 59.5 85.5
         L 69.8 45.2
         C 71.7 37.4, 69.8 35.3, 62.6 35.0
         L 54.0 34.7
         Z"
      fill="${ICON_COLORS.glyph}"
    />
  </g>
</svg>`;
}

async function generateAllIcons() {
  const outDir = resolve(process.cwd(), 'public/icon');
  mkdirSync(outDir, { recursive: true });

  // Write canonical vector master SVG
  writeFileSync(resolve(outDir, 'icon.svg'), `${buildJobFitIconSvg({ size: 128 })}\n`, 'utf-8');

  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const size of [16, 32, 48, 128]) {
      const fullBleed = size <= 32;
      const svg = buildJobFitIconSvg({ size, fullBleed });
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<!doctype html><html><body style="margin:0;padding:0;background:transparent;width:${size}px;height:${size}px;overflow:hidden;">${svg}</body></html>`,
      );
      await page.screenshot({
        path: resolve(outDir, `${size}.png`),
        type: 'png',
        omitBackground: true,
      });
    }
  } finally {
    await browser.close();
  }

  console.log(
    'Generated JobFit editorial italic J icons in public/icon/{icon.svg,16.png,32.png,48.png,128.png}',
  );
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('generate-icons.mjs')
) {
  generateAllIcons().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
