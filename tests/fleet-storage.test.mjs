import {test} from 'node:test';
import assert from 'node:assert/strict';
import {designText,MAX_DESIGN_BYTES as limit} from '../src/fleet/storage.mjs';

test('editable JSON stays human-readable when there is room', () => {
  const data={title:'主控板', boards:[]};
  assert.equal(designText(data),JSON.stringify(data,null,2)+'\n');
});

test('editable JSON falls back to compact UTF-8 at exactly the read limit', () => {
  const room=limit-Buffer.byteLength(JSON.stringify({pin:''}));
  const data={pin:'线'.repeat(Math.floor(room/3))+'X'.repeat(room%3)};
  const bytes=designText(data);
  assert.equal(Buffer.byteLength(bytes),limit);
  assert.deepEqual(JSON.parse(bytes),data);
  assert.throws(()=>designText({pin:data.pin+'!'}), {code:'DESIGN_SIZE'});
});
