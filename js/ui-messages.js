/* 금호정공 사내 업무 시스템 · 업무개선팀과 대화
   로그인 화면 오른쪽에서 누구나 메시지를 보냄 (team_message_send 함수) → 관리자만 '관리 › 업무개선팀 메시지' 탭에서 읽고 처리.
   보낸 사람은 답을 못 보므로, 처리 메모는 관리자 기록용. DB: sql/team_messages.sql */
(function(){
  const $=id=>document.getElementById(id);
  const SB=()=>window.kumhoSB&&window.kumhoSB();
  const errMsg=e=>{const m=String(e&&e.message||e||''); return /fetch|network/i.test(m)?'인터넷 연결을 확인해 주세요.':/permission|policy|row-level/i.test(m)?'권한이 없습니다.':m};
  const isAdmin=()=>typeof me!=='undefined'&&me&&me.role==='admin';

  // ---------- 로그인 화면: 보내기 ----------
  const form=$('tmform');
  if(form){
    const st=$('tm-status'), btn=$('tm-send');
    form.addEventListener('submit',async e=>{e.preventDefault(); st.className='status'; st.textContent='';
      const name=$('tm-name').value.trim(), body=$('tm-body').value.trim();
      if(!name){st.textContent='이름을 적어 주세요.'; st.className='status bad'; $('tm-name').focus(); return}
      if(body.length<2){st.textContent='내용을 적어 주세요.'; st.className='status bad'; $('tm-body').focus(); return}
      try{const last=+localStorage.getItem('tmLast')||0; if(Date.now()-last<20000){st.textContent='방금 보냈습니다. 잠시 뒤에 다시 보내 주세요.'; st.className='status bad'; return}}catch(x){}
      const sb=SB(); if(!sb){st.textContent='서버에 연결하지 못했습니다. 잠시 뒤에 다시 해 주세요.'; st.className='status bad'; return}
      const kind=(form.querySelector('input[name="tm-kind"]:checked')||{}).value||'';
      btn.disabled=true; st.textContent='보내는 중…';
      try{const r=await sb.rpc('team_message_send',{p_name:name,p_dept:$('tm-dept').value,p_kind:kind,p_contact:'',p_body:body,p_trap:$('tm-trap').value});
        if(r.error) throw r.error;
        try{localStorage.setItem('tmLast',String(Date.now()))}catch(x){}
        $('tm-body').value=''; st.textContent='보냈습니다. 업무개선팀이 확인하고 연락드릴게요.'; st.className='status good'}
      catch(x){st.textContent='보내지 못했습니다: '+errMsg(x); st.className='status bad'}
      finally{btn.disabled=false}});
  }

  // ---------- 관리자: 메시지 보기 · 처리 ----------
  const STATES=['새 메시지','처리 중','끝남'];
  let filter='새 메시지', rows=[], loading=false;
  const fmt=t=>{try{return new Date(t).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}catch(e){return t}};
  function drawFilter(){const box=$('msg-filter'); box.replaceChildren();
    [...STATES,'전체'].forEach(s=>{const n=s==='전체'?rows.length:rows.filter(r=>r.status===s).length;
      const b=document.createElement('button'); b.type='button'; b.setAttribute('role','tab'); b.setAttribute('aria-selected',filter===s);
      b.textContent=`${s} ${n}`; b.onclick=()=>{filter=s; drawFilter(); drawList()}; box.append(b)})}
  function drawList(){const ul=$('msg-list'); ul.replaceChildren();
    const list=rows.filter(r=>filter==='전체'||r.status===filter);
    if(!list.length){const li=document.createElement('li'); li.className='msgempty'; li.textContent=filter==='새 메시지'?'새 메시지가 없습니다.':'메시지가 없습니다.'; ul.append(li); return}
    list.forEach(r=>{const li=document.createElement('li'); li.className='msgitem'; li.dataset.s=r.status;
      const top=document.createElement('div'); top.className='msgtop';
      const who=document.createElement('b'); who.textContent=r.name+(r.dept?` · ${r.dept}`:'');
      const kind=document.createElement('span'); kind.className='pill'; kind.textContent=r.kind||'기타';
      const when=document.createElement('time'); when.dateTime=r.created_at; when.textContent=fmt(r.created_at);
      top.append(who,kind,when);
      const body=document.createElement('p'); body.className='msgbody'; body.textContent=r.body;
      const meta=document.createElement('div'); meta.className='msgmeta';
      meta.textContent=[r.contact?`연락처 ${r.contact}`:'',r.sender_uid?'로그인한 계정에서 보냄':'',r.handled_by?`${r.status} (${r.handled_by}, ${fmt(r.handled_at)})`:''].filter(Boolean).join(' · ');meta.hidden=!meta.textContent;
      const memo=document.createElement('textarea'); memo.rows=2; memo.maxLength=1000; memo.placeholder='처리 메모 (관리자만 봄)'; memo.value=r.memo||''; memo.setAttribute('aria-label',`${r.name} 메시지 처리 메모`);
      const row=document.createElement('div'); row.className='row';
      STATES.forEach(s=>{const b=document.createElement('button'); b.type='button'; b.textContent=s==='새 메시지'?'새 메시지로':s;
        if(s===r.status){b.className='ghost'; b.disabled=true} else if(s!=='끝남') b.className='ghost';
        b.onclick=()=>save(r,s,memo.value,b); row.append(b)});
      const sv=document.createElement('button'); sv.type='button'; sv.className='ghost'; sv.textContent='메모 저장'; sv.onclick=()=>save(r,r.status,memo.value,sv); row.append(sv);
      li.append(top,body,meta,memo,row); ul.append(li)})}
  async function save(r,status,memo,btn){const sb=SB(), st=$('msg-status'); btn.disabled=true;
    try{const u=await sb.from('team_messages').update({status,memo:memo.trim()||null,handled_by:me.user,handled_at:new Date().toISOString()}).eq('id',r.id).select().single();
      if(u.error) throw u.error; Object.assign(r,u.data); st.textContent=''; drawFilter(); drawList(); msgBadges()}
    catch(e){st.textContent='저장하지 못했습니다: '+errMsg(e); st.className='status bad'; btn.disabled=false}}
  async function load(){if(!isAdmin()||loading) return; loading=true; const st=$('msg-status');
    try{const r=await SB().from('team_messages').select('*').order('created_at',{ascending:false}).limit(500); if(r.error) throw r.error;
      rows=r.data||[]; st.textContent=''; st.className='status'; $('msg-count').textContent=`${rows.length}건`}
    catch(e){st.textContent='불러오지 못했습니다: '+errMsg(e); st.className='status bad'}
    finally{loading=false}}
  window.msgsOpen=async function(){await load(); drawFilter(); drawList(); msgBadges()};
  // 새 메시지 수: 관리 메뉴 · 관리 묶음 · 메시지 탭에 배지 (관리자만)
  let newN=0;
  async function countNew(){if(!isAdmin()) return 0;
    try{const r=await SB().from('team_messages').select('id',{count:'exact',head:true}).eq('status','새 메시지'); newN=r.error?0:(r.count||0)}catch(e){newN=0}
    return newN}
  function badge(el,n){if(!el) return; let b=el.querySelector('.nbadge'); if(!b){b=document.createElement('span'); b.className='nbadge'; el.append(b)}
    b.textContent=n>99?'99+':String(n); b.hidden=!n; b.setAttribute('aria-label',`새 메시지 ${n}건`)}
  window.msgBadges=function(){const n=rows.length?rows.filter(r=>r.status==='새 메시지').length:newN; newN=n;
    document.querySelectorAll('.sitem[data-m="admin"]').forEach(b=>badge(b,n));
    const g=[...document.querySelectorAll('.sg')].find(w=>typeof ITEM!=='undefined'&&w.dataset.g===ITEM.admin.g); if(g) badge(g.querySelector('.sgroup'),n);
    badge(document.querySelector('#scrtabs button[data-k="msgs"]'),n)};
  // 로그인할 때(auth.js가 부름)와 5분마다 새 메시지 수 확인. 메시지 탭을 보고 있으면 목록도 새로
  window.msgTick=async function(){if(!isAdmin()) return;
    if(typeof curTab!=='undefined'&&curTab==='msgs'){await window.msgsOpen(); return}
    rows=[]; await countNew(); msgBadges()};
  setInterval(()=>{if(!document.hidden) window.msgTick()},300000);
})();
