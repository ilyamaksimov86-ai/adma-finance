import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {BACKUP_APPLICATION_TABLES,sealManifest,sha256Hex} from '../supabase/functions/_shared/backup/core.mjs';

const id='2026-09-11T120000Z_123e4567-e89b-42d3-a456-426614174000';
const cli=resolve('scripts/backup-verify-copy.mjs');
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',env:{}});
async function archive(t,{missingParent=false}={}){
 const root=await mkdtemp(join(tmpdir(),'adma-synthetic-copy-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const write=async(path,body)=>{await mkdir(dirname(join(root,path)),{recursive:true});await writeFile(join(root,path),body);};
 const tables=[];
 for(const name of BACKUP_APPLICATION_TABLES){
  const isExpense=name==='expenses',body=name==='projects'?'{"id":"p"}':isExpense?JSON.stringify({id:'e',project_id:missingParent?'missing':'p'}):'';
  const checksum=await sha256Hex(body), path=`database/${id}/tables/${name}/part-000001.ndjson`, n=body?1:0;
  const columns=(isExpense?['id','project_id']:['id']).map((name,i)=>({name,type:'text',ordinal:i+1,nullable:false}));
  tables.push({table_name:name,columns,primary_key:['id'],numeric_columns:[],foreign_keys:isExpense?[{name:'expense_project',columns:['project_id'],referenced_table:'projects',referenced_schema:'public',referenced_columns:['id']}]:[],
   row_count:n,part_count:1,bytes:Buffer.byteLength(body),checksum:await sha256Hex(checksum),parts:[{path,row_count:n,bytes:Buffer.byteLength(body),checksum}]});
  await write(path,body);
 }
 const blob='synthetic image',hash=await sha256Hex(blob),blobPath=`blobs/sha256/${hash.slice(0,2)}/${hash}`;
 await write(blobPath,blob);
 const timestamp='2026-09-11T12:00:00Z',bytes=tables.reduce((n,t)=>n+t.bytes,0),manifest=await sealManifest({
  format_version:1,implementation_version:'backup-v1',status:'complete',project_ref:'blaacuwwvyatfiyjnsrw',environment:'production',backup_id:id,run_id:'223e4567-e89b-42d3-a456-426614174000',
  created_at:timestamp,started_at:timestamp,completed_at:timestamp,source_git_checkpoint:'a'.repeat(40),spec_checkpoint:'synthetic drill',duration_ms:0,warnings:[],errors:[],
  database:{table_count:tables.length,row_count:2,bytes,tables},storage:{file_count:1,bytes:blob.length,objects:[{
   source_bucket:'receipts',source_path:'synthetic-private-name.txt',source_size:blob.length,source_mime_type:'text/plain',source_checksum:hash,backup_checksum:hash,backup_blob_path:blobPath,backed_up_at:timestamp
  }]},totals:{bytes:bytes+blob.length}});
 await write(`database/${id}/manifest.json`,JSON.stringify(manifest));
 return {root,hash:manifest.integrity_checksum,blobPath:join(root,blobPath),blob};
}
test('offline verifier reads an independent synthetic copy, checks all parts and content, and emits only totals',async t=>{
 const a=await archive(t),r=run(a.root,id,a.hash);
 assert.equal(r.status,0,r.stderr);
 assert.deepEqual(JSON.parse(r.stdout),{status:'verified-copy',tables:24,rows:2,parts:24,objects:1,unique_blobs:1});
});
test('offline verifier rejects a wrong trusted checksum, corrupt or missing content without logging data or paths',async t=>{
 const a=await archive(t);
 let r=run(a.root,id,'b'.repeat(64));assert.equal(r.status,1);assert.equal(r.stderr.trim(),'copy_checkpoint_mismatch');
 await writeFile(a.blobPath,'x'.repeat(a.blob.length));r=run(a.root,id,a.hash);
 assert.equal(r.status,1);assert.equal(r.stderr.trim(),'backup_blob_checksum_mismatch');
 await rm(a.blobPath);r=run(a.root,id,a.hash);
 assert.equal(r.status,1);assert.equal(r.stderr.trim(),'copy_file_unavailable');
});
test('offline verifier rejects a broken FK even when every part matches the manifest',async t=>{
 const a=await archive(t,{missingParent:true}),r=run(a.root,id,a.hash);
 assert.equal(r.status,1);assert.equal(r.stderr.trim(),'copy_missing_dependency');
});
test('offline verifier does not follow symlinks in the downloaded copy',async t=>{
 const a=await archive(t);
 const outside=await mkdtemp(join(tmpdir(),'adma-synthetic-external-'));t.after(()=>rm(outside,{recursive:true,force:true}));
 await writeFile(join(outside,'unrelated'),a.blob);await rm(a.blobPath);await symlink(join(outside,'unrelated'),a.blobPath);
 const r=run(a.root,id,a.hash);assert.equal(r.status,1);assert.equal(r.stderr.trim(),'copy_file_unavailable');
});
