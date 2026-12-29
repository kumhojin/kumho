/* 금호정공 사내 업무 시스템 · 구매 기록 · 월별 합계
   구매: 자재(생산관리팀)가 발주를 적음 → 전무 · 사장(대표이사)이 승인 (발주 전이든 후든). 승인은 purchase_approve 함수로만.
   칸은 이카운트 구매입력과 같게 (일자 · 거래처 · 품목 · 수량 · 단가 · 공급가액 · 부가세 · 합계 · 입고창고 · 적요).
   월별 합계: 구매 기록과 경비 청구를 달 · 거래처 · 계정과목별로. DB: purchases, expenses */
(function(){
  const $=id=>document.getElementById(id);
  const SB=()=>window.kumhoSB&&window.kumhoSB();
  const N=v=>v==null||v===''||isNaN(v)?'':Number(v).toLocaleString('ko-KR',{maximumFractionDigits:0});
  const isoD=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const today=()=>isoD(new Date());
  const errMsg=e=>{const m=String(e&&e.message||e||''); return /permission|policy|row-level/i.test(m)?'권한이 없습니다.':/fetch|network/i.test(m)?'인터넷 연결을 확인해 주세요.':m};
  const canWrite=()=>typeof canEditTeam==='function'&&canEditTeam('생산관리팀');
  const fmt=t=>t?new Date(t).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';

  // ================= 구매 기록 =================
  let puRows=[], puF='wait', puEdit=null, puInit=false;
  const apState=(ok)=>ok==null?'대기':ok?'승인':'반려';
  function calc(){const q=Number($('pu-qty').value)||0, p=Number($('pu-price').value)||0; if(q&&p){const s=Math.round(q*p); $('pu-supply').value=s; $('pu-vat').value=Math.round(s*0.1)}
    const s=Number($('pu-supply').value)||0, v=Number($('pu-vat').value)||0; $('pu-total').value=s+v||''}
  function fill(r){puEdit=r?r.id:null; r=r||{ordered_on:today()};
    [['pu-date','ordered_on'],['pu-partner','partner_name'],['pu-item','item_code'],['pu-name','item_name'],['pu-spec','spec'],['pu-qty','qty'],['pu-price','price'],['pu-supply','supply'],['pu-vat','vat'],['pu-total','total'],['pu-wh','wh'],['pu-memo','memo']].forEach(([id,k])=>$(id).value=r[k]==null?'':r[k]);
    $('pu-save').textContent=puEdit?'고치기':'발주 기록'; $('pu-cancel').hidden=!puEdit}
  async function puLoad(){const st=$('pu-lstatus'); st.textContent='불러오는 중…';
    const r=await SB().from('purchases').select('*').order('ordered_on',{ascending:false}).order('id',{ascending:false}).limit(1000);
    if(r.error){st.textContent='불러오지 못했습니다: '+errMsg(r.error); return} puRows=r.data; st.textContent=''; puDraw()}
  function puDraw(){const wait=r=>r.status!=='취소'&&(r.jeonmu_ok==null||r.ceo_ok==null);
    const mine=r=>(isApprover('jeonmu')&&r.jeonmu_ok==null)||(isApprover('ceo')&&r.ceo_ok==null);
    const tabs=$('pu-tabs'); tabs.replaceChildren();
    [['wait','승인 대기',puRows.filter(wait).length],['mine','내가 승인할 것',puRows.filter(r=>r.status!=='취소'&&mine(r)).length],['open','입고 전',puRows.filter(r=>r.status==='발주').length],['all','전체',puRows.length]]
      .forEach(([k,t,n])=>{if(k==='mine'&&!isApprover('jeonmu')&&!isApprover('ceo')) return; const b=document.createElement('button'); b.type='button'; b.setAttribute('role','tab'); b.setAttribute('aria-selected',puF===k); b.textContent=`${t} ${n}`; b.onclick=()=>{puF=k; puDraw()}; tabs.append(b)});
    const s=($('pu-q').value||'').trim().toLowerCase();
    const list=puRows.filter(r=>(puF==='all'||(puF==='wait'&&wait(r))||(puF==='mine'&&r.status!=='취소'&&mine(r))||(puF==='open'&&r.status==='발주'))&&(!s||[r.partner_name,r.item_code,r.item_name,r.memo].some(v=>String(v||'').toLowerCase().includes(s))));
    const tb=$('pu-list'); tb.replaceChildren(); const ok=canWrite();
    list.forEach(r=>{const tr=document.createElement('tr'); if(r.jeonmu_ok===false||r.ceo_ok===false) tr.className='late'; else if(wait(r)) tr.className='soon';
      const td=(v,c)=>{const x=document.createElement('td'); if(v instanceof Node) x.append(v); else x.textContent=v==null?'':v; if(c) x.className=c; tr.append(x); return x};
      td(r.ordered_on,'nowrap'); td(r.partner_name); td([r.item_code,r.item_name,r.spec].filter(Boolean).join(' · ')); td(N(r.qty),'num'); td(N(r.price),'num price'); td(N(r.total),'num price');
      const ap=(role,okv,by,at)=>{const c=td('','nowrap'); const sp=document.createElement('span'); sp.className='pill'+(okv===false?' bad':okv?' ok':''); sp.textContent=apState(okv); c.append(sp);
        if(by){const sm=document.createElement('small'); sm.className='sub'; sm.textContent=` ${by} ${fmt(at)}`; c.append(sm)}
        if(isApprover(role)&&r.status!=='취소'){const y=document.createElement('button'); y.type='button'; y.className='ghost'; y.textContent=okv?'승인됨':'승인'; y.disabled=okv===true; y.onclick=()=>approve(r,role,true,y);
          const n=document.createElement('button'); n.type='button'; n.className='ghost'; n.textContent='반려'; n.disabled=okv===false; n.onclick=()=>approve(r,role,false,n); c.append(' ',y,' ',n)}};
      ap('jeonmu',r.jeonmu_ok,r.jeonmu_by,r.jeonmu_at); ap('ceo',r.ceo_ok,r.ceo_by,r.ceo_at);
      const sc=td(''); if(ok){const sel=document.createElement('select'); sel.style.width='auto'; ['발주','입고 완료','취소'].forEach(x=>{const o=document.createElement('option'); o.textContent=x; sel.append(o)}); sel.value=r.status;
        sel.onchange=async()=>{const u=await SB().from('purchases').update({status:sel.value,updated_at:new Date().toISOString()}).eq('id',r.id); await puLoad(); $('pu-lstatus').textContent=u.error?'저장하지 못했습니다: '+errMsg(u.error):'상태를 바꿨습니다.'}; sc.append(sel)} else sc.textContent=r.status;
      td(r.memo||''); const a=td('','nowrap'); if(ok){const e=document.createElement('button'); e.type='button'; e.className='ghost'; e.textContent='고치기'; e.onclick=()=>{fill(r); $('pu-form').scrollIntoView({behavior:'smooth',block:'start'})}; a.append(e)}
      tb.append(tr)});
    $('pu-empty').hidden=!!list.length;
    const tot=list.reduce((t,r)=>t+(Number(r.total)||0),0); $('pu-sum').textContent=`${list.length}건 · 합계 ${N(tot)}원`;
    $('pu-form').hidden=!ok}
  async function approve(r,role,okv,btn){btn.disabled=true; const u=await SB().rpc('purchase_approve',{p_id:r.id,p_role:role,p_ok:okv});
    await puLoad(); $('pu-lstatus').textContent=u.error?'처리하지 못했습니다: '+errMsg(u.error):`${okv?'승인':'반려'}했습니다.`}
  async function puSave(e){e.preventDefault(); const st=$('pu-status'); if(!canWrite()){st.textContent='자재 · 생산관리팀 고치기 권한이 필요합니다.'; return}
    const num=id=>$(id).value===''?null:Number($(id).value);
    const pn=$('pu-partner').value.trim(); let pc=null; try{const p=(window.kumhoPartners||[]).find(x=>x.name===pn||x.code===pn); if(p) pc=p.code}catch(x){}
    const rec={ordered_on:$('pu-date').value||today(),partner_code:pc,partner_name:pn,item_code:$('pu-item').value.trim()||null,item_name:$('pu-name').value.trim(),spec:$('pu-spec').value.trim()||null,
      qty:num('pu-qty'),price:num('pu-price'),supply:num('pu-supply'),vat:num('pu-vat'),total:num('pu-total'),wh:$('pu-wh').value.trim()||null,memo:$('pu-memo').value.trim()||null,updated_at:new Date().toISOString()};
    if(!rec.partner_name||!rec.item_name||!rec.qty){st.textContent='거래처 · 품목명 · 수량을 넣어 주세요.'; return}
    const u=puEdit?await SB().from('purchases').update(rec).eq('id',puEdit):await SB().from('purchases').insert({...rec,author:me.user});
    if(u.error){st.textContent='저장하지 못했습니다: '+errMsg(u.error); return}
    st.textContent=puEdit?'고쳤습니다.':'발주를 기록했습니다. 전무님 · 사장님 승인 대기로 들어갑니다.'; fill(null); puLoad()}
  window.purchaseOpen=async function(){if(!puInit){puInit=true; fill(null); $('pu-form').addEventListener('submit',puSave); $('pu-cancel').onclick=()=>fill(null);
      ['pu-qty','pu-price'].forEach(id=>$(id).addEventListener('input',calc)); ['pu-supply','pu-vat'].forEach(id=>$(id).addEventListener('input',()=>{$('pu-total').value=(Number($('pu-supply').value)||0)+(Number($('pu-vat').value)||0)||''}));
      $('pu-item').addEventListener('change',()=>{try{const p=resolveProd($('pu-item').value).p; if(p){$('pu-item').value=p.code; if(!$('pu-name').value) $('pu-name').value=p.name||''; if(!$('pu-spec').value) $('pu-spec').value=p.spec||''}}catch(x){}});
      let t; $('pu-q').addEventListener('input',()=>{clearTimeout(t); t=setTimeout(puDraw,250)})}
    if(typeof kumhoLoadPartners==='function') kumhoLoadPartners().catch(()=>{});
    if(typeof aprLoad==='function') await aprLoad(); await puLoad()};

  // ================= 월별 합계 =================
  let moInit=false;
  async function moLoad(){const st=$('mo-status'); st.textContent='불러오는 중…'; const y=$('mo-year').value;
    const [p,e]=await Promise.all([SB().from('purchases').select('ordered_on,partner_name,total,status,jeonmu_ok,ceo_ok').gte('ordered_on',`${y}-01-01`).lte('ordered_on',`${y}-12-31`).neq('status','취소'),
      SB().from('expenses').select('spent_on,account_title,amount,status').gte('spent_on',`${y}-01-01`).lte('spent_on',`${y}-12-31`).neq('status','반려')]);
    if(p.error&&e.error){st.textContent='불러오지 못했습니다: '+errMsg(p.error); return}
    const months=Array.from({length:12},(_,i)=>`${y}-${String(i+1).padStart(2,'0')}`);
    const pm={}, em={}, bySup={}, byAcc={};
    (p.data||[]).forEach(r=>{const m=r.ordered_on.slice(0,7); pm[m]=(pm[m]||0)+(Number(r.total)||0); bySup[r.partner_name]=(bySup[r.partner_name]||0)+(Number(r.total)||0)});
    (e.data||[]).forEach(r=>{const m=r.spent_on.slice(0,7); em[m]=(em[m]||0)+(Number(r.amount)||0); byAcc[r.account_title]=(byAcc[r.account_title]||0)+(Number(r.amount)||0)});
    const tb=$('mo-list'); tb.replaceChildren(); let tp=0, te=0;
    months.forEach(m=>{const a=pm[m]||0, b=em[m]||0; tp+=a; te+=b; if(!a&&!b&&m>today().slice(0,7)) return;
      const tr=document.createElement('tr'); [m,N(a),N(b),N(a+b)].forEach((v,i)=>{const td=document.createElement('td'); td.textContent=v; if(i) td.className='num'; tr.append(td)}); tb.append(tr)});
    const tr=document.createElement('tr'); tr.className='sum'; ['합계',N(tp),N(te),N(tp+te)].forEach((v,i)=>{const td=document.createElement('td'); td.textContent=v; if(i) td.className='num'; tr.append(td)}); tb.append(tr);
    const top=(o,el)=>{const box=$(el); box.replaceChildren(); Object.entries(o).sort((a,b)=>b[1]-a[1]).slice(0,10).forEach(([k,v])=>{const li=document.createElement('li'); li.textContent=`${k} · ${N(v)}원`; box.append(li)});
      if(!box.children.length){const li=document.createElement('li'); li.className='sub'; li.textContent='기록 없음'; box.append(li)}};
    top(bySup,'mo-sup'); top(byAcc,'mo-acc');
    st.textContent=(p.error?'구매 기록은 볼 권한이 없습니다. ':'')+(e.error?'경비는 볼 권한이 없습니다. ':'')+'구매는 취소를 빼고, 경비는 반려를 뺀 금액입니다 (원, 부가세 포함).'}
  window.monthlyOpen=function(){if(!moInit){moInit=true; const sel=$('mo-year'); const y=new Date().getFullYear(); [y,y-1].forEach(v=>{const o=document.createElement('option'); o.textContent=v; sel.append(o)}); sel.onchange=moLoad}
    return moLoad()};
})();
