/* 금호정공 사내 업무 시스템 · 결재선 (조직도) — 관리 › 결재선 탭 (관리자)
   approval_roles: 대표이사 · 전무 · 상무 · 실장 · 팀장마다 사이트 계정을 연결. approval_lines: 부서별 결재 순서.
   window.APR / isApprover(key)는 구매 승인 · 경비 결재 · 메뉴 보이기에 씀. 사람 이름은 DB에만 있음 (공개 저장소에 넣지 않음). */
(function(){
  const $=id=>document.getElementById(id);
  const SB=()=>window.kumhoSB&&window.kumhoSB();
  const errMsg=e=>{const m=String(e&&e.message||e||''); return /permission|policy|row-level/i.test(m)?'권한이 없습니다.':/fetch|network/i.test(m)?'인터넷 연결을 확인해 주세요.':m};
  window.APR={}; window.APRLINES=[];
  window.isApprover=k=>typeof me!=='undefined'&&!!me&&!!APR[k]&&APR[k].username===me.user;
  window.isAnyApprover=()=>typeof me!=='undefined'&&!!me&&Object.values(APR).some(r=>r.username===me.user);
  window.aprLoad=async function(){const sb=SB(); if(!sb||typeof me==='undefined'||!me) return;
    const [a,b]=await Promise.all([sb.from('approval_roles').select('*').order('sort'),sb.from('approval_lines').select('*').order('site_team')]);
    const m={}; (a.data||[]).forEach(r=>m[r.key]=r); window.APR=m; window.APRLINES=b.data||[];
    if(typeof refreshMenu==='function') try{refreshMenu()}catch(e){}};
  const title=k=>(APR[k]&&APR[k].title)||k;
  const who=k=>{const r=APR[k]; if(!r) return k; return `${r.title}${r.person_name?` ${r.person_name}`:''}`};
  let accounts=[], init=false;
  async function draw(){const st=$('apr-status'); await aprLoad();
    const r=await SB().from('profiles').select('username,name,team,role').in('role',['admin','user']).order('name'); accounts=r.error?[]:r.data;
    const tb=$('apr-list'); tb.replaceChildren();
    Object.values(APR).sort((a,b)=>a.sort-b.sort).forEach(x=>{const tr=document.createElement('tr');
      const t1=document.createElement('td'); t1.textContent=x.title; const t2=document.createElement('td');
      const nm=document.createElement('input'); nm.value=x.person_name||''; nm.maxLength=20; nm.placeholder='이름'; nm.style.width='110px'; nm.setAttribute('aria-label',`${x.title} 이름`); t2.append(nm);
      const t3=document.createElement('td'); const sel=document.createElement('select'); sel.setAttribute('aria-label',`${x.title} 사이트 계정`);
      const o0=document.createElement('option'); o0.value=''; o0.textContent='(연결 안 됨)'; sel.append(o0);
      accounts.forEach(a=>{const o=document.createElement('option'); o.value=a.username; o.textContent=`${a.name||a.username} (${a.username}${a.team?' · '+a.team:''})`; sel.append(o)});
      sel.value=x.username||''; t3.append(sel);
      const t4=document.createElement('td'); const b=document.createElement('button'); b.type='button'; b.className='ghost'; b.textContent='저장';
      b.onclick=async()=>{b.disabled=true; const u=await SB().from('approval_roles').update({person_name:nm.value.trim()||null,username:sel.value||null,updated_at:new Date().toISOString()}).eq('key',x.key);
        st.textContent=u.error?'저장하지 못했습니다: '+errMsg(u.error):`${x.title} 저장했습니다.`; b.disabled=false; if(!u.error){await aprLoad(); drawLines()}};
      t4.append(b); if(!x.username){tr.className='soon'} tr.append(t1,t2,t3,t4); tb.append(tr)});
    drawLines(); const miss=Object.values(APR).filter(x=>!x.username).length;
    st.textContent=miss?`계정이 연결되지 않은 자리 ${miss}곳 (노란 줄). 연결되지 않은 자리가 결재선에 있으면 그 부서는 경비 청구를 낼 수 없습니다.`:'모든 자리에 계정이 연결됐습니다.'}
  function drawLines(){const tb=$('apr-lines'); tb.replaceChildren();
    APRLINES.forEach(l=>{const tr=document.createElement('tr'); const a=document.createElement('td'); a.textContent=typeof teamName==='function'?teamName(l.site_team):l.site_team;
      const b=document.createElement('td'); b.textContent=l.org_team; const c=document.createElement('td'); c.textContent=['청구자',...l.steps.map(who)].join(' → ');
      const bad=l.steps.some(k=>!APR[k]||!APR[k].username); if(bad) tr.className='soon'; tr.append(a,b,c); tb.append(tr)})}
  window.approversOpen=function(){if(!init){init=true} return draw()};
  window.aprWho=who; window.aprTitle=title;
})();
