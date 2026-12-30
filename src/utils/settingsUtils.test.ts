import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../types/pdf';
import {
  getPageGapClass,
  mergeReaderSettings,
  parseImportedSettingsJson,
  serializeSettingsBackup,
} from './settingsUtils';

test('mergeReaderSettings clamps out-of-range values and falls back on invalid enums', () => {
  const merged = mergeReaderSettings(DEFAULT_SETTINGS, {
    theme: 'neon-invalid',
    accent: 'cobalt',
    uiFontScale: 175,
    maxRecentFiles: 99,
    recentCacheQuotaMb: 2000,
    defaultZoomScale: 10,
    readingRulerHeight: 4,
    readingRulerOpacity: 2.5,
    readAloudRate: 5.0,
    defaultHighlightColor: 'not-a-hex',
    defaultAnnotationFontSize: 200,
    defaultStrokeWidth: 0.2,
    defaultAuthorName: '  Rodney  ',
    showPageGrid: true,
  });

  assert.equal(merged.theme, 'dark');
  assert.equal(merged.accent, 'cobalt');
  assert.equal(merged.uiFontScale, 100);
  assert.equal(merged.maxRecentFiles, 30);
  assert.equal(merged.recentCacheQuotaMb, 500);
  assert.equal(merged.defaultZoomScale, 4.0);
  assert.equal(merged.readingRulerHeight, 24);
  assert.equal(merged.readingRulerOpacity, 0.8);
  assert.equal(merged.readAloudRate, 2.0);
  assert.equal(merged.defaultHighlightColor, DEFAULT_SETTINGS.defaultHighlightColor);
  assert.equal(merged.defaultAnnotationFontSize, 48);
  assert.equal(merged.defaultStrokeWidth, 1);
  assert.equal(merged.defaultAuthorName, 'Rodney');
  assert.equal(merged.showPageGrid, true);
});

test('serializeSettingsBackup and parseImportedSettingsJson round-trip preferences', () => {
  const customized = mergeReaderSettings(DEFAULT_SETTINGS, {
    accent: 'emerald',
    uiDensity: 'compact',
    pageGap: 'relaxed',
    defaultAuthorName: 'QA Reviewer',
    defaultHighlightColor: '#60a5fa',
    showFloatingHud: false,
    showPageGrid: true,
    warnExternalLinks: true,
  });
  const json = serializeSettingsBackup(customized, '2.2.1');
  const parsed = parseImportedSettingsJson(json);

  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.settings.accent, 'emerald');
    assert.equal(parsed.settings.uiDensity, 'compact');
    assert.equal(parsed.settings.pageGap, 'relaxed');
    assert.equal(parsed.settings.defaultAuthorName, 'QA Reviewer');
    assert.equal(parsed.settings.defaultHighlightColor, '#60a5fa');
    assert.equal(parsed.settings.showFloatingHud, false);
    assert.equal(parsed.settings.showPageGrid, true);
    assert.equal(parsed.settings.warnExternalLinks, true);
  }
});

test('parseImportedSettingsJson rejects malformed or unrelated JSON payloads', () => {
  assert.equal(parseImportedSettingsJson('{bad json').ok, false);
  assert.equal(parseImportedSettingsJson('{"foo":"bar"}').ok, false);
});

test('getPageGapClass maps gap presets to Tailwind classes', () => {
  assert.equal(getPageGapClass('compact'), 'gap-3');
  assert.equal(getPageGapClass('standard'), 'gap-5');
  assert.equal(getPageGapClass('relaxed'), 'gap-8');
});
