import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = path.resolve(__dirname, '../../..');

describe('Studios PWA configuration', () => {
  it('ships a valid Web App Manifest with standalone display, maskable icon, and studio shortcuts', () => {
    const manifestPath = path.join(PROJECT_ROOT, 'public', 'studios-manifest.webmanifest');
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const manifest = JSON.parse(raw);

    expect(manifest.display).toBe('standalone');
    expect(typeof manifest.start_url).toBe('string');
    expect(manifest.scope).toBe('/');
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === 'maskable')).toBe(true);
    expect(Array.isArray(manifest.shortcuts)).toBe(true);
    expect(manifest.shortcuts.length).toBeGreaterThanOrEqual(3);
  });

  it('ships generated PNG app icons in public/icons/', () => {
    const iconsDir = path.join(PROJECT_ROOT, 'public', 'icons');
    for (const file of [
      'icon-192.png',
      'icon-512.png',
      'icon-maskable-512.png',
      'apple-touch-icon.png',
    ]) {
      const full = path.join(iconsDir, file);
      expect(fs.existsSync(full)).toBe(true);
      expect(fs.statSync(full).size).toBeGreaterThan(500);
    }
  });

  it('contains build-time precache placeholders and SKIP_WAITING handler in studios-sw.js', () => {
    const swPath = path.join(PROJECT_ROOT, 'public', 'studios-sw.js');
    const swSource = fs.readFileSync(swPath, 'utf8');

    expect(swSource).toContain('/*__PWA_CACHE_VERSION__*/');
    expect(swSource).toContain('/*__PWA_PRECACHE_URLS__*/');
    expect(swSource).toContain('SKIP_WAITING');
    expect(swSource).toContain('studios-precache-');
  });

  it('configures Firebase Hosting headers on code-portfolio for SW, manifest, and immutable _astro bundles', () => {
    const firebasePath = path.join(PROJECT_ROOT, 'firebase.json');
    const config = JSON.parse(fs.readFileSync(firebasePath, 'utf8'));
    const codeTarget = config.hosting.find(
      (site: { target?: string }) => site.target === 'code-portfolio'
    );

    expect(codeTarget).toBeDefined();
    expect(Array.isArray(codeTarget.headers)).toBe(true);

    const swHeader = codeTarget.headers.find(
      (h: { source: string }) => h.source === '/studios-sw.js'
    );
    const manifestHeader = codeTarget.headers.find(
      (h: { source: string }) => h.source === '/studios-manifest.webmanifest'
    );
    const astroHeader = codeTarget.headers.find(
      (h: { source: string }) => h.source === '/_astro/**'
    );

    expect(swHeader).toBeDefined();
    expect(
      swHeader.headers.some(
        (kv: { key: string; value: string }) =>
          kv.key === 'Cache-Control' && kv.value.includes('no-cache')
      )
    ).toBe(true);

    expect(manifestHeader).toBeDefined();
    expect(
      manifestHeader.headers.some(
        (kv: { key: string; value: string }) =>
          kv.key === 'Content-Type' && kv.value.includes('application/manifest+json')
      )
    ).toBe(true);

    expect(astroHeader).toBeDefined();
    expect(
      astroHeader.headers.some(
        (kv: { key: string; value: string }) =>
          kv.key === 'Cache-Control' && kv.value.includes('immutable')
      )
    ).toBe(true);
  });
});
