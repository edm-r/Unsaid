import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the native privacy cover packages the exact original Figma SVG', () => {
  const original = readFileSync(new URL('../apps/mobile/assets/icons/icon-protection-lock.svg', import.meta.url));
  const native = readFileSync(new URL('../apps/mobile/modules/unsaid-protection/android/src/main/assets/unsaid-protection/icon-protection-lock.svg', import.meta.url));
  assert.ok(original.length > 0);
  assert.deepEqual(native, original, 'The native artwork must retain the original SVG bytes and dimensions.');
});
