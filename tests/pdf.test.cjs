const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {stripTypeScriptTypes} = require('node:module');
const {PDFDocument, PDFString, PDFName, rgb} = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const raw=readFileSync('supabase/functions/reimbursement-pdf/index.ts','utf8').replace(/^import .*;\s*$/gm,'');
const {makePdf,withReceiptLinks} = new Function('PDFDocument','PDFString','rgb','fontkit','Deno',stripTypeScriptTypes(raw)+'\nreturn {makePdf,withReceiptLinks};')(PDFDocument,PDFString,rgb,fontkit,{serve(){}});
const project=new Map([['p1',{name:'ЖК Тестовый объект'}]]);
const expense={id:'e1',project_id:'p1',amount:1250,expense_date:'2026-09-05',supplier:'Петрович',category:'Материалы',comment:'Проверка русского текста',receipt_path:'test/receipt.jpg'};
test('actual PDF generator produces a readable Cyrillic document',async()=>{
 const bytes=await makePdf([expense],project);
 assert.equal(Buffer.from(bytes).subarray(0,4).toString(),'%PDF');
 const pdf=await PDFDocument.load(bytes);
 assert.equal(pdf.getPageCount(),1);assert.match(pdf.getTitle(),/расходы/);
});
test('actual PDF generator paginates a large reimbursement list',async()=>{
 const bytes=await makePdf(Array.from({length:80},(_,i)=>({...expense,id:'e'+i})),project);
 const pdf=await PDFDocument.load(bytes);assert(pdf.getPageCount()>1);
});

function links(pdf) {
 return pdf.getPages().flatMap(page => (page.node.Annots()?.asArray() || []).map(ref => {
  const annotation=pdf.context.lookup(ref), action=annotation.lookup(PDFName.of('A'));
  assert.equal(annotation.get(PDFName.of('Subtype')).toString(),'/Link');
  assert.equal(action.get(PDFName.of('S')).toString(),'/URI');
  const rect=annotation.lookup(PDFName.of('Rect')).asArray().map(n=>n.asNumber());
  assert(rect[0]>=36 && rect[2]<=page.getWidth()-36 && rect[1]>36 && rect[3]<page.getHeight()-36);
  return action.get(PDFName.of('URI')).decodeText();
 }));
}
test('receipt links use the private bucket, seven days, and only supplied expense paths',async()=>{
 let calls=0;
 const db={storage:{from(bucket){assert.equal(bucket,'receipts');return {async createSignedUrls(paths,ttl){
  calls++;assert.deepEqual(paths,['test/receipt.jpg','missing.jpg']);assert.equal(ttl,604800);
  return {data:[{path:'missing.jpg',error:'Object not found',signedUrl:null},{path:'test/receipt.jpg',signedUrl:'https://example.test/storage/v1/object/sign/receipts/test/receipt.jpg?token=test'}],error:null};
 }}}}};
 const original=[expense,{...expense,id:'e2'},{...expense,id:'e3',receipt_path:null},{...expense,id:'e4',receipt_path:'missing.jpg'}];
 const result=await withReceiptLinks(db,original);
 assert.equal(calls,1);assert.equal(result[0].receipt_url,result[1].receipt_url);
 assert.equal(result[2].receipt_url,null);assert.equal(result[3].receipt_url,null);
 assert.equal(original[0].receipt_url,undefined);
 const pdf=await PDFDocument.load(await makePdf(result,project));
 assert.deepEqual(links(pdf),[result[0].receipt_url,result[1].receipt_url]);
});
test('no receipts need no Storage call; signing outage does not silently drop all links',async()=>{
 assert.equal((await withReceiptLinks({},[{...expense,receipt_path:null}]))[0].receipt_url,null);
 await assert.rejects(withReceiptLinks({storage:{from(){return {async createSignedUrls(){return {error:new Error('offline')}}}}}},[expense]),/receipt_links_unavailable/);
});
test('long descriptions and page breaks preserve every clickable receipt link',async()=>{
 const expenses=Array.from({length:80},(_,i)=>({...expense,id:'e'+i,comment:'Очень длинное описание '.repeat(30),receipt_url:'https://example.test/storage/v1/object/sign/receipts/'+i+'.jpg?token=test'}));
 const bytes=await makePdf(expenses,project),pdf=await PDFDocument.load(bytes);
 assert(pdf.getPageCount()>1);assert.deepEqual(links(pdf),expenses.map(e=>e.receipt_url));
 if(process.env.PDF_PREVIEW)require('node:fs').writeFileSync(process.env.PDF_PREVIEW,bytes);
});

// Exercise the full request with a recording PDF canvas and in-memory private storage.
// The existing tests above separately render the real Cyrillic PDF and annotations.
function exportHarness(expenses,projectNames={}) {
 let handle;
 const objects=new Map(), uploads=[], signed=[];
 const projects=[...new Set(expenses.map(e=>e.project_id))].map(id=>({id,name:projectNames[id]||id}));
 const db={from(table){
  let rows=table==='expenses' ? expenses : projects;
  return {select(){return this;},eq(){return this;},in(key,ids){rows=rows.filter(r=>ids.includes(r[key]));return this;},
   then(resolve){resolve({data:rows});}};
 },storage:{from(bucket){assert.equal(bucket,'exports');return {
  async upload(path,bytes,options){uploads.push({path,options});if(!options.upsert&&objects.has(path))return {error:new Error('already_exists')};objects.set(path,bytes);return {};},
  async createSignedUrl(path,seconds){signed.push({path,seconds});return {data:{signedUrl:'https://example.test/'+path}};}
 };}}};
 const fakePdf={async create(){const lines=[],page={drawRectangle(){},drawLine(){},drawText(t){lines.push(t);}};
  return {registerFontkit(){},async embedFont(){return {widthOfTextAtSize:t=>t.length*5};},setTitle(){},setAuthor(){},addPage:()=>page,getPages:()=>[page],save:async()=>lines};}};
 new Function('PDFDocument','rgb','fontkit','Deno','createClient','requireUser','credentialsFromForm','AuthError','fetch',stripTypeScriptTypes(raw))(
  fakePdf,()=>null,{}, {env:{get:()=>''},serve:fn=>{handle=fn;}},()=>db,async()=>({role:'admin',id:'test-user'}),()=>({}),Error,async()=>new Response('font'));
 return {uploads,signed,objects,async export(ids){
  const form=new FormData();form.set('expense_ids',JSON.stringify(ids));
  const res=await handle(new Request('https://example.test',{method:'POST',body:form}));return {status:res.status,...await res.json()};
 }};
}
const first={...expense,id:'a',amount:'100.05',receipt_path:null},second={...first,id:'b',amount:0.10};
test('two exports by one user keep old signed links bound to the original selection',async()=>{
 const h=exportHarness([first,second]), a=await h.export(['a']), b=await h.export(['b']);
 assert.equal(a.status,200);assert.equal(b.status,200);assert.notEqual(a.url,b.url);
 assert.equal(h.objects.size,2);assert.notDeepEqual(h.objects.get(h.signed[0].path),h.objects.get(h.signed[1].path));
 for(const [i,u] of h.uploads.entries()){
  assert.equal(u.options.upsert,false);assert.match(u.path,/^test-user\/reimbursements\/[a-f0-9-]{36}\.pdf$/);
  assert.deepEqual(h.signed[i],{path:u.path,seconds:600});
 }
});
test('printed line items, project subtotals, header, footer and JSON all preserve kopecks',async()=>{
 const h=exportHarness([first,second,{...second,id:'c',amount:'0.20',project_id:'p2'}]);
 const result=await h.export(['a','b','c']);assert.equal(result.status,200);assert.equal(result.total,100.35);
 const lines=[...h.objects.values()][0].map(line=>line.replace(/[\u00a0\u202f]/g,' '));
 for(const value of ['100,05 ₽','0,10 ₽','0,20 ₽','Итого по объекту «p1»: 100,15 ₽','Итого по объекту «p2»: 0,20 ₽',
  'Итого к возмещению: 100,35 ₽','ИТОГО: 100,35 ₽'])assert.ok(lines.includes(value),value);
});

test('explicitly empty reimbursement selection never exports all outstanding expenses',async()=>{
 const h=exportHarness([first]),r=await h.export([]);
 assert.equal(r.status,400);assert.equal(h.objects.size,0);
});
test('same-name projects keep distinct, contiguous subtotal groups',async()=>{
 const h=exportHarness([{...first,expense_date:'2026-01-01'},{...second,id:'b',expense_date:'2026-01-03'},{...second,id:'c',project_id:'p2',expense_date:'2026-01-02'}],{p1:'Дом',p2:'Дом'});
 assert.equal((await h.export(['a','b','c'])).status,200);
 const values=[...h.objects.values()][0].filter(s=>s.startsWith('Итого по объекту')).map(s=>s.replace(/[\u00a0\u202f]/g,' '));
 assert.deepEqual(values,['Итого по объекту «Дом»: 100,15 ₽','Итого по объекту «Дом»: 0,10 ₽']);
});
test('response totals exactly match decimal accounting, including very large numeric strings',async()=>{
 const fractional=exportHarness([{...first,amount:0.1},{...second,amount:0.2}]);
 assert.equal((await fractional.export(['a','b'])).total,0.3);
 const large=exportHarness([{...first,amount:'99999999999999.99'},{...second,amount:'0.02'}]);
 assert.equal((await large.export(['a','b'])).total,'100000000000000.01');
});
