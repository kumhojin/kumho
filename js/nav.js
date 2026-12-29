/* 금호정공 사내 업무 시스템 · 메뉴 찾기 · 즐겨찾기 · 최근 화면 · 부서별 공지 탭
   core.js 바로 다음에 불러옴 (MENU, ITEM, go, side, groupEl을 씀). 즐겨찾기·최근은 이 기기(브라우저)에 계정별로 저장. */
(function(){
  // 메뉴 이름에 없는 말로도 찾을 수 있게
  const NAVKW={dash:'홈 처음 요약 달력 일정',notice:'공지 알림 부서 공지',bot:'AI 도우미 질문 검색',
    stock:'재고 완제품 제품',wh:'재고 창고 원재료 부자재 불량창고 사출공정 검사반 개발창고',board:'재고 자재 점검 현황판',safety:'재고 안전재고 부족 발주',items:'품목 품번 마스터 단가 재료',
    pplan:'생산 계획 호기 사출기 이력',lot:'LOT 로트 원자재 반제품 완제품 초물 불량 현장 사상반',req:'재료 요청 자재 확인 처리',
    qrlabel:'QR 라벨 인쇄 바코드',qrin:'QR 입고 입고현황 일일 제품',trial:'시험사출 시사출 개발 신규 금형',
    order:'수주 납기 주문 발주',plan:'출하 CAN CAC 파렛트 멕시코 중국 박스',partner:'거래처 고객사 업체',claims:'클레임 고객 불량 대응 등록',
    slip:'전표 입고 판매 구매 매출 매입',ecount:'이카운트 엑셀 업로드 생산입고 판매입력 ERP 바로가기 안내',hist:'거래 내역 판매 구매 이력',imp:'자료 가져오기 업로드 판매현황 재고',
    admin:'계정 직원 권한 비밀번호 변경 기록 로그 이력 관리자 메시지 문의 업무개선팀 결재선 조직도',
    fill:'재고 채우기 고객 재고 최소 최대 일진 씨티알 CTR 보충',lotstock:'LOT 로트 재고 보관기한 유효기간 오래된 선입선출',cycle:'재고 실사 재고조사 순환 세기 차이',
    purchase:'구매 발주 원재료 수지 승인 전무 사장',expense:'경비 청구 영수증 법인카드 결재 출장비 식대',monthly:'월별 합계 구매 경비 통계'};
  // 메뉴 찾기에서 바로 열 수 있는 탭 · 종류 (예전 메뉴 이름으로도 찾힘): [주소, 보일 이름, 찾을 말]
  const NAVSUB=[['reqnew','재료 요청 › 요청하기','재료 요청'],['reqlist','재료 요청 › 요청 확인 (자재)','재료 요청 확인 처리'],
    ['claim','클레임 › 클레임 현황','클레임 현황'],['cpreg','클레임 › 새 클레임 등록','고객 클레임 등록'],
    ['slipin','전표 등록 › 입고','입고 등록'],['slipsale','전표 등록 › 판매','판매 등록 매출'],['slipbuy','전표 등록 › 구매','구매 등록 매입'],
    ['ec','이카운트 › 엑셀 만들기','이카운트에 올릴 엑셀'],['ecards','이카운트 › 업무 안내','이카운트 메뉴 바로가기'],
    ['acct','관리 › 계정 관리','계정 직원 권한'],['audit','관리 › 변경 기록','변경 기록 로그'],['msgs','관리 › 업무개선팀 메시지','메시지 문의 대화 업무개선팀'],['approvers','관리 › 결재선','결재선 조직도 승인자'],
    ['lotpm','LOT 기록 › 원자재','자재 LOT'],['lotprod','LOT 기록 › 생산 (작업장)','생산 LOT 현장 사상반'],['initqc','LOT 기록 › 초물','초물 LOT'],['lotqc','LOT 기록 › 불량','불량 LOT'],
    ['evreg','대시보드 › 일정 등록','일정 등록 행사']];
  const subOK=k=>{if(TABDEF[k]) return typeof tabOK!=='function'||tabOK(k); if(k==='evreg') return !me||(canSee('총무팀')&&canEditTeam('총무팀')); return menuVisible(ALIAS[k][0])};
  const canonId=x=>ALIAS[x]?ALIAS[x][0]:x;
  const navKey=k=>`kumho${k}_${(typeof me!=='undefined'&&me&&me.user)||''}`;
  const navGet=k=>{try{const v=JSON.parse(localStorage.getItem(navKey(k))||'[]'); return Array.isArray(v)?[...new Set(v.map(canonId))].filter(x=>ITEM[x]):[]}catch(e){return []}};  // 예전 메뉴 id는 합친 화면으로
  const navSet=(k,v)=>{try{localStorage.setItem(navKey(k),JSON.stringify(v))}catch(e){}};
  const favs=()=>navGet('Fav'), recents=()=>navGet('Recent');
  function menuVisible(id){return !!ITEM[id]&&(typeof itemOK!=='function'||itemOK(id))}
  function isFav(id){return favs().includes(id)}
  function toggleFav(id){const f=favs(), i=f.indexOf(id); if(i<0) f.push(id); else f.splice(i,1); navSet('Fav',f);
    renderFavGroup(); renderQuick(); navMark(); toastMsg(i<0?`즐겨찾기에 넣었습니다: ${ITEM[id].label}`:`즐겨찾기에서 뺐습니다: ${ITEM[id].label}`)}
  function navRecent(id){if(id==='dash') return; const r=recents().filter(x=>x!==id); r.unshift(id); navSet('Recent',r.slice(0,8)); renderQuick()}

  // 메뉴 맨 위: 찾기 버튼 + 즐겨찾기 묶음
  const findBtn=document.createElement('button'); findBtn.type='button'; findBtn.className='sfind';
  findBtn.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>메뉴 찾기</span><kbd>Ctrl K</kbd>';
  findBtn.onclick=()=>openFind(); side.prepend(findBtn);
  const FAVG='즐겨찾기';
  function renderFavGroup(){const old=side.querySelector(`.sg[data-g="${FAVG}"]`); if(old){if(old._box&&old._box.parentNode!==old) old._box.remove(); old.remove()}
    const ids=favs().filter(menuVisible); if(!ids.length) return;
    try{if(localStorage.getItem('favOpenInit')!=='1'){openG.add(FAVG); saveOpen(); localStorage.setItem('favOpenInit','1')}}catch(e){}
    const w=groupEl({g:FAVG,label:'★ 즐겨찾기',items:ids.map(id=>[id,ITEM[id].label])},'sgfav'); w.classList.add('sgfav'); findBtn.after(w);
    if(!mq.matches) setOpen(w,openG.has(FAVG)); navMark()}
  // 권한에 맞게 메뉴 보이기/숨기기 (로그인할 때 auth.js가 부름)
  function refreshMenu(){renderFavGroup();
    document.querySelectorAll('.sitem').forEach(b=>b.hidden=!menuVisible(b.dataset.m));
    side.querySelectorAll('.sg').forEach(w=>{const box=w._box||w.querySelector('.sitems'); w.hidden=!box||![...box.querySelectorAll('.sitem')].some(b=>!b.hidden)});
    renderQuick()}
  // 지금 화면 표시: 즐겨찾기 별
  const favBtn=document.getElementById('favbtn');
  function navMark(){const on=isFav(curItem); favBtn.textContent=on?'★':'☆'; favBtn.setAttribute('aria-pressed',on);
    favBtn.title=on?'즐겨찾기에서 빼기':'이 화면을 즐겨찾기에 추가'; favBtn.setAttribute('aria-label',favBtn.title);
    document.querySelectorAll('.sitem').forEach(b=>b.setAttribute('aria-current',b.dataset.m===curItem?'page':'false'))}
  favBtn.onclick=()=>toggleFav(curItem);

  // 대시보드: 자주 쓰는 화면 (즐겨찾기 먼저, 그다음 최근)
  function renderQuick(){const box=document.getElementById('quick-list'); if(!box) return; box.replaceChildren();
    const f=favs().filter(menuVisible), r=recents().filter(x=>menuVisible(x)&&!f.includes(x)).slice(0,Math.max(0,8-f.length));
    const chip=(id,fav)=>{const b=document.createElement('button'); b.type='button'; b.className='qchip'+(fav?' fav':''); b.textContent=(fav?'★ ':'')+ITEM[id].label;
      b.title=fav?'즐겨찾기':'최근에 연 화면'; b.onclick=()=>go(id,true); box.append(b)};
    f.forEach(id=>chip(id,true)); r.forEach(id=>chip(id,false));
    if(!f.length&&!r.length){const p=document.createElement('span'); p.className='qhint'; p.textContent='화면을 열면 여기에 모입니다. 자주 쓰는 화면은 ☆를 눌러 즐겨찾기에 넣으세요.'; box.append(p)}
    const s=document.createElement('button'); s.type='button'; s.className='qchip qfind'; s.textContent='메뉴 찾기'; s.onclick=()=>openFind(); box.append(s)}

  // 공지사항: 부서 탭
  const NTEAMS=['','생산','생산관리팀','품질','계발','총무팀'];
  function noticeTabs(){const box=document.getElementById('n-filter'); if(!box) return; box.replaceChildren();
    if(curItem!=='notice'){box.hidden=true; return} box.hidden=false;
    NTEAMS.forEach(t=>{const b=document.createElement('button'); b.type='button'; b.setAttribute('role','tab'); b.textContent=t?teamName(t):'전체 부서';
      b.setAttribute('aria-selected',noticeDept===t); b.onclick=()=>{noticeDept=t;
        document.getElementById('n-scope').textContent=t?teamName(t)+' + 전체':'전 부서'; document.getElementById('n-team').value=t||'전체';
        noticeTabs(); if(typeof render==='function') render()}; box.append(b)})}

  // 메뉴 찾기 창 (Ctrl+K · / · 메뉴 맨 위 버튼)
  const CHO='ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const cho=s=>[...String(s)].map(c=>{const k=c.charCodeAt(0)-0xAC00; return k>=0&&k<11172?CHO[Math.floor(k/588)]:c}).join('');
  const norm=s=>String(s||'').toLowerCase().replace(/[\s·()]/g,'');
  function scoreText(t,q){const L=norm(t); if(L.includes(q)) return 2; if(/^[ㄱ-ㅎ]+$/.test(q)&&cho(L).includes(q)) return 1; return 0}
  function score(id,q){const it=ITEM[id], L=norm(it.label), K=norm(NAVKW[id]||''), G=norm(it.g);
    if(L.startsWith(q)) return 4; if(L.includes(q)) return 3; if(K.includes(q)||G.includes(q)) return 2;
    if(/^[ㄱ-ㅎ]+$/.test(q)){if(cho(L).includes(q)) return 1.5; if(cho(K).includes(q)) return 1} return 0}
  const fm=document.createElement('div'); fm.className='edm navfind'; fm.hidden=true; fm.setAttribute('role','dialog'); fm.setAttribute('aria-modal','true'); fm.setAttribute('aria-label','메뉴 찾기');
  fm.innerHTML='<div class="box"><input id="nf-q" type="search" placeholder="화면 이름이나 하는 일 (예: 재고, 출하, LOT, ㅈㄱ)" autocomplete="off" aria-controls="nf-list"><ul id="nf-list" role="listbox" aria-label="찾은 화면"></ul><p class="nfhint">↑↓ 고르기 · Enter 열기 · ☆ 즐겨찾기 · Esc 닫기</p></div>';
  document.body.append(fm);
  const nfQ=fm.querySelector('#nf-q'), nfL=fm.querySelector('#nf-list'); let nfRows=[], nfAt=0, nfBack=null;
  function nfRender(){const q=norm(nfQ.value), vis=MENU.flatMap(g=>g.items.map(x=>x[0])).filter(menuVisible); nfL.replaceChildren(); nfRows=[];
    const sec=t=>{const li=document.createElement('li'); li.className='nfsec'; li.setAttribute('role','presentation'); li.textContent=t; nfL.append(li)};
    const row=(id,sub)=>{const it=sub?{label:sub[1],g:'바로 가기'}:ITEM[id], li=document.createElement('li'); li.className='nfrow'; li.setAttribute('role','option'); li.id='nf-'+nfRows.length;
      const go1=document.createElement('button'); go1.type='button'; go1.className='nfgo'; go1.tabIndex=-1;
      const b=document.createElement('b'); b.textContent=it.label; const sm=document.createElement('small'); sm.textContent=it.g; go1.append(b,sm);
      go1.onclick=()=>nfOpen(sub?sub[0]:id);
      if(sub){li.append(go1); li.onmousemove=()=>{const i=nfRows.indexOf(sub[0]); if(i!==nfAt){nfAt=i; nfHi()}}; nfL.append(li); nfRows.push(sub[0]); return}
      const st=document.createElement('button'); st.type='button'; st.className='nfstar'; st.tabIndex=-1; const on=isFav(id); st.textContent=on?'★':'☆';
      st.setAttribute('aria-label',on?'즐겨찾기에서 빼기':'즐겨찾기에 추가'); st.onclick=e=>{e.stopPropagation(); toggleFav(id); const k=nfAt; nfRender(); nfAt=Math.min(k,nfRows.length-1); nfHi()};
      li.append(go1,st); li.onmousemove=()=>{const i=nfRows.indexOf(id); if(i!==nfAt){nfAt=i; nfHi()}}; nfL.append(li); nfRows.push(id)};
    if(!q){const f=favs().filter(menuVisible), r=recents().filter(x=>menuVisible(x)&&!f.includes(x)).slice(0,5);
      if(f.length){sec('★ 즐겨찾기'); f.forEach(row)} if(r.length){sec('최근에 연 화면'); r.forEach(row)}
      MENU.forEach(g=>{const ids=g.items.map(x=>x[0]).filter(x=>menuVisible(x)&&!f.includes(x)&&!r.includes(x)); if(ids.length){sec(g.g); ids.forEach(row)}})}
    else{const hit=vis.map(id=>[id,score(id,q)]).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]); hit.forEach(([id])=>row(id));
      const subs=NAVSUB.filter(x=>subOK(x[0])).map(x=>[x,scoreText(x[1]+' '+x[2],q)]).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]);
      if(subs.length){sec('화면 안의 탭 · 종류'); subs.slice(0,6).forEach(([x])=>row(null,x))}
      if(!hit.length&&!subs.length){const li=document.createElement('li'); li.className='nfnone'; li.textContent='맞는 화면이 없습니다. 다른 말로 찾아 보세요.'; nfL.append(li)}}
    nfAt=0; nfHi()}
  function nfHi(){nfL.querySelectorAll('.nfrow').forEach((li,i)=>{const on=i===nfAt; li.classList.toggle('on',on); li.setAttribute('aria-selected',on); if(on) li.scrollIntoView({block:'nearest'})});
    if(nfRows.length) nfQ.setAttribute('aria-activedescendant','nf-'+nfAt); else nfQ.removeAttribute('aria-activedescendant')}
  function nfOpen(id){closeFind(false); go(id,true)}
  function openFind(){if(typeof isWorker==='function'&&isWorker()) return; if(document.body.classList.contains('locked')) return;
    side.querySelectorAll('.sg.open').forEach(w=>{if(mq.matches) setOpen(w,false)});
    nfBack=document.activeElement; nfQ.value=''; fm.hidden=false; nfRender(); setTimeout(()=>nfQ.focus(),0)}
  function closeFind(back=true){fm.hidden=true; if(back&&nfBack&&nfBack.focus) try{nfBack.focus()}catch(e){}}
  nfQ.addEventListener('input',nfRender);
  nfQ.addEventListener('keydown',e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault(); if(!nfRows.length) return; nfAt=(nfAt+(e.key==='ArrowDown'?1:-1)+nfRows.length)%nfRows.length; nfHi()}
    else if(e.key==='Enter'){e.preventDefault(); if(nfRows[nfAt]) nfOpen(nfRows[nfAt])} else if(e.key==='Escape'){e.preventDefault(); closeFind()}});
  fm.addEventListener('click',e=>{if(e.target===fm) closeFind()});
  document.addEventListener('keydown',e=>{const k=(e.key||'').toLowerCase();
    if((e.ctrlKey||e.metaKey)&&k==='k'){e.preventDefault(); fm.hidden?openFind():closeFind(); return}
    if(e.key==='/'&&fm.hidden&&!e.ctrlKey&&!e.metaKey&&!e.altKey){const t=e.target, tag=(t&&t.tagName)||'';
      if(/^(INPUT|TEXTAREA|SELECT)$/.test(tag)||(t&&t.isContentEditable)) return; if(document.querySelector('.edm:not([hidden]),.endday:not([hidden])')) return;
      e.preventDefault(); openFind()}});
  window.kumhoFind=openFind;
  Object.assign(window,{refreshMenu,navRecent,navMark,noticeTabs,menuVisible});
})();
