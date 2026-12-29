import test from 'node:test';
import assert from 'node:assert/strict';
import { changedMapKeys, mapEntrySnapshot, validateSubmission, submissionLabels } from '../src/lib/mapSubmissions.ts';

const regions = [{ en: 'sh', zh: '上海', cities: [{ en: 'city', zh: '上海' }] }];
for (const kind of Object.keys(submissionLabels)) {
  test(kind + ': compare only editable changes, preserve the current cover', () => {
    const current = mapEntrySnapshot(kind, {
      province_id: 'sh', city_id: 'city', name_zh: '原名', name: '原名', intro: '介绍',
      image_url: '/uploads/test.jpg', contact_info: 'wechat:test',
    });
    const draft = { ...current, image_url: '', submission_note: '说明' };
    const changes = (patch, file = false) => changedMapKeys(kind, validateSubmission(kind, { ...draft, ...patch }, regions, current), current, file);
    assert.deepEqual(changes({ intro: ' 介绍 ' }), []);
    assert.deepEqual(changes({}, true), ['image_url']);
    assert.deepEqual(changes({ image_url: 'https://example.com/new.jpg' }), ['image_url']);
    assert.deepEqual(changes({ contact_info: '' }), ['contact_info']);
    assert.deepEqual(changes({ name_zh: '新名', name: '' }), ['name_zh', 'name']);
  });
}
