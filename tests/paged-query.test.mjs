import test from 'node:test';
import assert from 'node:assert/strict';
import { readAllRows } from '../supabase/functions/_shared/paged-query.mjs';

test('does not silently omit trailing rows when an API applies a smaller page cap', async () => {
  const rows = Array.from({ length: 1003 }, (_, id) => ({ id }));
  const result = await readAllRows(() => ({
    range: async (start, end) => ({ data: rows.slice(start, Math.min(end + 1, start + 110)), error: null }),
  }));
  assert.deepEqual(result, rows);
});

test('does not return a partial financial dataset on page failure', async () => {
  const failure = new Error('unavailable');
  await assert.rejects(readAllRows(() => ({
    range: async (start) => start === 0 ? { data: [{ id: 1 }], error: null } : { data: null, error: failure },
  })), failure);
});

test('rejects data above configured bound instead of returning truncated totals', async () => {
  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  await assert.rejects(readAllRows(() => ({
    range: async (start, end) => ({ data: rows.slice(start, end + 1), error: null }),
  }), { maxRows: 2 }), /row_limit_exceeded/);
});

test('base API paginates scoped projects, expenses, and stages with stable ordering', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../supabase/functions/adma-api/index.ts', import.meta.url), 'utf8');
  const load = source.slice(source.indexOf('if(action==="load")'), source.indexOf('if(action==="get_receipt_url")'));
  for (const table of ['projects', 'expenses', 'project_stages']) {
    assert.match(load, new RegExp('readAllRows\\(first ?=> ?scope\\(db\\.from\\("' + table + '"\\)'));
  }
  assert.match(load, /ids\.length\?query\.in/);
});

test('editing or repeating a settled expense retains its original receipt settlement date', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../supabase/functions/adma-api/index.ts', import.meta.url), 'utf8');
  assert.match(source, /patch\.reimbursed_at=reimbursementDate\(old,finalReimb,patch\.updated_at\)/);
  assert.match(source, /reimbursed_at:reimbursementDate\(old,true,now\)/);
  const { reimbursementDate } = await import('../supabase/functions/_shared/reimbursement.mjs');
  const old = { reimbursed: true, reimbursed_at: '2026-12-22T08:00:00Z' };
  assert.equal(reimbursementDate(old, true, '2027-01-03T00:00:00Z'), old.reimbursed_at);
  assert.equal(reimbursementDate(old, false, '2027-01-03T00:00:00Z'), null);
  assert.equal(reimbursementDate({ reimbursed: false }, true, '2027-01-03T00:00:00Z'), '2027-01-03T00:00:00Z');
});

test('uses first-page exact count without requesting an invalid range past the final row',async()=>{
  const rows = Array.from({length:4},(_,id)=>({id}));
  const calls=[];
  const result=await readAllRows(first=>({range:async(start,end)=>{
    calls.push([first,start]);
    if(start>=rows.length) throw Error('range_not_satisfiable');
    return {data:rows.slice(start,Math.min(end+1,start+2)),count:first?rows.length:null,error:null};
  }}));
  assert.deepEqual(result,rows);
  assert.deepEqual(calls,[[true,0],[false,2]]);
});
