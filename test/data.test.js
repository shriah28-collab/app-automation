import test from 'node:test';
import assert from 'node:assert/strict';
import { giveGrant, readGrant, runQuery, saveAnswer, readAnswers, cleanQuery } from '../src/data.js';

const env = () => {
  const data = {};
  return { NEWS: {
    get: async (k, type) => (data[k] === undefined ? null : type === 'json' ? JSON.parse(data[k]) : data[k]),
    put: async (k, v) => { data[k] = v; },
    delete: async (k) => { delete data[k]; },
  } };
};

test('only one select gets through', () => {
  assert.equal(cleanQuery('select 1;'), 'select 1');
  assert.equal(cleanQuery('with a as (select 1) select * from a').startsWith('with'), true);
  for (const bad of ['delete from shops', 'select 1; drop table shops', 'commit; select 1', '', 'update x set a=1']) {
    assert.equal(cleanQuery(bad), '');
  }
});

test('data flows only while permission lasts, and ends with the answer', async () => {
  const e = env();
  const db = async () => [{ n: 1 }];
  assert.equal(await runQuery(e, 1, 'select 1', db), null);
  assert.equal(await saveAnswer(e, 1, 'x'), false);
  await giveGrant(e, 1, 99);
  assert.equal((await readGrant(e, 1)).req, 99);
  assert.equal((await runQuery(e, 1, 'select 1', db)).rows, '[{"n":1}]');
  for (let i = 0; i < 7; i++) await runQuery(e, 1, 'select 1', db);
  assert.equal(await runQuery(e, 1, 'select 1', db), null);
  assert.equal(await saveAnswer(e, 1, 'answer'), true);
  assert.equal(await readGrant(e, 1), null);
  assert.equal((await readAnswers(e, 1))[0].text, 'answer');
});
