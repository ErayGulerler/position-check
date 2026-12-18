'use strict';
// Reject unexpected layouts, unsupported currencies, missing sections and partial loads.
function check(view, at){
  function requireOK(ok,reason){if(!ok) throw new Error(reason)}
  const usd=s=>{
    requireOK(/^\$([0-9]+|[0-9]{1,3}(,[0-9]{3})+)(\.[0-9]{1,2})?$/.test(s),'Waiting for USD totals');
    const cents=Math.round(Number(s.slice(1).replace(/,/g,''))*100);
    requireOK(Number.isSafeInteger(cents),'Invalid value');
    return cents;
  };
  requireOK(view&&Array.isArray(view.tables),'Missing tables');
  const brokerageOnly=view.tables.length===2 && view.cfds===null;
  requireOK(brokerageOnly||view.tables.length===4,'Open the supported All accounts view');
  const broker=usd(view.brokerage),cfd=brokerageOnly?0:usd(view.cfds),total=usd(view.total);
  requireOK(Math.abs(broker+cfd-total)<=1,'Account totals do not reconcile');
  function parse(i,columns){
    const [heads,...rows]=view.tables[i];
    requireOK(heads&&columns.every(col=>heads.filter(h=>h===col).length===1),'Check English table columns');
    return rows.map(row=>Object.fromEntries(columns.map(col=>{
      const s=row[heads.indexOf(col)];
      requireOK(typeof s==='string'&&s.length>0&&s.length<200,'Incomplete row');
      return [col,s];
    })));
  }
  function cash(i){
    const rows=parse(i,['Cash','Total','Available to invest']);
    requireOK(rows.length===1&&rows[0].Cash==='Cash balance','Cash table missing');
    return {balance:usd(rows[0].Total)/100,available:usd(rows[0]['Available to invest'])/100};
  }
  const bCash=cash(0), cCash=brokerageOnly?null:cash(2);
  const position=(row,isCFD)=>{
    const parts=row.Quantity.match(/^((?:[0-9]{1,15}|[0-9]{1,3}(?:,[0-9]{3}){1,4})(?:\.[0-9]{1,18})?)\s+([A-Z0-9][A-Z0-9./_-]{0,24}(?::CFD)?)$/);
    requireOK(parts&&Number(parts[1].replace(/,/g,''))>0,'Missing quantity');
    const [_,quantity,ticker]=parts;
    const price=row[isCFD?'Open price':'Avg price'];
    const current=row['Current price'];
    requireOK([price,current,row['Unrealized P&L']].every(v=>/\d/.test(v)&&!/[a-z]{4}|[<>]/i.test(v)),'Missing price or return');
    const common={ticker,quantity:quantity.replace(/,/g,''),name:row.Asset,current_price:current,unrealized_pnl_display:row['Unrealized P&L']};
    if(isCFD){
      requireOK(/^(Buy|Sell)$/.test(row.Direction)&&ticker.endsWith(':CFD'),'Unexpected CFD row');
      return {...common,direction:row.Direction,open_price:price,exposure_usd:usd(row.Exposure)/100,margin_usd:usd(row.Margin)/100};
    }
    requireOK(!ticker.endsWith(':CFD'),'CFD in brokerage table');
    return {...common,type:row.Type,average_price:price,value_usd:usd(row.Value)/100,allocation:row.Allocation};
  };
  const shared=['Asset','Quantity','Current price','Unrealized P&L'];
  const stocks=parse(1,[...shared,'Type','Avg price','Value','Allocation']).map(r=>position(r,false));
  const contracts=brokerageOnly?[]:parse(3,[...shared,'Open price','Direction','Exposure','Margin']).map(r=>position(r,true));
  requireOK(stocks.length&&(brokerageOnly||contracts.length),'No visible positions in an expected section');
  requireOK(new Set(stocks.map(s=>s.ticker)).size===stocks.length,'Duplicate asset rows');
  const difference=stocks.reduce((a,x)=>a+Math.round(x.value_usd*100),Math.round(bCash.balance*100))-broker;
  requireOK(Math.abs(difference)<=Math.ceil((stocks.length+1)/2),'Incomplete holdings or moving prices');
  return {schema:1,observed_at:at,source:'Revolut Invest / Home / All accounts',currency:'USD',total_usd:total/100,
    brokerage:{total_usd:broker/100,cash_usd:bCash,positions:stocks},
    cfds:{account_value_usd:brokerageOnly?null:cfd/100,cash_usd:cCash,positions:contracts},
    checks:{brokerage_difference_cents:difference,combined_difference_cents:broker+cfd-total},
    note:'Page observation time, not a quote timestamp. CFD exposure is separate from account value. Do not add exposure to the total. Prices retain their original currency.'};
}
if(typeof module!=='undefined') module.exports=check;
