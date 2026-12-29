/* 금호정공 사내 업무 시스템 · 경비 청구
   법인카드 · 개인 결제 → 영수증 사진 → 결재선 순서대로 승인 (조직도: 팀장 → 담당 임원 → 대표이사, 본인 단계는 건너뜀) → 경영지원팀 처리.
   넣기 · 결재 · 처리는 함수로만 (expense_submit · expense_decide · expense_process). 영수증은 비공개 저장소 receipts/<계정>/... */
(function(){
  const $=id=>document.getElementById(id);
  const SB=()=>window.kumhoSB&&window.kumhoSB();
  const N=v=>v==null||v===''||isNaN(v)?'':Number(v).toLocaleString('ko-KR',{maximumFractionDigits:0});
  const isoD=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const today=()=>isoD(new Date());
  const errMsg=e=>{const m=String(e&&e.message||e||''); return /permission|policy|row-level/i.test(m)?'권한이 없습니다.':/fetch|network/i.test(m)?'인터넷 연결을 확인해 주세요.':m};
  const fmt=t=>t?new Date(t).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
  const canProcess=()=>typeof me!=='undefined'&&me&&(me.role==='admin'||(typeof canEditTeam==='function'&&canEditTeam('총무팀')));
  let rows=[], exF='todo', init=false;
  const myTurn=r=>r.status==='결재 중'&&r.steps[r.step]&&r.steps[r.step].username===me.user;

  function lineFor(){const l=(window.APRLINES||[]).find(x=>x.site_team===me.team)||(window.APRLINES||[]).find(x=>x.site_team==='본사');
    if(!l) return null; return l.steps.filter(k=>!(APR[k]&&APR[k].username===me.user)).map(k=>({k,who:typeof aprWho==='function'?aprWho(k):k,ok:!!(APR[k]&&APR[k].username)}))}
  function drawLine(){const l=lineFor(), el=$('ex-line'); if(!l){el.textContent='결재선을 불러오지 못했습니다.'; return}
    el.textContent='결재선: '+['나',...l.map(s=>s.who+(s.ok?'':' (계정 미연결)'))].join(' → ')+' → 경영지원팀 처리';
    $('ex-send').disabled=l.some(s=>!s.ok); $('ex-lineerr').hidden=!l.some(s=>!s.ok)}
  async function load(){const st=$('ex-lstatus'); st.textContent='불러오는 중…';
    const r=await SB().from('expenses').select('*').order('created_at',{ascending:false}).limit(500);
    if(r.error){st.textContent='불러오지 못했습니다: '+errMsg(r.error); return} rows=r.data; st.textContent=''; draw()}
  function draw(){const tabs=$('ex-tabs'); tabs.replaceChildren();
    const F=[['todo','내가 결재할 것',r=>myTurn(r)],['mine','내가 낸 것',r=>r.requester===me.user],['done','처리할 것 (결재 완료)',r=>r.status==='결재 완료'],['all','전체',()=>true]];
    F.forEach(([k,t,f])=>{if(k==='done'&&!canProcess()) return; const n=rows.filter(f).length; const b=document.createElement('button'); b.type='button'; b.setAttribute('role','tab'); b.setAttribute('aria-selected',exF===k); b.textContent=`${t} ${n}`; b.onclick=()=>{exF=k; draw()}; tabs.append(b)});
    const f=(F.find(x=>x[0]===exF)||F[3])[2]; const list=rows.filter(f);
    const ul=$('ex-list'); ul.replaceChildren();
    list.forEach(r=>{const li=document.createElement('li'); li.className='msgitem'; li.dataset.s=r.status==='결재 중'?'처리 중':r.status==='반려'?'새 메시지':'끝남';
      const top=document.createElement('div'); top.className='msgtop'; const b=document.createElement('b'); b.textContent=`${r.requester_name||r.requester} · ${N(r.amount)}원`;
      const pill=document.createElement('span'); pill.className='pill'+(r.status==='반려'?' bad':r.status==='처리 완료'?' ok':''); pill.textContent=r.status;
      const t=document.createElement('time'); t.textContent=`${r.spent_on} 사용`; top.append(b,pill,t);
      const body=document.createElement('p'); body.className='msgbody'; body.textContent=`${r.account_title}${r.vendor?' · '+r.vendor:''} · ${r.pay_method}\n${r.purpose}`;
      const steps=document.createElement('div'); steps.className='msgmeta';
      steps.textContent=['청구 '+fmt(r.created_at),...r.steps.map((s,i)=>`${s.title} ${s.decision?`${s.decision} ${fmt(s.at)}${s.comment?` (“${s.comment}”)`:''}`:i===r.step&&r.status==='결재 중'?'결재 차례':'대기'}`),
        r.status==='처리 완료'?`경영지원팀 처리 ${r.processed_by||''} ${fmt(r.processed_at)}`:''].filter(Boolean).join(' → ');
      li.append(top,body,steps);
      const row=document.createElement('div'); row.className='row';
      if(r.receipt_path){const v=document.createElement('button'); v.type='button'; v.className='ghost'; v.textContent='영수증 보기'; v.onclick=()=>openReceipt(r.receipt_path,v); row.append(v)}
      if(myTurn(r)){const c=document.createElement('input'); c.placeholder='의견 (선택)'; c.maxLength=200; c.style.flex='1'; c.setAttribute('aria-label','결재 의견');
        const y=document.createElement('button'); y.type='button'; y.textContent='승인'; y.onclick=()=>decide(r,true,c.value,y);
        const n=document.createElement('button'); n.type='button'; n.className='ghost'; n.textContent='반려'; n.onclick=()=>{if(!c.value.trim()){c.focus(); $('ex-lstatus').textContent='반려할 때는 이유를 적어 주세요.'; return} decide(r,false,c.value,n)};
        row.append(c,y,n)}
      if(r.status==='결재 완료'&&canProcess()){const p=document.createElement('button'); p.type='button'; p.textContent='처리 완료 (지급 · 이카운트 입력 끝)'; p.onclick=async()=>{p.disabled=true; const u=await SB().rpc('expense_process',{p_id:r.id}); await load(); $('ex-lstatus').textContent=u.error?'처리하지 못했습니다: '+errMsg(u.error):'처리 완료로 바꿨습니다.'}; row.append(p)}
      if(row.children.length) li.append(row); ul.append(li)});
    if(!list.length){const li=document.createElement('li'); li.className='msgempty'; li.textContent=exF==='todo'?'지금 결재할 청구가 없습니다.':'청구가 없습니다.'; ul.append(li)}
    if(typeof exBadge==='function') exBadge()}
  async function decide(r,ok,comment,btn){btn.disabled=true; const u=await SB().rpc('expense_decide',{p_id:r.id,p_ok:ok,p_comment:comment||''});
    await load(); $('ex-lstatus').textContent=u.error?'처리하지 못했습니다: '+errMsg(u.error):(ok?'승인했습니다.':'반려했습니다.')}
  async function openReceipt(path,btn){btn.disabled=true; const u=await SB().storage.from('receipts').createSignedUrl(path,300); btn.disabled=false;
    if(u.error){$('ex-lstatus').textContent='영수증을 열지 못했습니다: '+errMsg(u.error); return} window.open(u.data.signedUrl,'_blank','noopener')}
  async function submit(e){e.preventDefault(); const st=$('ex-status'), btn=$('ex-send');
    const amt=Number($('ex-amount').value), purpose=$('ex-purpose').value.trim(), file=$('ex-file').files[0];
    if(!amt||amt<=0){st.textContent='금액을 넣어 주세요.'; return} if(purpose.length<2){st.textContent='무엇에 썼는지 적어 주세요.'; return}
    if(!file){st.textContent='영수증 사진을 찍거나 골라 주세요.'; return} if(file.size>8*1024*1024){st.textContent='영수증 파일이 8MB보다 큽니다.'; return}
    btn.disabled=true; st.textContent='영수증 올리는 중…';
    try{const ext=(file.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,5)||'jpg';
      const path=`${me.user}/${today()}-${Date.now().toString(36)}.${ext}`;
      const up=await SB().storage.from('receipts').upload(path,file,{contentType:file.type||'image/jpeg',upsert:false}); if(up.error) throw up.error;
      st.textContent='청구 올리는 중…';
      const r=await SB().rpc('expense_submit',{p_spent_on:$('ex-date').value||today(),p_account:$('ex-acc').value,p_vendor:$('ex-vendor').value.trim(),p_amount:amt,
        p_vat:$('ex-vat').value===''?null:Number($('ex-vat').value),p_pay:$('ex-pay').value,p_purpose:purpose,p_receipt:path}); if(r.error) throw r.error;
      st.textContent='청구했습니다. 결재선 첫 번째 분에게 넘어갔습니다.'; $('ex-form').reset(); $('ex-date').value=today(); exF='mine'; load()}
    catch(x){st.textContent='청구하지 못했습니다: '+errMsg(x)}
    finally{btn.disabled=false; drawLine()}}
  window.expenseOpen=async function(){if(!init){init=true; $('ex-form').addEventListener('submit',submit); $('ex-date').value=today();
      $('ex-amount').addEventListener('input',()=>{if($('ex-vat').dataset.touched) return; const a=Number($('ex-amount').value)||0; $('ex-vat').value=a?Math.round(a/11):''});
      $('ex-vat').addEventListener('input',()=>$('ex-vat').dataset.touched='1')}
    if(typeof aprLoad==='function') await aprLoad(); drawLine(); await load()};
  // 결재 차례인 청구 수: 경비 청구 메뉴 배지
  window.exBadge=async function(){if(typeof me==='undefined'||!me) return; let n=rows.filter(myTurn).length;
    if(!rows.length){try{const r=await SB().from('expenses').select('steps,step,status').eq('status','결재 중'); n=(r.data||[]).filter(myTurn).length}catch(e){}}
    document.querySelectorAll('.sitem[data-m="expense"]').forEach(b=>{let x=b.querySelector('.nbadge'); if(!x){x=document.createElement('span'); x.className='nbadge'; b.append(x)} x.textContent=String(n); x.hidden=!n; x.setAttribute('aria-label',`결재할 경비 ${n}건`)})};
})();
