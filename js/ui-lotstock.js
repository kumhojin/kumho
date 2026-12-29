/* 금호정공 사내 업무 시스템 · LOT별 재고 · 보관기한 · 재고 실사(순환)
   LOT별 재고: 제품창고 현재 재고(이카운트 창고별재고)를, 가져온 생산입고의 최근 LOT부터 채워 나눔 (먼저 만든 것부터 나갔다고 봄).
   LOT 만든 날 = 그 품목 · LOT의 첫 생산입고 날짜. 보관기한 12개월: 11개월부터 경고, 12개월이면 출하 금지.
   재고 실사: 날마다 몇 품목을 세고 이카운트 재고와 차이를 기록 (cycle_counts). */
(function(){
  const $=id=>document.getElementById(id);
  const SB=()=>window.kumhoSB&&window.kumhoSB();
  const N=v=>v==null||v===''||isNaN(v)?'':Number(v).toLocaleString('ko-KR',{maximumFractionDigits:0});
  const isoD=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const today=()=>isoD(new Date());
  const errMsg=e=>{const m=String(e&&e.message||e||''); return /permission|policy|row-level/i.test(m)?'권한이 없습니다.':/fetch|network/i.test(m)?'인터넷 연결을 확인해 주세요.':m};
  const WARN=11, LIMIT=12, WH='제품창고';
  const months=d=>{const a=new Date(d), b=new Date(); return (b.getFullYear()-a.getFullYear())*12+(b.getMonth()-a.getMonth())-(b.getDate()<a.getDate()?1:0)};
  const lotOf=x=>{const e=x.extra||{}; return String(e.LOT||e.lot||e['로트']||x.memo||'').trim()};

  // ================= LOT별 재고 · 보관기한 =================
  let lsRows=[], lsF='warn', lsInit=false, firstData=null;
  async function fetchAll(q){const out=[]; for(let f=0;f<20000;f+=1000){const r=await q().range(f,f+999); if(r.error) throw r.error; out.push(...r.data); if(r.data.length<1000) break} return out}
  async function lsLoad(){const st=$('ls-status'); st.textContent='계산하는 중…';
    try{const [pr,wh]=await Promise.all([
        fetchAll(()=>SB().from('ec_lines').select('item_code,item_name,spec,doc_date,qty,wh,memo,extra').eq('kind','생산입고').order('doc_date',{ascending:true})),
        fetchAll(()=>SB().from('stock_wh').select('item_code,item_name,spec,qty,as_of').eq('wh',WH))]);
      firstData=pr.length?pr[0].doc_date:null;
      // 품목 · LOT: 처음 생산입고 날짜(만든 날), 제품창고로 들어온 수량과 날짜
      const born={}, intoWh={};
      pr.forEach(x=>{const lot=lotOf(x)||'(LOT 없음)', k=x.item_code+'|'+lot; if(!born[k]||x.doc_date<born[k]) born[k]=x.doc_date;
        if(x.wh===WH){(intoWh[x.item_code]=intoWh[x.item_code]||{}); const m=intoWh[x.item_code]; m[lot]=m[lot]||{lot,qty:0,last:x.doc_date}; m[lot].qty+=Number(x.qty)||0; if(x.doc_date>m[lot].last) m[lot].last=x.doc_date}});
      lsRows=[];
      wh.forEach(s=>{let left=Number(s.qty)||0; if(left<=0) return;
        const lots=Object.values(intoWh[s.item_code]||{}).sort((a,b)=>b.last.localeCompare(a.last));   // 최근에 들어온 LOT부터
        for(const l of lots){if(left<=0) break; const take=Math.min(left,l.qty); left-=take; const d=born[s.item_code+'|'+l.lot]||l.last;
          lsRows.push({code:s.item_code,name:s.item_name,spec:s.spec,lot:l.lot,qty:take,made:d,age:months(d)})}
        if(left>0) lsRows.push({code:s.item_code,name:s.item_name,spec:s.spec,lot:'—',qty:left,made:null,age:null})});
      $('ls-asof').textContent=`제품창고 재고 ${wh[0]?wh[0].as_of:'—'} 기준 · 생산입고 ${firstData||'—'}부터 가져온 것으로 계산`;
      st.textContent=''; lsDraw()}
    catch(e){st.textContent='계산하지 못했습니다: '+errMsg(e)+' (판매 내역 · 자료 가져오기 권한과 안전재고 권한이 필요합니다)'}}
  const stateOf=r=>r.age==null?'unknown':r.age>=LIMIT?'over':r.age>=WARN?'warn':'ok';
  const LBL={over:'출하 금지 (12개월 넘음)',warn:'곧 기한 (11개월 넘음)',unknown:'만든 날 모름',ok:'정상'};
  function lsDraw(){const cnt={over:0,warn:0,unknown:0,ok:0}, q={over:0,warn:0,unknown:0,ok:0};
    lsRows.forEach(r=>{const s=stateOf(r); cnt[s]++; q[s]+=r.qty});
    const tabs=$('ls-tabs'); tabs.replaceChildren();
    [['warn','기한 경고 · 금지'],['unknown','만든 날 모름'],['all','전체']].forEach(([k,t])=>{const n=k==='warn'?cnt.over+cnt.warn:k==='unknown'?cnt.unknown:lsRows.length;
      const b=document.createElement('button'); b.type='button'; b.setAttribute('role','tab'); b.setAttribute('aria-selected',lsF===k); b.textContent=`${t} ${n}`; b.onclick=()=>{lsF=k; lsDraw()}; tabs.append(b)});
    const s=($('ls-q').value||'').trim().toLowerCase();
    const list=lsRows.filter(r=>(lsF==='all'||(lsF==='warn'?['over','warn'].includes(stateOf(r)):stateOf(r)===lsF))&&(!s||[r.code,r.name,r.lot].some(v=>String(v||'').toLowerCase().includes(s))))
      .sort((a,b)=>(b.age??-1)-(a.age??-1)||a.code.localeCompare(b.code));
    const tb=$('ls-list'); tb.replaceChildren();
    list.slice(0,800).forEach(r=>{const tr=document.createElement('tr'), st=stateOf(r); if(st==='over') tr.className='late'; else if(st==='warn') tr.className='soon';
      [r.code,[r.name,r.spec].filter(Boolean).join(' · '),r.lot,N(r.qty),r.made||'—',r.age==null?'—':r.age+'개월',LBL[st]].forEach((v,i)=>{const td=document.createElement('td'); td.textContent=v; if(i===3||i===5) td.className='num'; if(i===0||i===4) td.className='nowrap'; tr.append(td)});
      tb.append(tr)});
    $('ls-empty').hidden=!!list.length;
    $('ls-sum').textContent=`출하 금지 ${cnt.over}줄 (${N(q.over)}개) · 경고 ${cnt.warn}줄 (${N(q.warn)}개) · 만든 날 모름 ${N(q.unknown)}개`+(list.length>800?' · 800줄까지만 보여 줍니다':'');
    $('ls-hint').hidden=!(q.unknown>0)}
  window.lotStockOpen=function(){if(!lsInit){lsInit=true; let t; $('ls-q').addEventListener('input',()=>{clearTimeout(t); t=setTimeout(lsDraw,250)}); $('ls-reload').onclick=lsLoad}
    return lsLoad()};

  // ================= 재고 실사 (순환) =================
  let ccStock=[], ccRecent=[], ccInit=false;
  const PER_DAY=5;
  async function ccLoad(){const st=$('cc-status'); st.textContent='불러오는 중…';
    try{const [a,b]=await Promise.all([fetchAll(()=>SB().from('stock_wh').select('item_code,item_name,spec,wh,qty,as_of')),
        SB().from('cycle_counts').select('*').order('created_at',{ascending:false}).limit(1000)]);
      if(b.error) throw b.error; ccStock=a.filter(x=>Number(x.qty)!==0); ccRecent=b.data||[]; st.textContent=''; ccDraw()}
    catch(e){st.textContent='불러오지 못했습니다: '+errMsg(e)}}
  // 오늘 셀 품목: 최근 60일에 안 센 것 중 재고가 많은 것부터, 날짜로 돌려가며
  function todayPicks(){const since=Date.now()-60*864e5, done=new Set(ccRecent.filter(c=>new Date(c.created_at)>since).map(c=>c.item_code+'|'+c.wh));
    const pool=ccStock.filter(x=>!done.has(x.item_code+'|'+x.wh)).sort((a,b)=>Math.abs(b.qty)-Math.abs(a.qty));
    if(!pool.length) return []; const day=Math.floor(Date.now()/864e5), start=(day*PER_DAY)%pool.length;
    return Array.from({length:Math.min(PER_DAY,pool.length)},(_,i)=>pool[(start+i)%pool.length])}
  function ccDraw(){const ok=typeof canEditTeam==='function'&&canEditTeam('생산관리팀');
    const pk=$('cc-picks'); pk.replaceChildren();
    todayPicks().forEach(x=>{const b=document.createElement('button'); b.type='button'; b.className='qchip'; b.textContent=`${x.item_code} · ${x.wh}`; b.title=[x.item_name,x.spec].filter(Boolean).join(' · ');
      b.onclick=()=>{$('cc-item').value=x.item_code; $('cc-wh').value=x.wh; $('cc-qty').focus(); ccHint()}; pk.append(b)});
    if(!pk.children.length){const s=document.createElement('span'); s.className='qhint'; s.textContent='최근 60일 안에 재고가 있는 품목을 다 셌습니다.'; pk.append(s)}
    const whs=[...new Set(ccStock.map(x=>x.wh))].sort(); const sel=$('cc-wh'); const v=sel.value; sel.replaceChildren(); whs.forEach(w=>{const o=document.createElement('option'); o.textContent=w; sel.append(o)}); if(v) sel.value=v;
    $('cc-form').hidden=!ok;
    // 정확도: 차이 0이면 맞음, 차이가 2% 이내면 거의 맞음
    const tb=$('cc-list'); tb.replaceChildren(); const byMonth={};
    ccRecent.forEach(c=>{const d=Number(c.counted_qty)-Number(c.ecount_qty||0), base=Math.max(1,Math.abs(Number(c.ecount_qty)||0)), good=Math.abs(d)/base<=0.02;
      const m=c.counted_on.slice(0,7); byMonth[m]=byMonth[m]||{n:0,good:0}; byMonth[m].n++; if(good) byMonth[m].good++;
      if(tb.children.length>=200) return; const tr=document.createElement('tr'); if(!good) tr.className='soon';
      [c.counted_on,c.item_code,[c.item_name,c.spec].filter(Boolean).join(' · '),c.wh+(c.location?` · ${c.location}`:''),N(c.counted_qty),N(c.ecount_qty),(d>0?'+':'')+N(d),c.counted_by||'',c.memo||''].forEach((v,i)=>{const td=document.createElement('td'); td.textContent=v; if(i>=4&&i<=6) td.className='num'; tr.append(td)});
      tb.append(tr)});
    $('cc-empty').hidden=!!ccRecent.length;
    const ms=Object.keys(byMonth).sort().slice(-6); $('cc-acc').textContent=ms.length?'월별 정확도 (차이 2% 이내): '+ms.map(m=>`${m} ${Math.round(byMonth[m].good/byMonth[m].n*100)}% (${byMonth[m].n}건)`).join(' · '):''}
  function ccHint(){const x=ccStock.find(s=>s.item_code===$('cc-item').value.trim()&&s.wh===$('cc-wh').value);
    $('cc-ec').textContent=x?`이카운트 재고 ${N(x.qty)} (${x.as_of} 기준) · ${[x.item_name,x.spec].filter(Boolean).join(' · ')}`:'이 창고에 이카운트 재고가 없는 품목입니다 (0으로 비교).'}
  async function ccSave(e){e.preventDefault(); const st=$('cc-status'); const code=$('cc-item').value.trim(), wh=$('cc-wh').value, q=$('cc-qty').value;
    if(!code||q===''){st.textContent='품목코드와 센 수량을 넣어 주세요.'; return}
    const x=ccStock.find(s=>s.item_code===code&&s.wh===wh); let p=null; try{p=resolveProd(code).p}catch(err){}
    const rec={counted_on:today(),item_code:code,item_name:x?x.item_name:(p&&p.name)||null,spec:x?x.spec:(p&&p.spec)||null,wh,location:$('cc-loc').value.trim()||null,counted_qty:Number(q),ecount_qty:x?Number(x.qty):0,memo:$('cc-memo').value.trim()||null,counted_by:me.user};
    const u=await SB().from('cycle_counts').insert(rec); if(u.error){st.textContent='저장하지 못했습니다: '+errMsg(u.error); return}
    const d=rec.counted_qty-rec.ecount_qty; st.textContent=`저장했습니다. 차이 ${(d>0?'+':'')+N(d)}`+(d?' — 차이가 크면 이카운트 재고 조정을 검토하세요.':' — 이카운트와 같습니다.');
    ['cc-item','cc-qty','cc-loc','cc-memo'].forEach(id=>$(id).value=''); $('cc-ec').textContent=''; ccLoad()}
  window.cycleOpen=function(){if(!ccInit){ccInit=true; $('cc-form').addEventListener('submit',ccSave); $('cc-item').addEventListener('change',ccHint); $('cc-wh').addEventListener('change',ccHint)}
    return ccLoad()};
})();
