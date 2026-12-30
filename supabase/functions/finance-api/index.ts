import { requireUser, AuthError } from '../_shared/auth.mjs';
import { readAllRows } from '../_shared/paged-query.mjs';
import { removeStorageObject } from '../_shared/storage-cleanup.mjs';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const isoDate=/^\d{4}-\d{2}-\d{2}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const actStatuses=new Set(['draft','issued','signed','partially_paid','paid']);
const waybillStatuses=new Set(['created','sent','partially_paid','paid','closed']);
const companyCategories=new Set(['advertising','services','office','transport','administrative','salaries','taxes','banking','other']);
const text=(v:any,max:number,required=false)=>{const s=String(v??'').trim();if(required&&!s)throw new Error('required_field');if(s.length>max)throw new Error('field_too_long');return s||null};
const date=(v:any)=>{const s=String(v||'');if(!isoDate.test(s))throw new Error('invalid_date');return s};
const amount=(v:any,allowZero=false)=>{const n=Number(v);if(!Number.isFinite(n)||(allowZero?n<0:n<=0)||n>999999999999.99)throw new Error('invalid_amount');return n};
const id=(v:any)=>{const s=String(v||'');if(!uuid.test(s))throw new Error('invalid_id');return s};

function actInput(v:any){
  const status=String(v?.status||'draft');if(!actStatuses.has(status))throw new Error('invalid_status');
  const stageId=v?.stage_id? id(v.stage_id):null;
  return {project_id:id(v?.project_id),stage_id:stageId,number:text(v?.number,100,true),act_date:date(v?.act_date),title:text(v?.title,300,true),amount:amount(v?.amount,true),status,file_path:text(v?.file_path,500),comment:text(v?.comment,4000)};
}
function waybillInput(v:any){
  const status=String(v?.status||'created');if(!waybillStatuses.has(status))throw new Error('invalid_status');
  return {project_id:id(v?.project_id),number:text(v?.number,100,true),waybill_date:date(v?.waybill_date),supplier:text(v?.supplier,200,true),description:text(v?.description,2000),amount:amount(v?.amount,true),status,file_path:text(v?.file_path,500),comment:text(v?.comment,4000)};
}
function companyInput(v:any){
  const category=String(v?.category||'');if(!companyCategories.has(category))throw new Error('invalid_category');
  return {expense_date:date(v?.expense_date),amount:amount(v?.amount),category,description:text(v?.description,1000,true),comment:text(v?.comment,4000),file_path:text(v?.file_path,500)};
}

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  if(req.method!=='POST')return json({error:'method_not_allowed'},405);
  try{
    const body=await req.json();
    const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
    const user=await requireUser(db,body,Deno.env.get('TELEGRAM_BOT_TOKEN'));
    if(user.role!=='owner'&&user.role!=='partner')return json({error:'forbidden'},403);
    const action=String(body?.action||'load');
    const removeFile=(path:any)=>removeStorageObject(db,'finance-documents',path);
    if(action==='load'){
      const [acts,act_costs,act_payments,waybills,waybill_payments,company_expenses]=await Promise.all([
        readAllRows(first=>db.from('finance_acts').select('*',first?{count:'exact'}:undefined).order('act_date',{ascending:false}).order('id')),
        readAllRows(first=>db.from('finance_act_costs').select('*',first?{count:'exact'}:undefined).order('cost_date',{ascending:false}).order('id')),
        readAllRows(first=>db.from('finance_act_payments').select('*',first?{count:'exact'}:undefined).order('payment_date',{ascending:false}).order('id')),
        readAllRows(first=>db.from('finance_waybills').select('*',first?{count:'exact'}:undefined).order('waybill_date',{ascending:false}).order('id')),
        readAllRows(first=>db.from('finance_waybill_payments').select('*',first?{count:'exact'}:undefined).order('payment_date',{ascending:false}).order('id')),
        readAllRows(first=>db.from('company_expenses').select('*,author:app_users!company_expenses_created_by_fkey(first_name,last_name,telegram_username,web_login)',first?{count:'exact'}:undefined).order('expense_date',{ascending:false}).order('id')),
      ]);
      return json({ok:true,acts,act_costs,act_payments,waybills,waybill_payments,company_expenses});
    }
    if(action==='get_file_url'){
      const kind=String(body.kind||''),table=kind==='act'?'finance_acts':kind==='waybill'?'finance_waybills':kind==='company_expense'?'company_expenses':'';if(!table)throw new Error('invalid_file_kind');
      const {data:file,error}=await db.from(table).select('file_path').eq('id',id(body.id)).single();if(error)throw error;if(!file.file_path)return json({error:'file_missing'},404);const signed=await db.storage.from('finance-documents').createSignedUrl(file.file_path,3600);if(signed.error)throw signed.error;return json({ok:true,url:signed.data?.signedUrl||null,expires_in:3600});
    }
    if(action==='save_act'){
      const value=actInput(body.act);let data,error;
      if(body.act?.id)({data,error}=await db.from('finance_acts').update({...value,updated_at:new Date().toISOString()}).eq('id',id(body.act.id)).select('*').single());
      else({data,error}=await db.from('finance_acts').insert({...value,created_by:user.id}).select('*').single());
      if(error)throw error;return json({ok:true,act:data});
    }
    if(action==='delete_act'){
      const actId=id(body.id);const {data:old,error:oe}=await db.from('finance_acts').select('file_path').eq('id',actId).single();if(oe)throw oe;const {error}=await db.from('finance_acts').delete().eq('id',actId);if(error)throw error;const cleanup_pending=await removeFile(old.file_path);return json({ok:true,cleanup_pending});
    }
    if(action==='add_act_cost'){
      const row={act_id:id(body.act_id),cost_date:date(body.date),amount:amount(body.amount),description:text(body.comment,1000),created_by:user.id};
      const {data,error}=await db.from('finance_act_costs').insert(row).select('*').single();
      if(error)throw error;return json({ok:true,item:data});
    }
    if(action==='delete_act_cost'){
      const {error}=await db.from('finance_act_costs').delete().eq('id',id(body.id)).select('id').single();
      if(error)throw error;return json({ok:true});
    }
    if(action==='add_act_payment'||action==='add_waybill_payment'){
      const kind=action==='add_act_payment'?'act':'waybill';
      const {data,error}=await db.rpc('finance_add_payment',{
        p_kind:kind,p_document_id:id(body[kind+'_id']),p_date:date(body.date),p_amount:amount(body.amount),
        p_comment:text(body.comment,1000),p_actor_id:user.id,p_operation_id:body.operation_id==null?null:id(body.operation_id),
      });
      if(error){
        if(error.message==='operation_conflict'||error.message==='operation_deleted')return json({error:error.message},409);
        if(error.message==='document_not_found')return json({error:error.message},404);
        if(error.message==='invalid_payment')return json({error:'invalid_amount'},400);
        throw error;
      }
      return json({ok:true,item:data.item,status:data.status});
    }
    if(action==='delete_act_payment'||action==='delete_waybill_payment'){
      const kind=action==='delete_act_payment'?'act':'waybill';
      const {data,error}=await db.rpc('finance_delete_payment',{p_kind:kind,p_payment_id:id(body.id)});
      if(error)throw error;return json({ok:true,status:data.status});
    }
    if(action==='save_waybill'){
      const value=waybillInput(body.waybill);let data,error;
      if(body.waybill?.id)({data,error}=await db.from('finance_waybills').update({...value,updated_at:new Date().toISOString()}).eq('id',id(body.waybill.id)).select('*').single());
      else({data,error}=await db.from('finance_waybills').insert({...value,created_by:user.id}).select('*').single());
      if(error)throw error;return json({ok:true,waybill:data});
    }
    if(action==='delete_waybill'){
      const waybillId=id(body.id);const {data:old,error:oe}=await db.from('finance_waybills').select('file_path').eq('id',waybillId).single();if(oe)throw oe;const {error}=await db.from('finance_waybills').delete().eq('id',waybillId);if(error)throw error;const cleanup_pending=await removeFile(old.file_path);return json({ok:true,cleanup_pending});
    }
    if(action==='save_company_expense'){
      const value=companyInput(body.expense);let data,error;
      if(body.expense?.id)({data,error}=await db.from('company_expenses').update({...value,updated_at:new Date().toISOString()}).eq('id',id(body.expense.id)).select('*').single());
      else({data,error}=await db.from('company_expenses').insert({...value,created_by:user.id}).select('*').single());
      if(error)throw error;return json({ok:true,expense:data});
    }
    if(action==='delete_company_expense'){
      const expenseId=id(body.id);const {data:old,error:oe}=await db.from('company_expenses').select('file_path').eq('id',expenseId).single();if(oe)throw oe;const {error}=await db.from('company_expenses').delete().eq('id',expenseId);if(error)throw error;const cleanup_pending=await removeFile(old.file_path);return json({ok:true,cleanup_pending});
    }
    return json({error:'unknown_action'},400);
  }catch(e){const message=e instanceof Error?e.message:'unknown_error';return json({error:message},e instanceof AuthError?e.status:['missing_hash','bad_signature','expired_init_data','missing_user'].includes(message)?401:message.startsWith('invalid_')||message==='required_field'||message==='field_too_long'?400:500)}
});
