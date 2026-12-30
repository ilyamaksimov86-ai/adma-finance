import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const fragment = name => readFileSync(new URL('../src/cloud/'+name+'.fragment.js', import.meta.url),'utf8');
function fixture(additions={}) {
  const app={innerHTML:''}, elements=new Map();
  const context=vm.createContext({
    app, state:{projects:[],expenses:[],companyExpenses:[]}, currentUser:{role:'owner'},
    moduleState:Object.fromEntries(['finance','operations','leads','designers','masters'].map(k=>[k,{status:'loaded'}])),
    $:()=>app, document:{querySelector:()=>null,getElementById:id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id)}, querySelectorAll:()=>[]},
    esc:String, pageHeader:(_k,t,sub,actions)=>'<h1>'+t+'</h1>'+sub+(actions||''), moduleScreen:()=>'Ограничено',
    money:n=>String(n)+' ₽',numeric:Number,pending:x=>!x.reimbursed && x.paidBy==='adma',
    leadOverdue:()=>false,designerOverdue:()=>false,openProjectCreateCloud:()=>{}, crypto:webcrypto, ...additions,
  });
  const run=s=>vm.runInContext(s,context);
  run(fragment('projects')+'\n'+fragment('dashboard')+'\n'+fragment('finance'));
  return {run,app,context};
}
test('reporting date uses Moscow even before UTC midnight',()=>{
  const {run}=fixture();
  assert.equal(run("businessDate(new Date('2026-12-31T21:01:00Z'))"),'2027-01-01');
  assert.equal(run("businessDate(new Date('2026-12-31T20:59:00Z'))"),'2026-12-31');
});
test('dashboard separates the selected month from all outstanding and prioritizes operations',()=>{
  const {run,app}=fixture();
  run("dashboardPeriod='2027-01'; state.expenses=[{amount:321,date:'2026-12-30',paidBy:'adma'},{amount:10,date:'2027-01-01',paidBy:'adma',reimbursed:true}]; state.companyExpenses=[{date:'2027-01-01',amount:15},{date:'2026-12-30',amount:100}]; renderHomeCloud()");
  assert.match(app.innerHTML,/321 ₽/);assert.match(app.innerHTML,/-15 ₽/);
  assert.ok(app.innerHTML.indexOf('Требует внимания') < app.innerHTML.indexOf('dashboard-kpis'));
});
test('dashboard never presents an unhydrated financial result as a real zero',()=>{
  const {run,app}=fixture();
  for(const status of ['error','idle','loading','loaded']){
    run(`moduleState.finance.status='${status}';renderHomeCloud()`);
    const profit=app.innerHTML.match(/Итоговая прибыль ADMA<\/small>\s*<strong[^>]*>(.*?)<\/strong>/s)?.[1];
    assert.equal(profit,status==='loaded'?'0 ₽':'—');
    if(status==='error')assert.match(app.innerHTML,/Не удалось загрузить/i);
  }
});
test('same payment retry reuses its operation ID; committed payment is not retried after refresh failure',async()=>{
  const messages=[], calls=[],button={}, controls=[button];let closed=false;
  const form={elements:{date:{value:'2026-12-30'},amount:{value:'100'},comment:{value:''}},querySelector:()=>button,querySelectorAll:()=>controls};
  const dlg={querySelector:()=>form,close(){closed=true},showModal(){}};
  const {run}=fixture({dlg, form,banner:m=>messages.push(m),financeApi:async(a,p)=>{calls.push(p);if(calls.length===1)throw Error('network')},ensureModule:async()=>{throw Error('network')}});
  run("dynamicDialog=()=>dlg;openFinanceLineDialog('act_payment','act1')");
  const submit=()=>form.onsubmit({preventDefault(){},currentTarget:form});
  await submit();assert.equal(closed,false);await submit();assert.equal(closed,true);
  assert.match(calls[0].operation_id,/^[a-f0-9-]{36}$/);assert.equal(calls[0].operation_id,calls[1].operation_id);
  assert.match(messages.at(-1),/добавлена/i);assert.doesNotMatch(messages.at(-1),/не удалось добавить/i);
  run("openFinanceLineDialog('waybill_payment','wb1')");await submit();assert.notEqual(calls[1].operation_id,calls[2].operation_id);
});
test('registry date and category filters survive redraws and do not leak between projects',()=>{
  const {run}=fixture();const controls=()=>Object.fromEntries(['From','To','Category'].map(id=>[id,{value:''}]));
  const bind=(key,fields)=>{const node={querySelector:x=>fields[x.slice(2)]};const fn=run('bindFinanceFilters');fn(node,'x',key,()=>{});};
  const first=controls();bind('checks:p1',first);first.From.value='2027-02-01';first.From.onchange();first.Category.value='paint';first.Category.onchange();
  const restored=controls();bind('checks:p1',restored);assert.equal(restored.From.value,'2027-02-01');assert.equal(restored.Category.value,'paint');
  const other=controls();bind('checks:p2',other);assert.equal(other.From.value,'');
});
test('actual receipts use payment date and exact kopecks, not issued amount or supplier payments',()=>{
  const {run,context,app}=fixture();
  Object.assign(context.state,{projects:[{id:'p',status:'archived'}],acts:[{id:'a',projectId:'p',date:'2026-12-10',amount:1000}],actPayments:[{actId:'a',date:'2026-12-24',amount:100},{actId:'a',date:'2027-01-01',amount:202.01},{actId:'a',date:'2027-01-27',amount:3.09}],waybillPayments:[{date:'2027-01-01',amount:67}],expenses:[{date:'2027-01-27',amount:100,paidBy:'adma'}]});
  assert.equal(run("receivedOnActsKopecks('2027-01')"),20510);
  assert.equal(run("receivedOnActsKopecks('')"),30510);
  run("dashboardPeriod='2027-01';renderHomeCloud()");
  assert.match(app.innerHTML,/Поступило по актам/);assert.match(app.innerHTML,/205,10/);
});
test('global finance retains all-time view and follows selected month independently of open receipts',()=>{
  const outputs={},page={innerHTML:''};
  const content={innerHTML:'',querySelector(sel){return outputs[sel]||=(Object.create(null))}};
  const document={querySelectorAll:()=>[],querySelector:()=>null,getElementById:id=>id==='globalFinanceContent'?content:null};
  const {run,context}=fixture({$:()=>page,document,sectionTabs:()=>'',renderExpenses(){}});
  Object.assign(context.state,{expenses:[{amount:67,date:'2026-12-01',paidBy:'adma'}],companyExpenses:[{amount:12,date:'2027-01-01'},{amount:22,date:'2027-02-01'}],actPayments:[{amount:10.11,date:'2027-01-01'}]});
  run("globalFinancePeriod='2027-01';render=renderGlobalFinanceCloud;render()");
  assert.match(content.innerHTML,/-12 ₽/);assert.match(content.innerHTML,/67 ₽/);assert.match(content.innerHTML,/10,11/);
  outputs['#financeAllTime'].onclick();assert.match(content.innerHTML,/-34 ₽/);assert.match(content.innerHTML,/67 ₽/);
  outputs['#financePeriod'].onchange({target:{value:'2027-02'}});assert.match(content.innerHTML,/-22 ₽/);
});
test('a receipt write is not reported as failed when a subsequent local render fails',async()=>{
  const messages=[],expenseForm={querySelectorAll:()=>[]},expenseDlg={closed:false,close(){this.closed=true},addEventListener(){}};
  const {run}=fixture({expenseForm,expenseDlg,cloudReady:true,savingExpense:false,editingExpenseId:null,
    eReceipt:{},openExpense(){},details(){},editExpense(){},api:async()=>({expense:{id:'new'}}),patchMapped:()=>({id:'new'}),mapExpense:x=>x,
    banner:s=>messages.push(s),clearSelectedReceipt(){},render:()=>{throw Error('view failed')},
    save:()=>{throw Error('no local cache available')},document:{body:{dataset:{financeFileHandler:'1'}},getElementById:()=>null}});
  run('expensePayload=()=>({});attachNewReceipt=async p=>p;installFinanceHandlers()');
  await expenseForm.onsubmit({preventDefault(){}});
  assert.equal(expenseDlg.closed,true);assert.match(messages.at(-1),/Расход сохранён в облаке/);assert.doesNotMatch(messages.at(-1),/Не удалось сохранить/);
});

test('company result totals kopecks exactly and excludes financial rows from unknown projects',()=>{
  const {run,context}=fixture();
  Object.assign(context.state,{
    projects:[{id:'p',status:'archived'}],
    acts:[
      {id:'a',projectId:'p',amount:0.10,date:'2026-12-01'},
      {id:'b',projectId:'p',amount:0.20,date:'2026-12-02'},
      {id:'other',projectId:'missing',amount:100,date:'2026-12-02'},
    ],
    waybills:[{id:'w',projectId:'p',amount:0.50,date:'2026-12-01'}],
    waybillPayments:[{waybillId:'w',amount:0.50,date:'2027-01-01'}],
    companyExpenses:[{amount:0.10,date:'2026-12-02'}],
  });
  assert.equal(run("companyFinanceTotals('2026-12').objectProfit"),0.30);
  assert.equal(run("companyFinanceTotals('2026-12').profit"),0.20);
});
