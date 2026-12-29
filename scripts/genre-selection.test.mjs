import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedGenres } from '../src/genres/selection.ts';
import { genres } from '../src/genres/catalog.ts';

test('every offered style survives a write and aliases collapse', () => {
  for (const { name } of genres) assert.equal(selectedGenres(name), name);
  assert.equal(selectedGenres('shoegaze、Shoegaze，indie rock'), 'Shoegaze / Indie Rock');
  assert.equal(selectedGenres('后朋克 / Post-Punk'), 'Post-Punk');
});
test('unknown, missing and oversized inputs cannot create free-form labels', () => {
  for (const invalid of [null, {}, '', '/', 'Punk / test_unknown_name', genres.slice(0,30).map(g=>g.name).join(' / ')])
    assert.throws(() => selectedGenres(invalid));
  assert.equal(selectedGenres('old value', 'old value'), 'old value');
  assert.throws(() => selectedGenres('old value / Punk', 'old value'));
  assert.equal(selectedGenres('', undefined, true), '');
});
