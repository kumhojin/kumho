/* 금호정공 사내 업무 시스템 · 자료 기준일 경고 (공통)
   이카운트에서 올린 재고 등이 며칠 전 기준인지 계산해서 화면에 붙임.
   - 3일 넘으면 '오래됨'. 3일은 임시 화면 기준값이며 회사 규정으로 정해진 값이 아님 (바꾸려면 OLD_DAYS).
   - 앞날짜(오늘보다 뒤)는 '날짜 확인 필요'. 없는 날짜(2026-02-30 등)는 null.
   - warn: 화면에서 빨간 표시 · 경고 줄을 띄울지 (오래됨 또는 앞날짜)
   일반 <script>로 불러옴. window.kumhoFresh 로 씀. 테스트: tests/freshness.test.mjs */
(function(){
  const OLD_DAYS=3; // 임시 기준 (회사 규정 아님)
  // 한국 시간 기준 오늘 날짜 (YYYY-MM-DD)
  function kstToday(now){const d=new Date((now==null?Date.now():now)+9*3600*1000); return d.toISOString().slice(0,10)}
  // 'YYYY-MM-DD'를 UTC 자정 ms로. 없는 날짜(2월 30일 등)는 null.
  function dayMs(y,mo,d){const t=Date.UTC(y,mo-1,d), x=new Date(t);
    return (x.getUTCFullYear()===y&&x.getUTCMonth()===mo-1&&x.getUTCDate()===d)?t:null}
  // asOf: 'YYYY-MM-DD' (또는 그 뒤에 시간이 붙은 문자열). 날짜가 아니면 null.
  function age(asOf,now){
    const m=String(asOf||'').match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/); if(!m) return null;
    const a=dayMs(+m[1],+m[2],+m[3]); if(a==null) return null;
    const t=kstToday(now).split('-').map(Number), b=Date.UTC(t[0],t[1]-1,t[2]);
    const days=Math.round((b-a)/86400000);
    const future=days<0, old=days>OLD_DAYS, warn=old||future;
    const text=future?'앞날짜':days===0?'오늘':days===1?'어제':`${days}일 전`;
    const msg=future?'기준일이 오늘보다 뒤입니다. 날짜를 확인해 주세요.':old?'오래된 숫자입니다. 이카운트 재고를 다시 올려 주세요.':'';
    return {asOf:m[0].slice(0,10),days,old,future,warn,text,msg,label:`${m[0].slice(0,10)} 기준 (${text})${msg?' — '+msg:''}`};
  }
  // 화면용: 비어 있으면 null, 없는 날짜·형식 오류면 '날짜 확인 필요'로 경고
  function status(asOf,now){if(asOf==null||String(asOf).trim()==='') return null; const a=age(asOf,now); if(a) return a;
    const s=String(asOf).slice(0,20); return {asOf:s,days:null,old:false,future:false,invalid:true,warn:true,text:'날짜 오류',msg:'기준일이 올바른 날짜가 아닙니다. 날짜를 확인해 주세요.',label:`${s} 기준 (날짜 오류) — 기준일이 올바른 날짜가 아닙니다. 날짜를 확인해 주세요.`}}
  const api={age,status,kstToday,OLD_DAYS};
  if(typeof window!=='undefined') window.kumhoFresh=api;
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
})();
