// Score-only challenger. All selection uses 2021–23 expanding folds; no odds
// or 2024+ labels enter coefficients, selection, or uncertainty estimates.
const F = n => typeof n === 'number' && Number.isFinite(n);
const cap = (n,a,b)=>Math.max(a,Math.min(b,n));
const avg = xs => xs.length ? xs.reduce((s,x)=>s+x,0)/xs.length : null;
const rmse = xs => xs.length ? Math.sqrt(avg(xs.map(x=>x*x))) : null;
const rounded = n => F(n) ? +n.toFixed(2) : null;
const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
export function unpackFreeGames(ds) {
 if(!Array.isArray(ds?.fields)||!Array.isArray(ds?.rows))return [];
 return ds.rows.map(r=>Object.fromEntries(ds.fields.map((k,i)=>[k,r[i]])))
  .filter(g=>g?.id&&validDate(g.d)&&Number.isInteger(g.s)&&typeof g.h==='string'&&typeof g.a==='string'&&g.h&&g.a&&g.h!==g.a);
}
function weighted(xs){let sum=0,w=0,k=1;for(let i=xs.length-1;i>=0;i--){sum+=xs[i]*k;w+=k;k*=.84;}return w?sum/w:null;}
function teamForm(ctx,code,season,date,baseline){
 const past=(ctx.byTeam.get(code)||[]).filter(r=>r.d<date&&(r.s===season||r.s===season-1));
 const recent=past.filter(r=>r.s===season).slice(-8),previous=past.filter(r=>r.s===season-1).slice(-5);
 const strength=cap(recent.length/(recent.length+3),0,.82),priorWeight=Math.min(.3,previous.length*.06);
 const value=key=>{
  const old=weighted(previous.map(r=>r[key]));
  const prior=old==null?baseline:baseline*(1-priorWeight)+old*priorWeight;
  return recent.length?strength*weighted(recent.map(r=>r[key]))+(1-strength)*prior:prior;
 };
 const last=past.at(-1),days=last?(Date.parse(date)-Date.parse(last.d))/86400000:7;
 return {off:value('forPts'),allowed:value('againstPts'),games:recent.length,rest:cap(days-7,-7,7)};
}
function inputs(ctx,g){
 if(!g?.id||!validDate(g.d)||!g.h||!g.a||g.h===g.a)return null;
 const season=Number.isInteger(g.s)?g.s:Number(String(g.id).slice(0,4));
 if(!Number.isInteger(season))return null;
 // A moving league prior is as-of the target date, including during development.
 const past=ctx.completed.filter(r=>r.d<g.d&&r.s>=season-2);
 const baseline=avg(past.map(r=>(r.hs+r.as)/2))??22;
 const home=teamForm(ctx,g.h,season,g.d,baseline),away=teamForm(ctx,g.a,season,g.d,baseline);
 const H=g.n?0:1;
 return {home,away,baseline,season,
  margin:[H,(home.off-away.off)/10,(away.allowed-home.allowed)/10,(home.rest-away.rest)/7],
  total:[1,(home.off+away.off-2*baseline)/10,(home.allowed+away.allowed-2*baseline)/10]};
}
const LEGACY={margin:[.15,.5,.5,0],total:[0,.5,.5],kind:'baseline'};
function dot(a,b){return a.reduce((s,x,i)=>s+x*b[i],0);}
function estimate(x,model){return {margin:10*dot(x.margin,model.margin),total:2*x.baseline+10*dot(x.total,model.total)};}
// Small positive-ridge normal equations, solved with partial pivoting.
function fit(rows,key,lambda){
 const n=rows[0].x[key].length;
 const a=Array.from({length:n},()=>Array(n+1).fill(0));
 for(const {g,x} of rows){
  const v=x[key],target=key==='margin'?(g.hs-g.as)/10:(g.hs+g.as-2*x.baseline)/10;
  for(let i=0;i<n;i++){for(let j=0;j<n;j++)a[i][j]+=v[i]*v[j];a[i][n]+=v[i]*target;}
 }
 for(let i=0;i<n;i++)a[i][i]+=lambda*rows.length;
 for(let i=0;i<n;i++){
  let pivot=i;for(let j=i+1;j<n;j++)if(Math.abs(a[j][i])>Math.abs(a[pivot][i]))pivot=j;
  [a[i],a[pivot]]=[a[pivot],a[i]];
  const div=a[i][i];if(!(Math.abs(div)>1e-12))return LEGACY[key];
  for(let k=i;k<=n;k++)a[i][k]/=div;
  for(let j=0;j<n;j++)if(j!==i){const v=a[j][i];for(let k=i;k<=n;k++)a[j][k]-=v*a[i][k];}
 }
 return a.map(r=>r[n]);
}
export function createScoreContext(ds,artifact=null){
 const seen=new Set();
 const completed=unpackFreeGames(ds).filter(g=>(g.t==='R'||g.t==='P')&&F(g.hs)&&F(g.as)&&g.hs>=0&&g.as>=0)
  .sort((a,b)=>a.d.localeCompare(b.d)||a.id.localeCompare(b.id)).filter(g=>!seen.has(g.id)&&seen.add(g.id));
 const byTeam=new Map();
 for(const g of completed)for(const [team,forPts,againstPts] of [[g.h,g.hs,g.as],[g.a,g.as,g.hs]]){
  if(!byTeam.has(team))byTeam.set(team,[]);
  byTeam.get(team).push({s:g.s,d:g.d,forPts,againstPts});
 }
 const ctx={completed,byTeam,marginSd:14.5,totalSd:13.7,model:{...LEGACY},trainingSelection:{}};
 if(artifact?.version==='score-ridge-v2'&&artifact.model?.margin?.length===4&&artifact.model?.total?.length===3&&
  [...artifact.model.margin,...artifact.model.total,artifact.marginSd,artifact.totalSd].every(F)&&
  artifact.marginSd>=10&&artifact.marginSd<=24&&artifact.totalSd>=9&&artifact.totalSd<=24&&artifact.trainingGames>=80){
  Object.assign(ctx,{model:artifact.model,marginSd:artifact.marginSd,totalSd:artifact.totalSd,
   trainingGames:artifact.trainingGames,trainingSelection:artifact.trainingSelection,publishedAudit:artifact.audit});
  return ctx;
 }
 const train=completed.filter(g=>g.s>=2021&&g.s<=2023).map(g=>({g,x:inputs(ctx,g)}))
  .filter(r=>r.x&&r.x.home.games>=4&&r.x.away.games>=4);
 for(const key of ['margin','total']){
  const candidates=[null,.001,.01,.1].map(lambda=>{
   const errors=[];
   for(const season of [2022,2023]){
    const before=train.filter(r=>r.g.s<season),validation=train.filter(r=>r.g.s===season);
    if(before.length<80||!validation.length)continue;
    const weights=lambda==null?LEGACY[key]:fit(before,key,lambda);
    for(const {g,x} of validation){
     const predicted=key==='margin'?10*dot(x.margin,weights):2*x.baseline+10*dot(x.total,weights);
     errors.push((key==='margin'?g.hs-g.as:g.hs+g.as)-predicted);
    }
   }
   return {lambda,errors,rmse:rmse(errors)};
  });
  // Baseline wins ties; an absent development sample never enables a fit.
  let selected=candidates[0];for(const c of candidates.slice(1))if(c.rmse!=null&&c.rmse<(selected.rmse??Infinity)-1e-9)selected=c;
  ctx.model[key]=selected.lambda==null?LEGACY[key]:fit(train,key,selected.lambda);
  ctx[key+'Sd']=cap(selected.errors.length>=80?rmse(selected.errors):ctx[key+'Sd'],key==='margin'?10:9,24);
  ctx.trainingSelection[key]={lambda:selected.lambda,validationGames:selected.errors.length,validationRMSE:selected.rmse,
   baselineValidationRMSE:candidates[0].rmse,candidates:candidates.map(({lambda,rmse,errors})=>({lambda,rmse,games:errors.length}))};
 }
 ctx.model.kind='training-selected score-only ridge';
 ctx.trainingGames=train.length;
 return ctx;
}
export function scorePrediction(ctx,g,{legacy=false}={}){
 const x=inputs(ctx,g);if(!x)return null;
 // Historical training-period requests never borrow coefficients fitted later.
 const fitted=!legacy&&x.season>2023&&ctx.trainingGames>=80;
 const result=estimate(x,fitted?ctx.model:LEGACY);
 const homePoints=cap((result.total+result.margin)/2,3,60),awayPoints=cap((result.total-result.margin)/2,3,60);
 return {homePoints,awayPoints,margin:homePoints-awayPoints,total:homePoints+awayPoints,
  homeGames:x.home.games,awayGames:x.away.games,marginSd:fitted?ctx.marginSd:14.5,totalSd:fitted?ctx.totalSd:13.7,
  sufficientHistory:x.home.games>=4&&x.away.games>=4,method:fitted?ctx.model.kind:'score-only recent-form baseline',
  trainingAvailable:fitted};
}
export function scoreAudit(ctx){
 if(ctx.publishedAudit)return ctx.publishedAudit;
 const hold=ctx.completed.filter(g=>g.s===2024||g.s===2025).map(g=>({g,p:scorePrediction(ctx,g),old:scorePrediction(ctx,g,{legacy:true})}))
  .filter(x=>x.p?.sufficientHistory);
 const audit=key=>{
  const truth=g=>key==='margin'?g.hs-g.as:g.hs+g.as,line=g=>key==='margin'?g.sl:g.tl;
  const paired=hold.filter(({g})=>F(line(g)));
  const errors=hold.map(({g,p})=>({error:truth(g)-p[key],sd:p[key+'Sd']}));
  return {games:hold.length,pairedGames:paired.length,
   modelRMSE:rounded(rmse(hold.map(({g,p})=>p[key]-truth(g)))),
   baselineRMSE:rounded(rmse(hold.map(({g,old})=>old[key]-truth(g)))),
   modelPairedRMSE:rounded(rmse(paired.map(({g,p})=>p[key]-truth(g)))),
   closingRMSE:rounded(rmse(paired.map(({g})=>line(g)-truth(g)))),
   intervalCoverage:{games:errors.length,nominal68:errors.length?+avg(errors.map(x=>Number(Math.abs(x.error)<=x.sd))).toFixed(4):null,
    nominal95:errors.length?+avg(errors.map(x=>Number(Math.abs(x.error)<=1.96*x.sd))).toFixed(4):null},
   dispersion:rounded(ctx[key+'Sd'])};
 };
 const margin=audit('margin'),total=audit('total');
 return {seasons:'2024–2025',games:hold.length,trainingSeasons:'2021–2023',method:ctx.model.kind,
  marginRMSE:margin.modelPairedRMSE,closingSpreadRMSE:margin.closingRMSE,totalRMSE:total.modelPairedRMSE,closingTotalRMSE:total.closingRMSE,
  margin,total,trainingSelection:ctx.trainingSelection,trainingGames:ctx.trainingGames,
  disclaimer:'Revised model retrospective diagnostic, not a fresh untouched holdout. Selection and dispersion use 2022–23 expanding folds only; prospective betting validation still required.'};
}
