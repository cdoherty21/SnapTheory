// GET /api/entitlement — authoritative plan on sign-in, not a browser
// profile guess. An authenticated owner UUID has complimentary Premium.
// All other accounts require a real paid/administrator-granted profile.
import {getUser,getPlan,isComplimentaryOwner,json} from '../../lib/auth.js';

const H={'Cache-Control':'private, no-store, max-age=0','Vary':'Authorization',
  'X-Content-Type-Options':'nosniff'};
const reply=(data,status=200)=>json(data,status,H);

export async function onRequestGet({request,env}){
  try {
    const user=await getUser(request,env,{strict:true});
    if(!user)return reply({authenticated:false,premium:false,plan:'free',ownerComplimentary:false},401);
    const ownerComplimentary=isComplimentaryOwner(user);
    const premium=(await getPlan(user,env,{strict:true}))==='premium';
    return reply({ authenticated:true,premium,plan:premium?'premium':'free',ownerComplimentary });
  } catch {
    return reply({ authenticated:null,premium:false,plan:null,ownerComplimentary:false,
      error:'Account plan temporarily unavailable' },503);
  }
}
