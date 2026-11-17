// Read-only Kalshi hourly market replay drawing.
// Midpoint = historical (yes bid+yes ask)/2, NEVER an executable bet or forecast.
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function replayPoints(game){
  const kickoff=Date.parse(game?.kickoff);
  if(!Number.isFinite(kickoff))return [];
  const seen=new Map();
  for(const x of game?.points||[]){
    const t=Date.parse(x.t);
    if(!Number.isFinite(t)||t>=kickoff||!finite(x.mid)||x.mid<0||x.mid>1)continue;
    if(!finite(x.width)||x.width<0||x.width>1)continue;
    seen.set(t,{t,mid:x.mid,width:x.width});
  }
  return [...seen.values()].sort((a,b)=>a.t-b.t);
}
// Reconstruct exactly the market information present at a selected candle.
// This helper never reads a later observation when computing the as-of metrics.
export function replaySnapshot(game,index){
  const points=replayPoints(game);
  if(!points.length)return null;
  const at=Number.isInteger(index)?Math.max(0,Math.min(points.length-1,index)):points.length-1;
  const current=points[at],first=points[0];
  return {
    index:at,total:points.length,observedAt:new Date(current.t).toISOString(),
    midpoint:current.mid,bidAskWidthPp:current.width*100,
    changeFromFirstPp:(current.mid-first.mid)*100,
    hoursToKickoff:Math.max(0,(Date.parse(game.kickoff)-current.t)/3600000)
  };
}
export function drawKalshiReplay(game,{throughIndex}={}){
  const all=replayPoints(game);
  if(!all.length)return {points:0,svg:'',status:'No valid pre-kickoff hourly bid/ask candles for this game.'};
  // Hide all later candles from both the SVG and summary while scrubbing.
  const stop=Number.isInteger(throughIndex)?Math.max(0,Math.min(all.length-1,throughIndex)):all.length-1;
  const points=all.slice(0,stop+1);
  const minT=points[0].t,maxT=points.at(-1).t,span=Math.max(3600000,maxT-minT);
  const x=t=>40+((t-minT)/span)*710;
  const y=v=>200-v*168;
  const path=points.map((p,i)=>(i?'L':'M')+x(p.t).toFixed(1)+' '+y(p.mid).toFixed(1)).join(' ');
  // Green when the price ended higher than it started, red when lower, grey when unchanged.
  const move=points.at(-1).mid-points[0].mid,color=move>0?'#3ddc84':move<0?'#ff5d6c':'#90a5b5';
  const hlines=[0,.25,.5,.75,1].map(v=>
   '<line x1="40" x2="750" y1="'+y(v).toFixed(1)+'" y2="'+y(v).toFixed(1)+'" stroke="#263b49" stroke-width="1"/>'+
   '<text x="34" y="'+(y(v)+4).toFixed(1)+'" fill="#90a5b5" font-size="12" text-anchor="end">'+Math.round(v*100)+'%</text>').join('');
  const nodes=points.filter((_,i)=>points.length<50 || i%Math.ceil(points.length/35)===0).map(p=>
   '<circle cx="'+x(p.t).toFixed(1)+'" cy="'+y(p.mid).toFixed(1)+'" r="3" fill="'+color+'">'+
   '<title>'+esc(new Date(p.t).toISOString()+' · mid '+(p.mid*100).toFixed(1)+'%')+'</title></circle>').join('');
  const rangeLabel=[new Date(minT).toISOString().slice(0,16).replace('T',' ')+' UTC',
    new Date(maxT).toISOString().slice(0,16).replace('T',' ')+' UTC'];
  return {points:points.length,
    svg:'<svg viewBox="0 0 800 245" width="100%" role="img" aria-label="'+esc(game.away+' at '+game.home+
      ' real pre-kickoff hourly Kalshi price midpoint chart')+'" xmlns="http://www.w3.org/2000/svg">'+
      hlines+'<path d="'+path+'" fill="none" stroke="'+color+'" data-trend="'+(move>0?'up':move<0?'down':'flat')+'" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>'+
      nodes+
      '<text x="40" y="229" fill="#a2b4be" font-size="12">'+esc(rangeLabel[0])+'</text>'+
      '<text x="750" y="229" text-anchor="end" fill="#a2b4be" font-size="12">'+esc(rangeLabel[1])+'</text>'+
      '</svg>',
    status:points.length+' genuine hourly midpoint candles. First '+(points[0].mid*100).toFixed(1)+
      '%; last '+(points.at(-1).mid*100).toFixed(1)+'%. Price difference is not betting profit.'};
}
