const test = require('node:test');
const assert = require('node:assert/strict');
test('result locations stay in the command folder and preserve ambiguous choices', async()=>{
  const {outputLocations,candidates} = await import('../renderer/core/review-links.mjs');
  assert.deepEqual([...outputLocations('https://example.org/a.js:8\n../bad.js:9\n테스트.js:2\nx.js:0').keys()],['테스트.js:2']);
  assert.deepEqual(candidates('C:/repo','C:/repo2/a.js'),[]);
  assert.deepEqual(candidates('C:/repo','a.js',{root:'C:/repo',files:['a.js','sub/a.js']}),['a.js','sub/a.js']);
});

test('PowerShell wraps a repeated path without exposing a partial filename', async () => {
  const {outputLocations} = await import('../renderer/core/review-links.mjs');
  const log = "Write-Error 'qa-review.txt:1' : qa-revie\r\nw.txt:1\nWrite-Error '../unsafe.txt:2' : ../unsaf\ne.txt:2";
  assert.deepEqual([...outputLocations(log).keys()], ['qa-review.txt:1']);
});
