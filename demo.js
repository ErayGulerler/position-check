'use strict';
// Local fixtures only. Each run starts with an empty display.
const $=id=>document.getElementById(id);
const fmt=x=>x.toLocaleString('en-US',{style:'currency',currency:'USD'});
function example(update){
 const change=update?120:0;
 const cash=['Cash','Total','Available to invest'];
 return {brokerage:fmt(9200+change),cfds:'$800.00',total:fmt(10000+change),tables:[
  [cash,['Cash balance','$200.00','$200.00']],
  [['Asset','Type','Quantity','Avg price','Current price','Value','Unrealized P&L','Allocation'],
   ['Cedar Labs','EQUITY','60 DEMO-A','$72.00',fmt(90+change/60),fmt(5400+change),fmt(1080+change),'59%'],
   ['Delta Fabric','EQUITY','90 DEMO-B','$39.00','$40.00','$3,600.00','$90.00','39%']],
  [cash,['Cash balance','$0','$0']],
  [['Asset','Direction','Quantity','Open price','Current price','Exposure','Margin','Unrealized P&L'],
   ['Example CFD','Buy','10 DEMO-C:CFD','$191','$200','$2,000','$400','$90']]]};
}
function line(parent,style,label,value){
 const row=document.createElement('div');
 const result=document.createElement('strong');
 row.className=style;
 row.textContent=label;
 result.textContent=value;
 row.append(result);
 $(parent).append(row);
}
function count(rows){
 return rows.length+(rows.length===1?' visible row':' visible rows');
}
function run(mode){
 for(const id of ['total','broker','cfd'])$(id).textContent='—';
 for(const id of ['stocks','contracts','stamp'])$(id).textContent='';
 $('assets').replaceChildren();
 $('checks').replaceChildren();
 $('empty').hidden=false;
 for(const b of document.querySelectorAll('button'))b.setAttribute('aria-pressed',String(mode===b.dataset.test));

 const locked=mode==='expired';
 let result;
 if(!locked){
  const view=example(mode==='update');
  if(mode==='partial')view.tables[1].pop();
  try{result=check(view,mode==='update'?'09:45':'09:30');}
  catch{result=null;}
 }
 const passed=Boolean(result);
 $('state').className=passed?'':'warn';
 $('state').textContent=passed?'Account totals matched':locked?'Session locked':'Check failed';
 $('stamp').textContent=passed?'Demo time · '+result.observed_at:'Results cleared';
 line('checks',locked?'check warn':'check','Portfolio view',locked?'Locked':'Available');
 line('checks',passed?'check':'check skip','Account totals',passed?'Matched':locked?'Skipped':'Withheld');
 line('checks',passed?'check':locked?'check skip':'check warn','Holdings plus cash',passed?'Matched':locked?'Skipped':'Failed');
 if(!passed){
  $('reason').textContent=locked?'The session is locked. No account data was read.':'A brokerage holding is missing. The visible holdings and cash no longer add up to the account value.';
  return;
 }
 $('total').textContent=fmt(result.total_usd);
 $('broker').textContent=fmt(result.brokerage.total_usd);
 $('cfd').textContent=fmt(result.cfds.account_value_usd);
 $('stocks').textContent=count(result.brokerage.positions);
 $('contracts').textContent=count(result.cfds.positions);
 $('empty').hidden=true;
 for(const p of result.brokerage.positions)line('assets','row',p.name,fmt(p.value_usd));
 line('assets','row','Cash',fmt(result.brokerage.cash_usd.balance));
 $('reason').textContent='Brokerage and CFD account values add up to the combined total. CFD exposure is excluded.';
}
run('valid');
for(const b of document.querySelectorAll('button'))b.onclick=()=>run(b.dataset.test);
