import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pageTitleForRoute } from '../../utils/navigation';
import { detectPwaPlatform, updateAppBadge } from '../../utils/pwa';

test('pageTitleForRoute formats Apple window titles per route and entity', () => {
  assert.equal(pageTitleForRoute('Dashboard'), 'Crystal');
  assert.equal(pageTitleForRoute('Transactions'), 'Transactions — Crystal');
  assert.equal(pageTitleForRoute('AccountDetail', { accountName: 'Main Checking' }), 'Main Checking — Crystal');
  assert.equal(pageTitleForRoute('HoldingDetail', { holdingSymbol: 'IWDA.AS' }), 'IWDA.AS — Crystal');
  assert.equal(pageTitleForRoute('Dashboard', { isLocked: true }), 'Locked — Crystal');
  assert.equal(pageTitleForRoute('EnableBankingCallback'), 'Connecting bank — Crystal');
});

test('detectPwaPlatform distinguishes iOS, iPadOS, macOS Safari, and others', () => {
  assert.equal(
    detectPwaPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', 5),
    'ios',
  );
  // iPadOS Safari reports a Macintosh UA with maxTouchPoints > 1.
  assert.equal(
    detectPwaPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', 5),
    'ipados',
  );
  assert.equal(
    detectPwaPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', 0),
    'macos-safari',
  );
  assert.equal(
    detectPwaPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 0),
    'other',
  );
  assert.equal(
    detectPwaPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36', 0),
    'other',
  );
});

test('updateAppBadge sets positive counts, clears zero, and ignores missing or failing APIs', () => {
  const calls: string[] = [];
  const nav = {
    setAppBadge: async (count?: number) => { calls.push(`set:${count}`); },
    clearAppBadge: async () => { calls.push('clear'); },
  };
  updateAppBadge(4, nav);
  updateAppBadge(0, nav);
  updateAppBadge(-3, nav);
  updateAppBadge(Number.NaN, nav);
  assert.deepEqual(calls, ['set:4', 'clear', 'clear', 'clear']);

  // Missing API and synchronous throw must never propagate.
  assert.doesNotThrow(() => updateAppBadge(5, {}));
  assert.doesNotThrow(() => updateAppBadge(5, {
    setAppBadge: () => { throw new Error('blocked'); },
  }));
});

test('manifest.json supports iPadOS/macOS orientations, PNG icons, and valid shortcuts', () => {
  const root = process.cwd();
  const manifestPath = path.join(root, 'public', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.display, 'standalone');
  assert.notEqual(manifest.orientation, 'portrait', 'orientation must not lock iPadOS to portrait');

  const pngIcons = (manifest.icons as Array<{ src: string; type?: string; sizes?: string; purpose?: string }>)
    .filter(icon => icon.type === 'image/png');
  assert.ok(pngIcons.some(i => i.sizes === '192x192' && i.purpose === 'any'));
  assert.ok(pngIcons.some(i => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(pngIcons.some(i => i.sizes === '1024x1024' && i.purpose === 'any'));
  assert.ok(pngIcons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'));

  for (const icon of pngIcons) {
    assert.ok(fs.existsSync(path.join(root, 'public', icon.src.replace(/^\//, ''))), `Missing icon file ${icon.src}`);
  }
  assert.ok(fs.existsSync(path.join(root, 'public', 'apple-touch-icon.png')));

  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 3);
  for (const shortcut of manifest.shortcuts) {
    assert.ok(typeof shortcut.name === 'string' && shortcut.name.length > 0);
    assert.ok(typeof shortcut.url === 'string' && shortcut.url.startsWith('/'));
  }
});
