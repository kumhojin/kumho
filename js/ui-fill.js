/* 금호정공 사내 업무 시스템 · 고객 재고 채우기 (재고 채워주기 고객: 거래처 관리에서 주문 방식 = 재고 채워주기)
   품목마다 약속한 최소 · 최대, 고객이 알려준 재고, 최근 판매(이카운트)를 보고 보낼 양을 제안 → 수주로 만들면 출하 계획표에 이어짐.
   DB: customer_stock (sql/erp_orders_stock_purchase_expense.sql) */
(function(){
  const $=id=>document.getElementById(id);
  const SB=()=>window.kumhoSB&&window.kumhoSB();
  const N=v=>v==null||v===''||isNaN(v)?'':Number(v).toLocaleString('ko-KR',{maximumFractionDigits:0});
  const isoD=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const today=()=>isoD(new Date()), plusDays=n=>isoD(new Date(Date.now()+n*864e5));
  const errMsg=e=>{const m=String(e&&e.message||e||''); return /permission|policy|row-level/i.test(m)?'권한이 없습니다. 자재 · 생산관리팀 보기+수정 권한이 필요합니다.':/fetch|network/i.test(m)?'인터넷 연결을 확인해 주세요.':m};
  const canEdit=()=>typeof canEditTeam==='function'&&canEditTeam('생산관리팀');
  const DAYS=30, COVER=7;   // 최근 30일 판매로 하루 평균, 고객 재고를 모를 때 7일치를 제안
  let custs=[], cur=null, rows=[], sales={}, ours={}, init=false;

  async function loadCustomers(){const r=await SB().from('partners').select('code,name,order_type,order_channel,active').eq('order_type','fill').order('name');
    custs=r.error?[]:r.data.filter(p=>p.active!==false); const sel=$('fl-cust'); sel.replaceChildren();
    if(!custs.length){const o=document.createElement('option'); o.value=''; o.textContent='재고 채워주기 고객이 없습니다'; sel.append(o); $('fl-none').hidden=false; return}
    $('fl-none').hidden=true; custs.forEach(p=>{const o=document.createElement('option'); o.value=p.code; o.textContent=p.name+(p.order_channel?` · ${p.order_channel}`:''); sel.append(o)});
    try{const last=localStorage.getItem('fillCust'); if(last&&custs.some(p=>p.code===last)) sel.value=last}catch(e){}}
  async function loadRows(){const st=$('fl-status'); cur=custs.find(p=>p.code===$('fl-cust').value)||null; rows=[]; sales={}; ours={};
    if(!cur){draw(); return} try{localStorage.setItem('fillCust',cur.code)}catch(e){}
    st.textContent='불러오는 중…';
    const [a,b,c]=await Promise.all([
      SB().from('customer_stock').select('*').eq('partner_code',cur.code).order('item_code'),
      SB().rpc('ec_group',{p_by:'item',p_kind:'판매',p_from:plusDays(-DAYS),p_to:today(),p_partner:cur.code,p_item:null,p_limit:500}),
      SB().from('stock_now').select('item_code,qty,as_of')]);
    if(a.error){st.textContent='불러오지 못했습니다: '+errMsg(a.error); return}
    rows=a.data||[]; (b.data||[]).forEach(x=>sales[x.k]=Number(x.qty)||0); (c.data||[]).forEach(x=>ours[x.item_code]=Number(x.qty)||0);
    $('fl-asof').textContent=c.data&&c.data[0]?`우리 재고 기준일 ${c.data[0].as_of}`:'';
    st.textContent=b.error?'최근 판매를 불러오지 못했습니다 (판매 내역 권한 필요). 고객 재고와 최소 · 최대로만 계산합니다.':''; draw()}
  // 보낼 양 제안: 고객 재고를 알면 최대까지 채움, 모르면 하루 평균 판매 × 7일
  function suggest(r){const avg=(sales[r.item_code]||0)/DAYS; const max=Number(r.max_qty), min=Number(r.min_qty), have=r.their_qty;
    let q=0, why='', flag='';
    if(have!=null&&r.max_qty!=null){q=Math.max(0,max-Number(have)); why=`최대 ${N(max)} − 고객 재고 ${N(have)}`; if(r.min_qty!=null&&Number(have)<=min) flag='low'}
    else if(avg>0){q=Math.ceil(avg*COVER); why=`하루 평균 ${N(avg)} × ${COVER}일`+(have==null?' (고객 재고 모름)':' (최대 미정)')}
    else why='판매 기록 · 고객 재고 없음';
    const stale=r.their_at&&((Date.now()-new Date(r.their_at))/864e5)>7;
    return {q,why,flag,avg,stale}}
  function draw(){const tb=$('fl-list'); tb.replaceChildren(); const ok=canEdit();
    let low=0, total=0;
    rows.forEach(r=>{const s=suggest(r), tr=document.createElement('tr'); if(s.flag==='low'){tr.className='late'; low++} total+=s.q;
      const td=(v,c)=>{const x=document.createElement('td'); if(v instanceof Node) x.append(v); else x.textContent=v==null?'':v; if(c) x.className=c; tr.append(x); return x};
      td(r.item_code,'nowrap'); td([r.item_name,r.spec].filter(Boolean).join(' · '));
      const num=(k,label)=>{if(!ok) return td(N(r[k]),'num'); const i=document.createElement('input'); i.type='number'; i.min='0'; i.value=r[k]==null?'':r[k]; i.style.width='90px'; i.setAttribute('aria-label',`${r.item_code} ${label}`);
        i.onchange=()=>save(r,{[k]:i.value===''?null:Number(i.value),...(k==='their_qty'?{their_at:today()}:{})}); return td(i,'num')};
      num('min_qty','최소'); num('max_qty','최대'); num('their_qty','고객 재고');
      td(r.their_at?(r.their_at+(s.stale?' (오래됨)':'')):'—','nowrap'+(s.stale?' twarn':''));
      td(N(sales[r.item_code]||0),'num'); td(N(ours[r.item_code]),'num');
      const sc=td('','num'); const b=document.createElement('b'); b.textContent=N(s.q); sc.append(b); const sm=document.createElement('small'); sm.className='sub'; sm.textContent=s.why; sc.append(document.createElement('br'),sm);
      if(s.q>(ours[r.item_code]||0)){const w=document.createElement('small'); w.className='sub twarn'; w.textContent=' · 우리 재고 부족'; sc.append(w)}
      const a=td('','nowrap');
      if(ok){const mk=document.createElement('button'); mk.type='button'; mk.className='ghost'; mk.textContent='수주로 만들기'; mk.disabled=!s.q; mk.onclick=()=>toOrder(r,s.q,mk);
        const del=document.createElement('button'); del.type='button'; del.className='ghost'; del.textContent='빼기';
        del.onclick=async()=>{if(del.dataset.c!=='1'){del.dataset.c='1'; del.textContent='빼기 확인'; return}
          const u=await SB().from('customer_stock').delete().eq('partner_code',r.partner_code).eq('item_code',r.item_code); if(u.error) $('fl-status').textContent='빼지 못했습니다: '+errMsg(u.error); loadRows()};
        a.append(mk,' ',del)}
      tb.append(tr)});
    $('fl-empty').hidden=!!rows.length||!cur;
    $('fl-sum').textContent=cur?`${rows.length}품목 · 최소 아래 ${low} · 제안 합계 ${N(total)}`:'';
    $('fl-addwrap').hidden=!ok||!cur; $('fl-pastewrap').hidden=!ok||!cur}
  async function save(r,patch){const u=await SB().from('customer_stock').update({...patch,updated_by:me.user,updated_at:new Date().toISOString()}).eq('partner_code',r.partner_code).eq('item_code',r.item_code);
    if(u.error){$('fl-status').textContent='저장하지 못했습니다: '+errMsg(u.error); return} Object.assign(r,patch); $('fl-status').textContent='저장했습니다.'; draw()}
  async function toOrder(r,q,btn){btn.disabled=true;
    const rec={order_no:`채움-${today().replace(/-/g,'')}`,ordered:today(),due:plusDays(1),partner_code:cur.code,partner_name:cur.name,item_code:r.item_code,item_name:r.item_name,spec:r.spec,qty:q,shipped:0,status:'접수',memo:'재고 채우기',author:me.user};
    const u=await SB().from('orders').insert(rec);
    $('fl-status').textContent=u.error?'수주를 만들지 못했습니다: '+errMsg(u.error):`${r.item_code} ${N(q)}개를 수주로 만들었습니다 (납기 내일). 수주 · 납기와 출하 계획표에서 이어서 하세요.`;
    if(u.error) btn.disabled=false; else btn.textContent='수주 만듦'}
  async function addItem(e){e.preventDefault(); const st=$('fl-status'); const code=$('fl-item').value.trim(); if(!code||!cur) return;
    let p=null; try{p=resolveProd(code).p}catch(x){}
    const rec={partner_code:cur.code,item_code:p?p.code:code,item_name:p?p.name:null,spec:p?p.spec:null,
      min_qty:$('fl-min').value===''?null:Number($('fl-min').value),max_qty:$('fl-max').value===''?null:Number($('fl-max').value),updated_by:me.user};
    if(rows.some(r=>r.item_code===rec.item_code)){st.textContent='이미 목록에 있는 품목입니다.'; return}
    const u=await SB().from('customer_stock').insert(rec); if(u.error){st.textContent='넣지 못했습니다: '+errMsg(u.error); return}
    $('fl-item').value=''; $('fl-min').value=''; $('fl-max').value=''; st.textContent='품목을 넣었습니다.'; loadRows()}
  // 고객이 보내 준 재고를 엑셀에서 두 칸(품목코드, 수량) 복사해 붙여넣기
  async function paste(){const st=$('fl-status'); const lines=$('fl-paste').value.split(/\r?\n/).map(l=>l.split(/\t|,|\s{2,}/).map(x=>x.trim())).filter(x=>x[0]&&x[1]!==undefined);
    const map=new Map(rows.map(r=>[r.item_code.toUpperCase(),r])); let ok=0, miss=[];
    for(const [c,q] of lines){const r=map.get(c.toUpperCase()); const n=Number(String(q).replace(/,/g,'')); if(!r||isNaN(n)){miss.push(c); continue}
      const u=await SB().from('customer_stock').update({their_qty:n,their_at:today(),updated_by:me.user,updated_at:new Date().toISOString()}).eq('partner_code',r.partner_code).eq('item_code',r.item_code); if(!u.error) ok++}
    st.textContent=`고객 재고 ${ok}품목을 오늘 날짜로 바꿨습니다.`+(miss.length?` 목록에 없거나 수량이 이상한 줄: ${miss.slice(0,8).join(', ')}${miss.length>8?' …':''}`:'');
    $('fl-paste').value=''; loadRows()}
  window.fillOpen=async function(){if(!init){init=true; $('fl-cust').onchange=loadRows; $('fl-addform').addEventListener('submit',addItem); $('fl-pastego').onclick=paste}
    await loadCustomers(); await loadRows()};
})();
