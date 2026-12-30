import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const read=(path)=>readFileSync(new URL(path,import.meta.url),'utf8');
const migrated='../supabase/migrations/20261230083000_atomic_finance_payments.sql';

test('finance payment commands use the transactional RPCs after role authorization',()=>{
  const edge=read('../supabase/functions/finance-api/index.ts');
  assert.match(edge,/db\.rpc\('finance_add_payment'/);
  assert.match(edge,/db\.rpc\('finance_delete_payment'/);
  assert.doesNotMatch(edge,/const recalc(?:Act|Waybill)=/);
  assert.ok(edge.indexOf("user.role!=='owner'") < edge.indexOf("db.rpc('finance_add_payment'"));
  const contract=JSON.parse(read('../contracts/api-contracts.json')).endpoints['finance-api'].actions;
  for(const name of ['add_act_payment','add_waybill_payment'])assert.ok(contract[name].request.includes('operation_id?'));
});

// Optional real Postgres suite; uses ONLY 127.0.0.1, creates and drops a random
// database. Run against a disposable cluster with the three test roles already
// present (service_role BYPASSRLS). Install pg outside the app if desired:
// ADMA_TEST_PG_PORT=5432 ADMA_TEST_PG_DRIVER=/path/to/node_modules/pg node --test tests/finance-payments.test.mjs
test('Postgres: decimal status, concurrency, idempotency, rollback and RPC grants',{skip:!process.env.ADMA_TEST_PG_PORT},async(t)=>{
  const {Client}=createRequire(import.meta.url)(process.env.ADMA_TEST_PG_DRIVER||'pg');
  const base={host:'127.0.0.1',port:Number(process.env.ADMA_TEST_PG_PORT),user:'postgres',database:'postgres'};
  const open=async(opts)=>{const c=new Client(opts);await c.connect();return c;};
  const name='adma_payment_test_'+randomUUID().replaceAll('-','');
  const admin=await open(base);
  try {
    await admin.query('create database '+name);
    const db=await open({...base,database:name}), other=await open({...base,database:name});
    try {
      await db.query(`create schema private; grant usage on schema private to service_role;
        create table projects(id uuid primary key);create table project_stages(id uuid primary key);create table app_users(id uuid primary key);
        create schema storage; create table storage.buckets(id text primary key, name text, public bool, file_size_limit bigint, allowed_mime_types text[])`);
      await db.query(read('../supabase/migrations/20260907230000_add_finance_stage4.sql'));
      const parent=randomUUID(),user=randomUUID();
      await db.query('insert into projects values($1)',[parent]);await db.query('insert into app_users values($1)',[user]);
      const legacy=(await db.query("insert into finance_acts(project_id,number,title,amount) values ($1,'old','x',1) returning id",[parent])).rows[0].id;
      await db.query("insert into finance_act_payments(act_id,amount) values($1,1)",[legacy]);
      const manual=(await db.query("insert into finance_acts(project_id,number,title,amount,status) values ($1,'manual','x',1,'paid') returning id",[parent])).rows[0].id;
      await db.query(read(migrated));
      assert.equal((await db.query('select status from finance_acts where id=$1',[legacy])).rows[0].status,'paid');
      assert.equal((await db.query('select status from finance_acts where id=$1',[manual])).rows[0].status,'paid');
      for(const c of [db,other])await c.query('set role service_role');
      await db.query("update finance_acts set amount=amount, status=status, title='rename' where id=$1",[manual]);
      const review=await db.query(read('../supabase/checks/finance-payment-status.sql'));
      assert.deepEqual(review.rows.map(r=>[r.id,r.reason]),[[manual,'manual_status_without_recorded_payments']]);
      assert.equal((await db.query('select current_user as role')).rows[0].role,'service_role');
      for(const kind of ['act','waybill'])await t.test(kind,async()=>{
        const isAct=kind==='act', docs=isAct?'finance_acts':'finance_waybills', pays=isAct?'finance_act_payments':'finance_waybill_payments';
        const doc=(await db.query(`insert into ${docs}(project_id,number,${isAct?'title':'supplier'},amount) values ($1,'1','x',0.80) returning id`,[parent])).rows[0].id;
        const add=async(c,op,amount)=>(await c.query("select finance_add_payment($1,$2,$3,$4,$5,$6,$7) as r",[kind,doc,'2026-01-01',amount,null,user,op])).rows[0].r;
        const del=async(c,id)=>(await c.query("select finance_delete_payment($1,$2) as r",[kind,id])).rows[0].r;
        const status=async()=>(await db.query('select status from '+docs+' where id=$1',[doc])).rows[0].status;
        const first=randomUUID();
        const [a,b]=await Promise.all([add(db,first,'0.70'),add(other,first,'0.70')]);
        assert.equal(a.item.id,b.item.id);assert.equal(a.status,'partially_paid');
        await assert.rejects(add(db,first,'0.72'),/operation_conflict/);
        const second=await add(db,null,'0.10');assert.equal(second.status,'paid'); // 0.70 + 0.10 ≠ 0.80 in JS
        await db.query('update '+docs+" set amount=0.81,status='paid' where id=$1",[doc]); assert.equal(await status(),'partially_paid');
        await db.query('update '+docs+' set amount=0.80 where id=$1',[doc]);assert.equal(await status(),'paid');
        await db.query('begin');await del(db,second.item.id);await db.query('rollback');assert.equal(await status(),'paid');
        assert.equal((await del(db,second.item.id)).status,'partially_paid');
        await Promise.all([del(db,a.item.id),del(other,a.item.id)]);
        assert.equal(await status(),isAct?'signed':'sent');
        await assert.rejects(add(db,first,'0.70'),/operation_deleted/);
        const [x,y]=await Promise.all([add(db,randomUUID(),'0.40'),add(other,randomUUID(),'0.40')]);assert.equal(await status(),'paid');
        // A document UPDATE waiting behind a payment must see that payment.
        await db.query('begin');const extra=await add(db,null,'0.10');
        const edit=other.query('update '+docs+" set amount=0.90,status='partially_paid' where id=$1",[doc]);
        await db.query('commit');await edit;assert.equal(await status(),'paid');
        if(!isAct){await db.query("update finance_waybills set status='closed' where id=$1",[doc]);await del(db,x.item.id);assert.equal(await status(),'closed');}
        assert.ok(y.item.id && extra.item.id);
        assert.ok((await db.query('select count(*) from '+pays+' where '+kind+'_id=$1',[doc])).rows[0].count>=2);
      });
      await db.query('reset role');
      // Inject a failure *after* insertion, at the final document update. An
      // independent session must see neither the attempted payment nor a status change.
      await db.query(`create function private.inject_failure() returns trigger language plpgsql as $$
        begin raise exception 'synthetic_recalc_failure';end; $$;
        create trigger z_test_failure after update on finance_acts for each row execute function private.inject_failure()`);
      const failKey=randomUUID();
      await assert.rejects(other.query("select finance_add_payment('act',$1,current_date,2,null,$2,$3)",[legacy,user,failKey]),/synthetic_recalc_failure/);
      assert.equal((await db.query('select count(*) from finance_act_payments where id=$1',[failKey])).rows[0].count,'0');
      for(const role of ['anon','authenticated']){
        await db.query('set role '+role);
        await assert.rejects(db.query('select * from private.finance_deleted_payment_operations'),/permission denied/);
        await assert.rejects(db.query("select finance_delete_payment('act',$1)",[randomUUID()]),/permission denied/);
        await assert.rejects(db.query("select finance_add_payment('act',$1,current_date,1,null,$2,null)",[randomUUID(),user]),/permission denied/);
        await db.query('reset role');
      }
    } finally {await Promise.all([db.end(),other.end()]);}
  } finally {try{await admin.query('drop database if exists '+name);}finally{await admin.end();}}
});
