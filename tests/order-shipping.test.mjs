import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
const source=await readFile(new URL('../js/ui-shipping.js',import.meta.url),'utf8');
const base={id:12,order_no:'TEST-12',partner_name:'시험 거래처',item_code:'TEST-A',item_name:'시험 제품',qty:100,shipped:30,due:'2026-12-20',status:'접수'};
function setup(){
 const elements=new Map(), reads=[], writes=[];
 const element=id=>{if(!elements.has(id))elements.set(id,{value:id==='p-dest'?'CAN':'',hidden:true,textContent:'',disabled:false,
  addEventListener(){},replaceChildren(){},scrollIntoView(){},focus(){},append(){}});return elements.get(id)};
 const state={row:{...base},error:null,allowed:true,worker:false,confirm:true,plans:[],goes:[],defer:null};
 const context={window:{},document:{getElementById:element,createElement:()=>element(Symbol())},
  me:{role:'admin'},canEditTeam:()=>state.allowed,isWorker:()=>state.worker,
  curItem:'order',go:id=>{context.curItem=id;state.goes.push(id)},
  confirm:()=>state.confirm,iso:d=>d.toISOString().slice(0,10),planDocId:'old-plan',
  db:{collection:()=>{writes.push('unexpected');throw Error('Unexpected write')}},
  console,Date,Blob,TextDecoder};
 context.window.kumhoSB=()=>({from:table=>({select:columns=>({eq:(key,id)=>({maybeSingle:async()=>{
  reads.push({table,columns,key,id});if(state.defer)await state.defer;
  return {data:state.row,error:state.error};
 }})})})});
 vm.createContext(context);vm.runInContext(source,context);
 context.runPlan=()=>state.plans.push(vm.runInContext('JSON.parse(JSON.stringify({lastExtract,dest:pdest.value,planDocId}))',context));
 context.guideInfo=()=>{};
 return {state,reads,writes,context,element,input:o=>context.orderPlanInput(o),
  open:()=>context.window.shippingFromOrder(12),build:()=>element('p-order-build').onclick(),
  choose:dest=>{element('p-order-dest').value=dest}};
}
test('partial shipment carries remaining quantity and source identity',()=>{
 const s=setup(), r=s.input(base);assert.equal(r.products[0].orders[base.due],70);
 assert.equal(r.sourceOrder.id,12);assert.equal(r.sourceOrder.shipped,30);
 assert.match(r.notes,/실제 출하·재고에는 반영되지 않습니다/);
});
for(const patch of [{status:'출하완료'},{status:'취소'},{item_code:''},{due:''},{due:'2026-02-30'},
 {qty:0},{qty:'bad'},{qty:Infinity},{shipped:-1},{shipped:NaN},{shipped:100},{shipped:101}]){
 test('invalid order is rejected: '+JSON.stringify(patch),()=>assert.throws(()=>setup().input({...base,...patch})));
}
test('null shipped is treated as zero',()=>assert.equal(setup().input({...base,shipped:null}).products[0].orders[base.due],100));
test('opening previews only, and requires explicit destination',async()=>{
 const s=setup();await s.open();assert.equal(s.element('p-order').hidden,false);
 assert.equal(s.element('p-order-dest').value,'');assert.match(s.element('p-order-info').textContent,/70 EA/);
 assert.equal(s.state.plans.length,0);await s.build();assert.equal(s.reads.length,1);
 assert.match(s.element('p-order-status').textContent,/먼저 골라/);assert.equal(s.writes.length,0);
});
test('build re-reads latest quantities and resets existing plan ID',async()=>{
 const s=setup();await s.open();s.state.row.shipped=45;s.choose('CAC');await s.build();
 assert.equal(s.reads.length,2);assert.equal(s.state.plans.length,1);
 const plan=s.state.plans[0];assert.equal(plan.lastExtract.products[0].orders[base.due],55);
 assert.equal(plan.dest,'CAC');assert.equal(plan.planDocId,null);assert.equal(s.element('p-order').hidden,true);
 assert.equal(s.writes.length,0);
});
test('order completed since preview cannot produce a plan',async()=>{
 const s=setup();await s.open();s.state.row.status='출하완료';s.choose('CAN');await s.build();
 assert.equal(s.state.plans.length,0);assert.match(s.element('p-order-status').textContent,/진행 중/);
 assert.equal(s.element('p-order-build').disabled,false);
});
test('read failures preserve the existing plan',async()=>{
 const s=setup();await s.open();vm.runInContext('lastExtract={file:"existing"}',s.context);
 s.state.error={message:'network'};s.choose('CAN');await s.build();
 assert.equal(s.state.plans.length,0);assert.equal(vm.runInContext('lastExtract.file',s.context),'existing');
 assert.match(s.element('p-order-status').textContent,/불러오지 못/);
});
test('read-only and worker accounts cannot open or read an order',async()=>{
 for(const field of ['allowed','worker']){const s=setup();s.state[field]=field==='worker';
 await assert.rejects(s.open(),/권한/);assert.equal(s.reads.length,0)}
});
test('lost permission at build blocks the new plan',async()=>{
 const s=setup();await s.open();s.state.allowed=false;s.choose('CAN');await s.build();
 assert.equal(s.reads.length,1);assert.equal(s.state.plans.length,0);assert.match(s.element('p-order-status').textContent,/권한/);
});
test('declining replacement preserves current plan and does not re-read',async()=>{
 const s=setup();await s.open();vm.runInContext('lastExtract={file:"existing"}',s.context);
 s.state.confirm=false;s.choose('CAN');await s.build();assert.equal(s.reads.length,1);
 assert.equal(vm.runInContext('lastExtract.file',s.context),'existing');assert.equal(s.state.plans.length,0);
});
test('repeated clicks produce one build',async()=>{
 const s=setup();await s.open();s.choose('CAN');let release;
 s.state.defer=new Promise(r=>release=r);const first=s.build();await s.build();
 assert.equal(s.reads.length,2);release();await first;assert.equal(s.state.plans.length,1);
});
test('cancelled preview cannot build a plan',async()=>{
 const s=setup();await s.open();s.element('p-order-cancel').onclick();s.choose('CAN');await s.build();
 assert.equal(s.state.plans.length,0);assert.equal(s.element('p-order').hidden,true);
});
test('CAN and CAC retain their established carton/pallet rules',()=>{
 const s=setup(), products=s.input({...base,qty:101,shipped:0}).products;
 for(const [dest,capacity] of [['CAN',18],['CAC',28]]){
 const r=vm.runInContext(`plan(${JSON.stringify(products)},{'TEST-A':10},PDEST.${dest})`,s.context);
 assert.equal(r.items[0].ship[base.due],11);assert.equal(r.P,capacity);
 assert.equal(r.out[0].pallets[0].parts[0].ea,110);
 }
});
test('missing packing guide remains a visible planning exception',()=>{
 const s=setup(),r=vm.runInContext(`plan(${JSON.stringify(s.input(base).products)},{},PDEST.CAN)`,s.context);
 assert.equal(r.missing[0],'TEST-A');assert.equal(r.items.length,0);
});

test('CSV reads UTF-8, BOM and Korean Windows CP949 without garbling',async()=>{
 const s=setup(),expected='품번,수량\r\nTEST-A,70';
 const variants=[new TextEncoder().encode(expected),new TextEncoder().encode('\ufeff'+expected),
  Uint8Array.from([0xc7,0xb0,0xb9,0xf8,0x2c,0xbc,0xf6,0xb7,0xae,0x0d,0x0a,...Buffer.from('TEST-A,70')])];
 for(const bytes of variants)assert.equal(await s.context.fileToText({name:'order.CSV',arrayBuffer:async()=>bytes.buffer}),expected);
});
test('CSV rejects broken byte sequences',async()=>{
 const s=setup(); // Extended CP949 is checked in Chrome; Node ICU differs from the browser decoder.

 await assert.rejects(s.context.fileToText({name:'bad.csv',arrayBuffer:async()=>Uint8Array.from([0xff]).buffer}));
});
test('Excel workbooks retain the XLSX reader path',async()=>{
 const s=setup();let called=false;
 s.context.XLSX=s.context.window.XLSX={read:()=>{called=true;return {SheetNames:['시험'],Sheets:{시험:{}}}},utils:{sheet_to_csv:()=> 'TEST-A,70'}};
 assert.equal(await s.context.fileToText({name:'order.xlsx',arrayBuffer:async()=>new ArrayBuffer(0)}),'### 시트: 시험\nTEST-A,70');assert.equal(called,true);
});
