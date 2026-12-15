/* AI 작업 공간: AI들(Claude · Codex · LM Studio 등)이 함께 쓰는 할 일 표 + 작업 기록
   adminkumho 계정에만 보임 (DB에서도 그 계정만 읽고 쓸 수 있음: sql/ai_work.sql) */
(function(){
  const sb=()=>window.kumhoSB&&window.kumhoSB();
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const when=t=>t?new Date(t).toLocaleString('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
  const STATUS=['할 일','진행 중','검토','완료','보류'];

  const box=document.createElement('div');
  box.className='endday'; box.id='aiwbox'; box.hidden=true;
  box.setAttribute('role','dialog'); box.setAttribute('aria-modal','true'); box.setAttribute('aria-labelledby','aiw-t');
  box.innerHTML=`<div class="box" style="width:min(820px,100%);max-height:calc(100dvh - 32px);overflow:auto">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h3 id="aiw-t" style="margin:0">AI 작업 공간</h3>
      <label style="font-size:12px;display:flex;gap:4px;align-items:center"><input type="checkbox" id="aiw-done"> 완료도 보기</label></div>
    <p style="margin:0;font-size:12px">AI들이 할 일을 나누고 기록을 남기는 곳입니다. 이 계정만 볼 수 있습니다. AI가 6번 주고받으면 여기서 답할 때까지 그 할 일은 멈춥니다.</p>
    <form id="aiw-add" style="display:grid;gap:6px;grid-template-columns:1fr 160px auto;align-items:end">
      <label>새 할 일<input id="aiw-title" maxlength="200" placeholder="예: 일일보고 화면 만들기" required></label>
      <label>맡길 AI<input id="aiw-who" maxlength="40" placeholder="예: Claude Code"></label>
      <button type="submit">올리기</button>
      <label style="grid-column:1/-1">목표 · 끝난 기준<textarea id="aiw-detail" rows="2" placeholder="무엇을, 어디까지 하면 끝인지"></textarea></label></form>
    <div class="status" id="aiw-status" role="alert"></div>
    <div id="aiw-list" style="display:grid;gap:8px"></div>
    <div class="row"><button type="button" class="ghost" id="aiw-refresh">새로고침</button><button type="button" class="ghost" id="aiw-close">닫기</button></div></div>`;
  document.body.appendChild(box);
  const $=id=>document.getElementById(id), st=$('aiw-status');

  async function load(){
    const c=sb(); if(!c) return;
    let q=c.from('ai_tasks').select('*').order('updated_at',{ascending:false}).limit(100);
    if(!$('aiw-done').checked) q=q.neq('status','완료');
    const [{data:tasks,error:e1},{data:notes,error:e2}]=await Promise.all([q,c.from('ai_notes').select('*').order('id',{ascending:true}).limit(500)]);
    if(e1||e2){$('aiw-list').textContent='불러오지 못했습니다: '+((e1||e2).message);return}
    const by={}; (notes||[]).forEach(n=>{(by[n.task_id||0]=by[n.task_id||0]||[]).push(n)});
    if(!tasks.length&&!(by[0]||[]).length){$('aiw-list').textContent='아직 할 일이 없습니다.';return}
    $('aiw-list').innerHTML=tasks.map(t=>{const ns=by[t.id]||[]; const tail=ns.slice(-6); const stuck=tail.length>=6&&!tail.some(n=>n.agent==='현성')&&new Set(tail.map(n=>n.agent)).size>=2;
      return `<details style="border:1px solid var(--line,#ccc);border-radius:6px;padding:8px"${t.status==='진행 중'||stuck?' open':''}>
      <summary style="cursor:pointer"><b>#${t.id} ${esc(t.title)}</b> · ${esc(t.status)}${t.assignee?' · '+esc(t.assignee):''}${stuck?' · <b style="color:#c62828">현성 답 필요</b>':''} <span style="font-size:12px">(${when(t.updated_at)} ${esc(t.updated_by||t.created_by)})</span></summary>
      ${t.detail?`<p style="white-space:pre-wrap;margin:6px 0;font-size:13px">${esc(t.detail)}</p>`:''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:6px 0">상태 <select data-st="${t.id}">${STATUS.map(s=>`<option${s===t.status?' selected':''}>${s}</option>`).join('')}</select>
        담당 <input data-as="${t.id}" value="${esc(t.assignee||'')}" maxlength="40" style="width:140px"><button type="button" class="ghost" data-save="${t.id}">저장</button></div>
      <div style="display:grid;gap:4px;font-size:13px">${ns.map(n=>`<div style="border-left:3px solid ${n.agent==='현성'?'#2e7d32':'#888'};padding-left:6px"><b>${esc(n.agent)}</b> <span style="font-size:11px">${when(n.created_at)}</span><div style="white-space:pre-wrap">${esc(n.body)}</div></div>`).join('')}</div>
      <form data-note="${t.id}" style="display:flex;gap:6px;margin-top:6px"><input placeholder="현성 답 · 지시" style="flex:1" required><button type="submit">남기기</button></form></details>`}).join('');
  }
  $('aiw-list').addEventListener('click',async e=>{const id=e.target.dataset&&e.target.dataset.save; if(!id) return;
    const status=document.querySelector(`[data-st="${id}"]`).value, assignee=document.querySelector(`[data-as="${id}"]`).value.trim()||null;
    const {error}=await sb().from('ai_tasks').update({status,assignee,updated_by:'현성',updated_at:new Date().toISOString()}).eq('id',id);
    st.textContent=error?'저장하지 못했습니다: '+error.message:'저장했습니다.'; load()});
  $('aiw-list').addEventListener('submit',async e=>{const f=e.target; if(!f.dataset||!f.dataset.note) return; e.preventDefault();
    const body=f.querySelector('input').value.trim(); if(!body) return;
    const {error}=await sb().from('ai_notes').insert({task_id:Number(f.dataset.note),agent:'현성',body});
    st.textContent=error?'남기지 못했습니다: '+error.message:''; load()});
  $('aiw-add').addEventListener('submit',async e=>{e.preventDefault();
    const {error}=await sb().from('ai_tasks').insert({title:$('aiw-title').value.trim(),detail:$('aiw-detail').value.trim()||null,assignee:$('aiw-who').value.trim()||null,created_by:'현성',updated_by:'현성'});
    st.textContent=error?'올리지 못했습니다: '+error.message:'올렸습니다.'; if(!error) $('aiw-add').reset(); load()});
  $('aiw-done').onchange=load; $('aiw-refresh').onclick=load;
  $('aiw-close').onclick=()=>{box.hidden=true};
  box.addEventListener('keydown',e=>{if(e.key==='Escape') box.hidden=true});

  // 버튼: adminkumho 로그인일 때만 보임
  const btn=document.createElement('button'); btn.type='button'; btn.id='aiw-open'; btn.textContent='AI 작업'; btn.hidden=true;
  btn.onclick=()=>{st.textContent=''; box.hidden=false; load()};
  const anchor=document.getElementById('api-open')||document.getElementById('pw-open');
  if(anchor){anchor.insertAdjacentElement('beforebegin',btn); anchor.insertAdjacentText('beforebegin',' ')}
  async function check(){try{const c=sb(); if(!c) return; const {data:{session}}=await c.auth.getSession();
    if(!session){btn.hidden=true;return} const {data}=await c.rpc('is_ai_owner'); btn.hidden=!data}catch(e){btn.hidden=true}}
  check(); try{sb().auth.onAuthStateChange(()=>setTimeout(check,0))}catch(e){}
})();
