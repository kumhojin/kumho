/* API 키 화면: 로그인한 계정의 AI용 API 키 만들기 · 보기 · 취소
   키는 이 계정에 묶여서, 이 계정 권한 그대로만 쓸 수 있음 (ai-api 함수). 설명: AI_API.md */
(function(){
  const API_URL='https://qnkugmphzkfkrsgewutl.supabase.co/functions/v1/ai-api';
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const when=t=>t?new Date(t).toLocaleString('ko-KR',{year:'2-digit',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
  const sb=()=>window.kumhoSB&&window.kumhoSB();

  const box=document.createElement('div');
  box.className='endday'; box.id='apibox'; box.hidden=true;
  box.setAttribute('role','dialog'); box.setAttribute('aria-modal','true'); box.setAttribute('aria-labelledby','api-t');
  box.innerHTML=`<div class="box" style="width:min(560px,100%)"><h3 id="api-t" style="margin:0">AI용 API 키</h3>
    <p style="margin:0;font-size:13px">내 PC의 AI(LM Studio · Claude Code · Codex 등)가 이 사이트 자료를 읽고 넣을 때 쓰는 키입니다.
    키는 <b>이 계정</b>에 묶여서, 이 계정이 할 수 있는 일만 할 수 있고 변경 기록에도 이 계정 이름으로 남습니다.</p>
    <form id="api-form" class="row" style="gap:8px;align-items:end"><label for="api-name" style="flex:1">키 이름 (어디에 쓰는지)<input id="api-name" maxlength="40" placeholder="예: 내 PC LM Studio" required></label><button type="submit" id="api-make">키 만들기</button></form>
    <div id="api-new" hidden style="border:1px solid var(--line,#ccc);border-radius:6px;padding:10px;display:grid;gap:6px">
      <b>새 키 — 지금 한 번만 보입니다. 복사해서 AI 설정에 넣으세요.</b>
      <code id="api-key" style="word-break:break-all;user-select:all"></code>
      <div class="row" style="gap:8px"><button type="button" id="api-copy">복사</button><span style="font-size:12px">주소: <code>${API_URL}</code></span></div></div>
    <div class="status" id="api-status" role="alert"></div>
    <div id="api-list" style="display:grid;gap:6px;font-size:13px"></div>
    <p style="margin:0;font-size:12px">키가 새어 나갔으면 바로 <b>취소</b>하세요. 취소하면 즉시 막힙니다.</p>
    <div class="row"><button type="button" class="ghost" id="api-close">닫기</button></div></div>`;
  document.body.appendChild(box);
  const $=id=>document.getElementById(id), st=$('api-status');

  async function load(){
    const c=sb(); if(!c) return;
    const {data:{session}}=await c.auth.getSession(); if(!session){$('api-list').textContent='로그인이 필요합니다.';return}
    const {data,error}=await c.from('api_keys').select('id,name,prefix,created_at,last_used_at,revoked_at').eq('user_id',session.user.id).order('created_at',{ascending:false});
    if(error){$('api-list').textContent='키 목록을 불러오지 못했습니다: '+error.message;return}
    if(!data.length){$('api-list').textContent='아직 만든 키가 없습니다.';return}
    $('api-list').innerHTML=data.map(k=>`<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line,#ddd);padding:4px 0${k.revoked_at?';opacity:.5':''}">
      <span><b>${esc(k.name)}</b> <code>${esc(k.prefix)}…</code><br><span style="font-size:12px">만듦 ${when(k.created_at)} · 마지막 사용 ${when(k.last_used_at)}${k.revoked_at?' · 취소됨 '+when(k.revoked_at):''}</span></span>
      ${k.revoked_at?'':`<button type="button" class="ghost" data-revoke="${esc(k.id)}">취소</button>`}</div>`).join('');
  }
  $('api-list').addEventListener('click',async e=>{const id=e.target&&e.target.dataset&&e.target.dataset.revoke; if(!id) return;
    if(!confirmRevoke(e.target)) return;
    const {error}=await sb().rpc('api_key_revoke',{p_id:id}); st.textContent=error?'취소하지 못했습니다: '+error.message:'키를 취소했습니다.'; load()});
  // 확인창(alert/confirm) 대신 버튼을 두 번 누르게 함
  function confirmRevoke(b){if(b.dataset.sure){return true} b.dataset.sure='1'; b.textContent='정말 취소?'; setTimeout(()=>{if(b.isConnected){delete b.dataset.sure; b.textContent='취소'}},4000); return false}

  $('api-form').addEventListener('submit',async e=>{e.preventDefault(); const name=$('api-name').value.trim(); if(!name) return;
    $('api-make').disabled=true; st.textContent='';
    try{const {data,error}=await sb().rpc('api_key_create',{p_name:name}); if(error) throw error;
      $('api-key').textContent=data; $('api-new').hidden=false; $('api-name').value=''; load()}
    catch(err){st.textContent='키를 만들지 못했습니다: '+(err.message||err)}
    finally{$('api-make').disabled=false}});
  $('api-copy').onclick=async()=>{try{await navigator.clipboard.writeText($('api-key').textContent); st.textContent='복사했습니다.'}catch(e){st.textContent='복사하지 못했습니다. 키를 직접 선택해서 복사하세요.'}};
  $('api-close').onclick=()=>{box.hidden=true; $('api-new').hidden=true; $('api-key').textContent=''};
  box.addEventListener('keydown',e=>{if(e.key==='Escape') $('api-close').click()});

  // 머리글의 '비밀번호' 버튼 옆에 'API 키' 버튼 추가
  const pw=$('pw-open');
  if(pw){const b=document.createElement('button'); b.type='button'; b.id='api-open'; b.textContent='API 키';
    b.onclick=()=>{st.textContent=''; $('api-new').hidden=true; box.hidden=false; load(); $('api-name').focus()};
    pw.insertAdjacentElement('beforebegin',b); pw.insertAdjacentText('beforebegin',' ')}
})();
