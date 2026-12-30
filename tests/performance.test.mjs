import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const platform=readFileSync(new URL('../src/cloud/platform.fragment.js',import.meta.url),'utf8');
const performance=readFileSync(new URL('../src/cloud/performance.fragment.js',import.meta.url),'utf8');
const projects=readFileSync(new URL('../src/cloud/projects.fragment.js',import.meta.url),'utf8');
const designers=readFileSync(new URL('../src/cloud/designers.fragment.js',import.meta.url),'utf8');
const operations=readFileSync(new URL('../src/cloud/operations.fragment.js',import.meta.url),'utf8');
const finance=readFileSync(new URL('../src/cloud/finance.fragment.js',import.meta.url),'utf8');
const admaApi=readFileSync(new URL('../supabase/functions/adma-api/index.ts',import.meta.url),'utf8');
const financeApi=readFileSync(new URL('../supabase/functions/finance-api/index.ts',import.meta.url),'utf8');
const operationsApi=readFileSync(new URL('../supabase/functions/project-operations-api/index.ts',import.meta.url),'utf8');
const knowledgeApi=readFileSync(new URL('../supabase/functions/knowledge-api/index.ts',import.meta.url),'utf8');

function fixture() {
 const calls=[];
 const ctx=vm.createContext({ state:{tab:'home',project:null},projectSection:'overview',projectFinanceSection:'summary',currentUser:{role:'owner'},canManageProjects:()=>ctx.currentUser.role!=='foreman',cloudReady:false,loadFinanceCloud:async()=>{calls.push('finance')}, loadMastersCloud(){},loadProjectOperationsCloud(){},loadDesignersCloud(){},loadLeadsCloud(){},loadKnowledgeCloud(){},loadCoreCloud(){}, Date });
 vm.runInContext(performance,ctx);
 return { ctx,calls,run:s=>vm.runInContext(s,ctx),deps:()=>Array.from(vm.runInContext('routeModules()',ctx)) };
}

test('loads only dependencies consumed by the current route and role',()=>{
 const {ctx,deps}=fixture();
 assert.deepEqual(deps().sort(),['designers','finance','leads','masters','operations']);
 ctx.state.tab='projects';assert.deepEqual(deps(),[]);
 ctx.state.project='p';ctx.projectSection='documents';assert.deepEqual(deps(),['operations']);
 ctx.projectSection='tasks';assert.deepEqual(deps().sort(),['finance','masters','operations']);
 ctx.currentUser.role='foreman';assert.deepEqual(deps().sort(),['masters','operations']);
 ctx.state.project=null;for(const tab of ['home','knowledge','masters','finance','leads','designers']){ctx.state.tab=tab;assert.deepEqual(deps(),[])}
 assert.doesNotMatch(platform,/const background=\['finance'/);
});

test('deduplicates reads, revalidates expired modules and retains usable state on failure',async()=>{
 const {run,ctx,calls}=fixture();
 const a=run("ensureModule('finance')");assert.equal(a,run("ensureModule('finance')"));await a;
 await run("ensureModule('finance')");assert.equal(calls.length,1);
 run('moduleState.finance.loadedAt=Date.now()-MODULE_TTL_MS-1');
 ctx.loadFinanceCloud=async()=>{throw Error('offline')};
 await assert.rejects(run("ensureModule('finance')"),/offline/);
 assert.equal(run("moduleState.finance.status"),'loaded');assert.equal(run('moduleState.finance.error.message'),'offline');
 ctx.loadFinanceCloud=async()=>{};await run("ensureModule('finance',true)");assert.equal(run('moduleState.finance.error'),null);
});

test('forget clears only this app’s cached financial data even if an optional removal fails',()=>{
 const code=readFileSync(new URL('../auth.js',import.meta.url),'utf8');
 const values=new Map(['adma.web.session','adma.projects','adma.expenses','adma.backup.expenses','adma.backup.projects','other'].map(k=>[k,'old']));
 const ctx={window:{addEventListener(){}},localStorage:{removeItem(k){if(k==='adma.projects')throw Error('blocked');values.delete(k)}}};
 vm.runInNewContext(code,ctx);ctx.window.AdmaAuth.forget();
 assert.deepEqual([...values.keys()],['adma.projects','other']);
});

test('locked cloud boot never hydrates or writes financial storage or activates local forms',()=>{
 const code=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const calls=[],unexpected=()=>{calls.push('storage');throw Error('disabled')};
 const ctx={window:{},document:{body:{hasAttribute:()=>true},addEventListener(){}},localStorage:{getItem:unexpected,setItem:unexpected}};
 vm.createContext(ctx);vm.runInContext(code,ctx);vm.runInContext('save()',ctx);
 assert.deepEqual(calls,[]);assert.equal(vm.runInContext('state.projects.length+state.expenses.length',ctx),0);
});
test('ordinary project and stage writes patch server entities without loadCloud',()=>{
 assert.match(projects,/patchMapped\('projects',data\.project,mapProject\)/);
 assert.match(projects,/patchMapped\('stages',data\.stage,mapStage\)/);
 assert.doesNotMatch(projects,/await loadCloud\(/);
});

test('designer and task writes patch local state from server responses',()=>{
 assert.match(designers,/patchMapped\('designers',data\.designer,mapDesigner\)/);
 assert.match(operations,/patchMapped\('projectTasks',data\.task,mapProjectTask\)/);
 assert.doesNotMatch(designers,/await refreshDesigners/);
 assert.doesNotMatch(operations,/await refreshOperations/);
});

test('private file lists are metadata-only and URLs are lazy',()=>{
 assert.doesNotMatch(admaApi,/Promise\.all\(\(expenses\|\|\[\]\)\.map/);
 assert.match(admaApi,/action==="get_receipt_url"/);
 assert.match(admaApi,/canAccessProject\(expense\.project_id\)/);
 assert.doesNotMatch(financeApi,/acts:await signed|waybills:await signed|company_expenses:await signed/);
 assert.match(financeApi,/action==='get_file_url'/);
 assert.match(financeApi,/user\.role!=='owner'&&user\.role!=='partner'/);
 assert.match(operationsApi,/await requireProject\(file\.project_id\)/);
 assert.match(knowledgeApi,/\['owner','partner'\]\.includes\(user\.role\)/);
 assert.match(finance,/financeApi\('get_file_url'/);
});

test('background completions cannot repaint a different route or interrupt active filters',async()=>{
 const {ctx,run}=fixture();let frame,draws=0,notices=0;
 Object.assign(ctx,{cloudReady:true,requestAnimationFrame:f=>{frame=f;return 1},render:()=>draws++,document:{activeElement:null,querySelector:()=>null},notify:()=>notices++});
 run('syncDataStatus=notify');
 await run("ensureModule('finance')");ctx.state.tab='knowledge';frame();assert.equal(draws,0);
 ctx.state.tab='finance';run("filtersTouched=true; scheduleDataRender('finance')");frame();assert.equal(draws,0);assert.equal(notices,1);
 run("filtersTouched=false; scheduleDataRender('finance'); scheduleDataRender('core')");frame();assert.equal(draws,1);
});

test('an expired credential locks a foreground snapshot instead of displaying it as a network error',async()=>{
 const {ctx,run}=fixture();let resets=0;Object.assign(ctx,{cloudReady:true,resetAccess:()=>{resets++;ctx.cloudReady=false},loadCoreCloud:async()=>{throw Error('not_approved')}});
 await assert.rejects(run("ensureModule('core',true)"),/not_approved/);assert.equal(resets,1);
});

test('retry after a failed forced refresh works even inside the cache lifetime',async()=>{
 const {ctx,run}=fixture();await run("ensureModule('finance')");
 ctx.loadFinanceCloud=async()=>{throw Error('offline')};
 await assert.rejects(run("ensureModule('finance',true)"),/offline/);
 let calls=0;ctx.loadFinanceCloud=async()=>{calls++};await run("requestRouteData(['finance'])");
 assert.equal(calls,1);assert.equal(run('moduleState.finance.error'),null);
});

test('a post-write force request queues one fresh read behind an older in-flight read',async()=>{
 const {ctx,run}=fixture();let calls=0,release;
 ctx.loadFinanceCloud=async()=>{if(++calls===1)await new Promise(resolve=>release=resolve)};
 const before=run("ensureModule('finance')");await Promise.resolve();
 const after=run("ensureModule('finance',true)");assert.equal(after,run("ensureModule('finance',true)"));
 release();await Promise.all([before,after]);assert.equal(calls,2);
});
