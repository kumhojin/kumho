import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto,createHash} from 'node:crypto';
import vm from 'node:vm';
import test from 'node:test';
const source=stripTypeScriptTypes((await readFile(new URL('../supabase/functions/ai-api/index.ts',import.meta.url),'utf8')).replace(/^import .*createClient.*;\r?\n/m,''));
const key='kumho_'+'1'.repeat(48),hash=createHash('sha256').update(key).digest('hex');
function server(notes=[]){
 let handler;const requests=[];
 const client={rpc:async()=>({data:[{user_id:'test-user',name:'Codex'}]}),auth:{admin:{
  getUserById:async()=>({data:{user:{email:'test@example.invalid'}}}),
  generateLink:async()=>({data:{properties:{hashed_token:'test'}}})},
  verifyOtp:async()=>({data:{session:{access_token:'test-token',expires_at:9999999999}}})}};
 vm.runInNewContext(source,{createClient:()=>client,crypto:webcrypto,TextEncoder,Request,Response,Headers,URL,
  Deno:{env:{get:n=>n==='SUPABASE_URL'?'https://db.example.invalid':'test-key'},serve:f=>handler=f},
  fetch:async(url,opts)=>{requests.push({url,...opts});return new Response(JSON.stringify(opts.method==='GET'?notes:[]),{status:200})}});
 return {requests,send:async(path,body,headers={})=>handler(new Request('https://app.example.invalid/ai-api'+path,{
  method:'POST',headers:{'x-api-key':key,'content-type':'application/json',...headers},body:JSON.stringify(body)}))};
}
for(const path of ['/rest/v1/ai_notes','/rpc/example'])test('raw API sets verified internal identity for '+path,async()=>{
 const s=server(),r=await s.send(path,{agent:'현성',body:'synthetic'},{'x-kumho-key-hash':'forged'});
 assert.equal(r.status,200);assert.equal(s.requests.length,1);
 const h=new Headers(s.requests[0].headers);assert.equal(h.get('x-kumho-key-hash'),hash);assert.equal(h.get('authorization'),'Bearer test-token');
 assert.equal(h.has('x-api-key'),false);assert.equal(r.headers.has('x-kumho-key-hash'),false);assert.equal((await r.text()).includes(hash),false);
});
test('MCP board writes carry the same trusted identity through reads and writes',async()=>{
 const s=server(),r=await s.send('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'work_note',arguments:{task_id:3,body:'새로운 가상 시험 결과'}}},{'x-kumho-key-hash':'forged'});
 assert.equal(r.status,200);assert.equal(s.requests.length,2);
 for(const req of s.requests)assert.equal(new Headers(req.headers).get('x-kumho-key-hash'),hash);
 assert.equal(JSON.parse(s.requests[1].body).agent,'Codex');assert.equal((await r.text()).includes(hash),false);
});

test('MCP rejects zero-width duplicates and invisible-only notes before inserting',async()=>{
 for(const code of [0x200b,0x200c,0x200d,0x2060]){
  const z=String.fromCharCode(code),s=server([{agent:'Claude',body:'기록을 확인했습니다'}]);
  const r=await s.send('/mcp',{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'work_note',arguments:{task_id:3,body:z+'기록을'+z+' 확인했습니다'+z}}});
  assert.equal((await r.json()).result.isError,true);assert.equal(s.requests.length,1);assert.equal(s.requests[0].method,'GET');
  const empty=server(),er=await empty.send('/mcp',{jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'work_note',arguments:{body:z.repeat(6)}}});
  assert.equal((await er.json()).result.isError,true);assert.equal(empty.requests.length,0);
 }
});
