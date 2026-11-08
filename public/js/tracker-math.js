// NFL Bet Tracker: deterministic monetary calculations in integer cents.
// Supabase has an equivalent generated-column function, so client overrides can
// never secretly rewrite ledger totals.
const n = (x) => typeof x === 'number' && Number.isSafeInteger(x);
export function dollarsToCents(raw) {
  const s = String(raw ?? '').trim().replace(/^\$/,'');
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [major, fraction=''] = s.split('.');
  const v = Number(major)*100+Number((fraction+'00').slice(0,2));
  return Number.isSafeInteger(v) ? v : null;
}
export function centsToDollars(cents) { return (cents/100).toFixed(2); }
export function validOdds(odds) {
  return Number.isSafeInteger(odds) && ((odds>=100 && odds<=100000) || (odds<=-100 && odds>=-100000));
}
export function expectedPayoutCents(stake, odds, status='win') {
  if (!n(stake)||stake<0 || !validOdds(odds)) return null;
  if (status==='pending') return null;
  if(status==='loss') return 0;
  if(status==='push'||status==='void')return stake;
  if(status!=='win')return null;
  const a=BigInt(stake), numerator=BigInt(odds>0?odds:100),
    denominator=BigInt(odds>0?100:-odds);
  const profit=(2n*a*numerator+denominator)/(2n*denominator);
  const gross=a+profit;
  return gross<=BigInt(Number.MAX_SAFE_INTEGER)?Number(gross):null;
}
export function payoutCents(bet) {
  if(bet.status==='pending')return null;
  // Persisted canonical amounts are generated in PostgreSQL. Trust them
  // instead of recalculating previously settled account records in JavaScript.
  if(bet.payout_cents!==null&&bet.payout_cents!==undefined)return Number(bet.payout_cents);
  if(bet.actual_return_cents!==null&&bet.actual_return_cents!==undefined)return Number(bet.actual_return_cents);
  return expectedPayoutCents(Number(bet.stake_cents),Number(bet.american_odds),bet.status);
}
export function profitCents(bet) {
  if(bet.status==='pending') return 0;
  if(bet.net_cents!==null&&bet.net_cents!==undefined)return Number(bet.net_cents);
  const gross=payoutCents(bet);return gross===null?null:gross-Number(bet.stake_cents);
}
export function rowIsValid(bet){
  const date=/^\d{4}-\d{2}-\d{2}$/;
  if(!date.test(bet.placed_on||'')||!date.test(bet.settled_on||'')&&bet.status!=='pending') return false;
  if(!n(bet.stake_cents)||bet.stake_cents<=0||!validOdds(bet.american_odds))return false;
  if(!['spread','moneyline','total','player_prop','parlay','other'].includes(bet.market))return false;
  if(!['pending','win','loss','push','void','cashout','partial'].includes(bet.status))return false;
  if(bet.status==='pending'&&(bet.settled_on||bet.actual_return_cents!=null))return false;
  if(['cashout','partial'].includes(bet.status)&&bet.actual_return_cents==null)return false;
  if(bet.actual_return_cents!=null&&(!n(bet.actual_return_cents)||bet.actual_return_cents<0||!bet.override_reason?.trim()))return false;
  return true;
}
const signedCash=(f)=>f.type==='withdrawal'?-Number(f.amount_cents):Number(f.amount_cents);
// Cash available = initial + deposits/bonuses - withdrawals
//                  + settled net P/L - stakes reserved on pending bets.
// Equity = available cash + pending stakes. No "reconciliation" fudge factor.
export function trackerSummary(bets=[],books=[],cashflows=[]) {
  const perBook=new Map(books.map(b=>[b.id,{
    id:b.id,name:b.name,opening:Number(b.opening_cents),cashflows:0,
    pnl:0,atRisk:0,stakes:0,wagerCount:0,wins:0,losses:0,pushes:0,
    available:0,equity:0
  }]));
  let wins=0,losses=0,pushes=0,closed=0,handle=0,pnl=0,atRisk=0;
  const monthMap=new Map(),typeMap=new Map(),events=[];
  for(const f of cashflows){
    const b=perBook.get(f.book_id);if(b)b.cashflows+=signedCash(f);
  }
  for(const bet of bets){
    const book=perBook.get(bet.book_id);if(!book)continue;
    book.wagerCount++;
    const st=Number(bet.stake_cents);
    book.stakes+=st;
    if(bet.status==='pending') {atRisk+=st;book.atRisk+=st;continue;}
    const gain=profitCents(bet);
    if(gain===null)continue;
    closed++;handle+=st;pnl+=gain;book.pnl+=gain;
    if(bet.status==='win') {wins++;book.wins++;}
    else if(bet.status==='loss'){losses++;book.losses++;}
    else if(['push','void'].includes(bet.status)){pushes++;book.pushes++;}
    const key=(bet.settled_on||bet.placed_on||'').slice(0,7);
    monthMap.set(key,(monthMap.get(key)||0)+gain);
    const type=bet.market;
    const stat=typeMap.get(type)||{type,pnl:0,count:0};
    stat.pnl+=gain;stat.count++;typeMap.set(type,stat);
    events.push({day:bet.settled_on||bet.placed_on,profit:gain,id:bet.id||''});
  }
  let cash=0,equity=0;
  for(const b of perBook.values()){
    b.available=b.opening+b.cashflows+b.pnl-b.atRisk;
    b.equity=b.available+b.atRisk;
    cash+=b.available;equity+=b.equity;
  }
  events.sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id));
  let running=0;
  const curve=[{day:'Start',value:0}];
  for(const e of events){running+=e.profit;curve.push({day:e.day,value:running});}
  const months=[...monthMap].sort(([a],[b])=>a.localeCompare(b)).map(([month,value])=>({month,value}));
  const types=[...typeMap.values()].sort((a,b)=>b.count-a.count);
  const winRate=(wins+losses)>0?wins/(wins+losses):null;
  return {cash,equity,atRisk,pnl,closed,handle,wins,losses,pushes,winRate,
    roi:handle>0?pnl/handle:null,perBook:[...perBook.values()],months,types,curve};
}
