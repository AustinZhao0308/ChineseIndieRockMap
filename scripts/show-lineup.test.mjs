import {test} from 'node:test';
import assert from 'node:assert/strict';
import {splitLineup,saveLineup} from '../src/lib/showLineup.ts';
test('merge guests only on their date, preserve order and avoid duplicates',()=>{
  const stops=[{id:'a',label:'A',guestBandIds:['one','two']},{id:'b',label:'B',guestBandIds:['three']}];
  const groups=splitLineup([{day:'全站阵容',bandIds:['one']}],stops);
  assert.deepEqual(groups.map(g=>g.bandIds),[['one','two'],['one','three']]);
  assert.deepEqual(splitLineup(saveLineup(groups,stops),[...stops].reverse()),[...groups].reverse());
});
