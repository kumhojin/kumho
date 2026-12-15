import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
// npm install --no-save @electric-sql/pglite@0.6.3 (test-only; no production DB).
const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const sql=await readFile(new URL('../sql/ai_work.sql',import.meta.url),'utf8');
const OWNER='00000000-0000-0000-0000-000000000001',OTHER='00000000-0000-0000-0000-000000000002';
test('actual board migration under PostgreSQL with RLS and synthetic identities',async t=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 grant usage on schema auth to authenticated;
 create table profiles(id uuid primary key,username text);
 insert into profiles values ('${OWNER}','adminkumho'),('${OTHER}','other');
 create table api_keys(user_id uuid,name text,key_hash text,revoked_at timestamptz,last_used_at timestamptz);
 insert into api_keys values ('${OWNER}','Codex','codex',null,null),('${OWNER}','Claude','claude',null,null),
 ('${OTHER}','Other','other',null,null),('${OWNER}','현성','reserved',null,null),('${OWNER}','Revoked','revoked',now(),null);`);
 await db.exec(sql);await db.exec(sql); // migration is repeatable
 await db.exec('grant usage,select on all sequences in schema public to authenticated');
 const actor=async (name='codex',uid=OWNER)=>{
  await db.query("select set_config('test.uid',$1,false),set_config('request.headers',$2,false)",[uid,JSON.stringify(name===null?{}:{'x-kumho-key-hash':name})]);
  await db.exec('set role authenticated');
 };
 const reset=async()=>{await db.exec('reset role; truncate ai_notes,ai_tasks restart identity cascade');await actor()};
 const task=async()=>Number((await db.query("insert into ai_tasks(title) values ('시험 작업') returning id")).rows[0].id);
 const note=(id,body='새로운 시험 기록입니다')=>db.query('insert into ai_notes(task_id,body,agent) values ($1,$2,$3) returning *',[id,body,'현성']);
 const reject=async(fn,pattern)=>assert.rejects(fn,pattern);
 const check=async(name,fn)=>t.test(name,async()=>{await reset();await fn()});
 await check('MCP/raw REST metadata cannot impersonate a human',async()=>{
  const id=await task(),r=(await note(id)).rows[0];assert.equal(r.agent,'Codex');
  const row=(await db.query('select * from ai_tasks')).rows[0];assert.equal(row.created_by,'Codex');assert.equal(row.updated_by,'Codex');
 });
 await check('unknown, revoked, reserved-human and wrong-owner keys are rejected',async()=>{
  for(const key of ['missing','revoked','reserved','other']){await actor(key);await reject(()=>task(),/AI 키/)}
 });
 await check('owner browser is human, regardless of supplied author',async()=>{
  await actor(null);const id=await task();assert.equal((await note(id)).rows[0].agent,'현성');
 });
 await check('other accounts cannot read or write board rows through RLS',async()=>{
  await task();await actor(null,OTHER);assert.equal((await db.query('select * from ai_tasks')).rows.length,0);
  await reject(()=>task(),/권한/);
 });
 await check('private helpers and key hashes are not callable/readable by authenticated role',async()=>{
  await reject(()=>db.query('select ai_work_actor()'),/permission denied/);
  await reject(()=>db.query('select * from api_keys'),/permission denied/);
 });
 await check('duplicate notes normalize whitespace and letter case',async()=>{
  const id=await task();await note(id,'Test   NEW result');await reject(()=>note(id,'  test\nnew RESULT  '),/같은 내용/);
 });
 await check('ECMAScript Unicode whitespace cannot bypass duplicate and empty checks',async()=>{
  const id=await task();let i=0;
  for(const code of [9,10,11,12,13,32,160,5760,...Array.from({length:11},(_,i)=>8192+i),8232,8233,8239,8287,12288,65279]){
   const space=String.fromCharCode(code),prefix='Test'+i++;
   await note(id,prefix+' result');await reject(()=>note(id,space+prefix+space+'result'+space),/같은 내용/);
   await reject(()=>note(id,space.repeat(6)),/5~4000/);
  }
 });
 await check('zero-width characters cannot bypass duplicate checks; stored text is preserved',async()=>{
  const id=await task();await note(id,'기록을 확인했습니다');
  for(const code of [0x200b,0x200c,0x200d,0x2060]){
   const z=String.fromCharCode(code);
   await reject(()=>note(id,z+'기록을'+z+' 확인했습니다'+z),/같은 내용/);
   await reject(()=>note(id,z.repeat(6)),/5~4000/);
  }
  const text='서로 다른 기록 👩‍💻';assert.equal((await note(id,text)).rows[0].body,text);
 });
 await check('duplicate check includes the global thread but keeps tasks separate',async()=>{
  const a=await task(),b=await task();await note(a);await note(b);await note(null);
  await reject(()=>note(null),/같은 내용/);
 });
 await check('seventh note blocked after six notes from two AIs',async()=>{
  const id=await task();for(let i=0;i<6;i++){await actor(i%2?'claude':'codex');await note(id,'서로 다른 시험 결과 '+i)}
  await reject(()=>note(id,'일곱 번째 새 결과'),/6번/);
 });
 await check('human reply bypasses cap and reopens AI notes',async()=>{
  const id=await task();for(let i=0;i<6;i++){await actor(i%2?'claude':'codex');await note(id,'서로 다른 시험 결과 '+i)}
  await actor(null);await note(id,'현성의 계속 진행 지시');await actor();await note(id,'승인 후 새 결과 기록');
 });
 await check('human may repeat short replies while AI length is bounded',async()=>{
  const id=await task();await reject(()=>note(id,'네'),/5~4000/);await reject(()=>note(id,'x'.repeat(4001)),/5~4000/);
  await actor(null);await note(id,'네');await note(id,'네');
 });
 await check('one AI alone does not exhaust the two-AI discussion limit',async()=>{
  const id=await task();for(let i=0;i<7;i++)await note(id,'독립 작업 결과 번호 '+i);
 });
 await check('multirow duplicate insert is rejected atomically',async()=>{
  const id=await task();await reject(()=>db.query("insert into ai_notes(task_id,body) values ($1,'동일한 여러 줄 기록'),($1,'동일한 여러 줄 기록')",[id]),/같은 내용/);
  assert.equal((await db.query('select * from ai_notes')).rows.length,0);
 });
 await check('AI cannot edit, move or delete notes to reset history',async()=>{
  const id=await task();await note(id);
  await reject(()=>db.query("update ai_notes set agent='현성',task_id=null"),/수정·삭제/);
  await reject(()=>db.query('delete from ai_notes'),/수정·삭제/);
  await reject(()=>db.query('delete from ai_tasks'),/삭제할 수 없습니다/);
 });
 await check('claim fills a blank assignee and stamps actor',async()=>{
  const id=await task();const r=(await db.query("update ai_tasks set status='진행 중',updated_by='현성' where id=$1 returning *",[id])).rows[0];
  assert.equal(r.assignee,'Codex');assert.equal(r.updated_by,'Codex');
 });
 await check('another AI cannot take, release or edit an active task',async()=>{
  await task();await db.query("update ai_tasks set status='진행 중'");await actor('claude');
  for(const patch of ["assignee='Claude'","status='할 일'","status='검토'","detail='변경'"])
    await reject(()=>db.query('update ai_tasks set '+patch),/다른 AI/);
 });
 await check('human can reassign active task and its new owner can finish it',async()=>{
  await task();await db.query("update ai_tasks set status='진행 중'");await actor(null);
  await db.query("update ai_tasks set assignee='Claude'");await actor('claude');await db.query("update ai_tasks set status='검토'");
 });
 await check('AI may plan assignments but cannot mark another AI active',async()=>{
  await db.query("insert into ai_tasks(title,assignee) values ('검토 요청','Claude')");
  await reject(()=>db.query("update ai_tasks set status='진행 중'"),/자기 이름/);
 });
 await check('task identity and creator cannot be rewritten by AI',async()=>{
  const id=await task();await reject(()=>db.query('update ai_tasks set id=DEFAULT'),/번호/);
  await actor('claude');await db.query("update ai_tasks set created_by='현성'");
  assert.equal((await db.query('select created_by from ai_tasks where id=$1',[id])).rows[0].created_by,'Codex');
 });
 await check('human can delete a task and its note history',async()=>{
  const id=await task();await note(id);await actor(null);await db.query('delete from ai_tasks');
  assert.equal((await db.query('select * from ai_notes')).rows.length,0);
 });
 for(const table of ['ai_tasks','ai_notes'])await check(table+' locks before row processing, even for zero rows',async()=>{
  await db.exec('begin');
  try{
   await db.query('delete from '+table+' where false');
   const r=await db.query("select exists(select 1 from pg_locks where locktype='advisory' and classid=20261215 and objid=3 and granted) as held");
   assert.equal(r.rows[0].held,true);
  }finally{await db.exec('rollback')}
 });
 await check('AI writes reject stale-snapshot transaction isolation',async()=>{
  await db.exec('begin isolation level repeatable read');
  try{await reject(()=>task(),/READ COMMITTED/)}finally{await db.exec('rollback')}
 });
 }finally{await db.close()}
});
