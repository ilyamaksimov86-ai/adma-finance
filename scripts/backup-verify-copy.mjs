// Offline/read-only. Use a privately mounted, quiescent copy, not a live storage mount.
import {realpath,open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {assertBackupId,validateManifest} from '../supabase/functions/_shared/backup/core.mjs';
import {assertRestoreBounds} from '../supabase/functions/_shared/backup/orchestrator.mjs';
import {buildRestoreDryRun} from '../supabase/functions/_shared/backup/restore.mjs';

function fail(code){throw new Error(code);}
async function readWithin(root,path,limit){
 // All relative paths are generated from a checked ID or validated by validateManifest.
 const file=join(root,path);
 let handle;
 try{
  if(await realpath(file)!==file)fail('copy_file_unavailable');
  handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const stat=await handle.stat();
  if(!stat.isFile()||stat.size>limit)fail('copy_file_unavailable');
  // Snapshot read is capped even if the file changes after stat().
  const bytes=Buffer.alloc(stat.size+1);
  let offset=0;
  while(offset<bytes.length){
   const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,null);
   if(!bytesRead)break;
   offset+=bytesRead;
  }
  if(offset!==stat.size)fail('copy_file_unavailable');
  return bytes.subarray(0,offset);
 }catch{fail('copy_file_unavailable');}finally{await handle?.close();}
}

async function verify(args){
 if(args.length!==3||args[0].startsWith('-')||!args[0]||!/^[0-9a-f]{64}$/.test(args[2]))fail('invalid_arguments');
 const [source,id,checksum]=args;
 assertBackupId(id);
 const root=await realpath(source);
 const b=await readWithin(root,`database/${id}/manifest.json`,2*1024*1024);
 const manifest=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
 if(manifest.backup_id!==id||manifest.integrity_checksum!==checksum)fail('copy_checkpoint_mismatch');
 await validateManifest(manifest); // verifies the exact 24 names, canonical checksums and paths
 assertRestoreBounds(manifest);
 const parts=new Map(),blobs=new Map();
 for(const t of manifest.database.tables)for(const p of t.parts)parts.set(p.path,await readWithin(root,p.path,p.bytes));
 for(const e of manifest.storage.objects){
  if(!blobs.has(e.backup_blob_path))blobs.set(e.backup_blob_path,await readWithin(root,e.backup_blob_path,e.source_size));
 }
 const uniqueBlobs=blobs.size;
 // An empty logical target; this does not establish compatibility with a deployed schema.
 const dryRun=await buildRestoreDryRun({mode:'dry-run',manifest,liveSchema:manifest.database.tables,
  databaseParts:parts,backupBlobs:blobs,targetRows:{},targetStorage:[]});
 if(dryRun.database.missing_dependency)fail('copy_missing_dependency');
 return {status:'verified-copy',tables:manifest.database.table_count,rows:dryRun.database.insert,parts:dryRun.validated_parts,
  objects:dryRun.storage.insert,unique_blobs:uniqueBlobs};
}

verify(process.argv.slice(2)).then(result=>console.log(JSON.stringify(result))).catch(error=>{
 // Keep file paths, business rows, syntax snippets and raw OS errors out of logs.
 const msg=error instanceof Error?error.message:'';
 console.error(/^[a-z][a-z0-9_]{0,79}$/.test(msg)?msg:'copy_verification_failed');
 process.exitCode=1;
});
