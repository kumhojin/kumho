/* 금호정공 사내 업무 시스템 · 자료 기준일 경고 (공통)
   이카운트에서 올린 재고 등이 며칠 전 기준인지 계산해서 화면에 붙임. 3일 넘으면 '오래됨'.
   일반 <script>로 불러옴. window.kumhoFresh 로 씀. 테스트: tests/freshness.test.mjs */
(function(){
  const OLD_DAYS=3;
  // 한국 시간 기준 오늘 날짜 (YYYY-MM-DD)
  function kstToday(now){const d=new Date((now==null?Date.now():now)+9*3600*1000); return d.toISOString().slice(0,10)}
  // asOf: 'YYYY-MM-DD' (또는 그 뒤에 시간이 붙은 문자열). 날짜가 아니면 null.
  function age(asOf,now){
    const m=String(asOf||'').match(/^(\d{4})-(\d{2})-(\d{2})/); if(!m) return null;
    const a=Date.UTC(+m[1],+m[2]-1,+m[3]); if(isNaN(a)) return null;
    const t=kstToday(now).split('-').map(Number), b=Date.UTC(t[0],t[1]-1,t[2]);
    const days=Math.round((b-a)/86400000);
    const old=days>OLD_DAYS;
    const text=days<0?'앞날짜':days===0?'오늘':days===1?'어제':`${days}일 전`;
    return {asOf:m[0],days,old,text,label:`${m[0]} 기준 (${text})${old?' — 오래된 숫자입니다. 이카운트 재고를 다시 올려 주세요.':''}`};
  }
  const api={age,kstToday,OLD_DAYS};
  if(typeof window!=='undefined') window.kumhoFresh=api;
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
})();
