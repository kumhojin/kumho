/* 금호정공 사내 업무 시스템 · 메뉴 찾기 · 즐겨찾기 · 최근 화면 · 부서별 공지 탭
   core.js 바로 다음에 불러옴 (MENU, ITEM, go, side, groupEl을 씀). 즐겨찾기·최근은 이 기기(브라우저)에 계정별로 저장. */
(function(){
  // 메뉴 이름에 없는 말로도 찾을 수 있게
  const NAVKW={dash:'홈 처음 요약 달력',notice:'공지 알림 부서 공지',evreg:'일정 행사 달력 총무',bot:'AI 도우미 질문 검색',
    stock:'재고 완제품 제품',wh:'재고 창고 원재료 부자재 불량창고 사출공정 검사반 개발창고',board:'재고 자재 점검 현황판',safety:'재고 안전재고 부족 발주',items:'품목 품번 마스터 단가 재료',
    pplan:'생산 계획 호기 사출기',pplan2:'생산 계획 호기 이력 사출기',lotprod:'LOT 로트 초물 현장 사상반 생산',lotpm:'LOT 로트 원자재 반제품 완제품 자재',
    reqnew:'재료 요청 자재',reqlist:'재료 요청 확인 처리',qrlabel:'QR 라벨 인쇄 바코드',qrin:'QR 입고 입고현황 일일 제품',trial:'시험사출 시사출 개발 신규 금형',
    order:'수주 납기 주문 발주',plan:'출하 CAN CAC 파렛트 멕시코 중국 박스',partner:'거래처 고객사 업체',
    slipin:'전표 입고',slipsale:'전표 판매 매출',slipbuy:'전표 구매 매입',ec:'이카운트 엑셀 업로드 생산입고 판매입력',ecards:'이카운트 ERP 바로가기',hist:'거래 내역 판매 구매 이력',imp:'자료 가져오기 업로드 판매현황 재고',
    lotqc:'불량 LOT 품질',initqc:'초물 LOT 품질 검사',claim:'클레임 고객 불량 대응',cpreg:'클레임 등록 고객',acct:'계정 직원 권한 비밀번호',audit:'변경 기록 로그 이력'};
  const navKey=k=>`kumho${k}_${(typeof me!=='undefined'&&me&&me.user)||''}`;
  const navGet=k=>{try{const v=JSON.parse(localStorage.getItem(navKey(k))||'[]'); return Array.isArray(v)?v.filter(x=>ITEM[x]):[]}catch(e){return []}};
  const navSet=(k,v)=>{try{localStorage.setItem(navKey(k),JSON.stringify(v))}catch(e){}};
  const favs=()=>navGet('Fav'), recents=()=>navGet('Recent');
  function menuVisible(id){const it=ITEM[id]; if(!it) return false; if(typeof me==='undefined'||!me) return true;
    if(!canSee(it.t)||!menuOK(id)) return false; if(isWorker()&&!workItems().includes(id)) return false; return true}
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
  function score(id,q){const it=ITEM[id], L=norm(it.label), K=norm(NAVKW[id]||''), G=norm(it.g);
    if(L.startsWith(q)) return 4; if(L.includes(q)) return 3; if(K.includes(q)||G.includes(q)) return 2;
    if(/^[ㄱ-ㅎ]+$/.test(q)){if(cho(L).includes(q)) return 1.5; if(cho(K).includes(q)) return 1} return 0}
  const fm=document.createElement('div'); fm.className='edm navfind'; fm.hidden=true; fm.setAttribute('role','dialog'); fm.setAttribute('aria-modal','true'); fm.setAttribute('aria-label','메뉴 찾기');
  fm.innerHTML='<div class="box"><input id="nf-q" type="search" placeholder="화면 이름이나 하는 일 (예: 재고, 출하, LOT, ㅈㄱ)" autocomplete="off" aria-controls="nf-list"><ul id="nf-list" role="listbox" aria-label="찾은 화면"></ul><p class="nfhint">↑↓ 고르기 · Enter 열기 · ☆ 즐겨찾기 · Esc 닫기</p></div>';
  document.body.append(fm);
  const nfQ=fm.querySelector('#nf-q'), nfL=fm.querySelector('#nf-list'); let nfRows=[], nfAt=0, nfBack=null;
  function nfRender(){const q=norm(nfQ.value), vis=MENU.flatMap(g=>g.items.map(x=>x[0])).filter(menuVisible); nfL.replaceChildren(); nfRows=[];
    const sec=t=>{const li=document.createElement('li'); li.className='nfsec'; li.setAttribute('role','presentation'); li.textContent=t; nfL.append(li)};
    const row=id=>{const it=ITEM[id], li=document.createElement('li'); li.className='nfrow'; li.setAttribute('role','option'); li.id='nf-'+nfRows.length;
      const go1=document.createElement('button'); go1.type='button'; go1.className='nfgo'; go1.tabIndex=-1;
      const b=document.createElement('b'); b.textContent=it.label; const sm=document.createElement('small'); sm.textContent=it.g; go1.append(b,sm);
      go1.onclick=()=>nfOpen(id);
      const st=document.createElement('button'); st.type='button'; st.className='nfstar'; st.tabIndex=-1; const on=isFav(id); st.textContent=on?'★':'☆';
      st.setAttribute('aria-label',on?'즐겨찾기에서 빼기':'즐겨찾기에 추가'); st.onclick=e=>{e.stopPropagation(); toggleFav(id); const k=nfAt; nfRender(); nfAt=Math.min(k,nfRows.length-1); nfHi()};
      li.append(go1,st); li.onmousemove=()=>{const i=nfRows.indexOf(id); if(i!==nfAt){nfAt=i; nfHi()}}; nfL.append(li); nfRows.push(id)};
    if(!q){const f=favs().filter(menuVisible), r=recents().filter(x=>menuVisible(x)&&!f.includes(x)).slice(0,5);
      if(f.length){sec('★ 즐겨찾기'); f.forEach(row)} if(r.length){sec('최근에 연 화면'); r.forEach(row)}
      MENU.forEach(g=>{const ids=g.items.map(x=>x[0]).filter(x=>menuVisible(x)&&!f.includes(x)&&!r.includes(x)); if(ids.length){sec(g.g); ids.forEach(row)}})}
    else{const hit=vis.map(id=>[id,score(id,q)]).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]); hit.forEach(([id])=>row(id));
      if(!hit.length){const li=document.createElement('li'); li.className='nfnone'; li.textContent='맞는 화면이 없습니다. 다른 말로 찾아 보세요.'; nfL.append(li)}}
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
