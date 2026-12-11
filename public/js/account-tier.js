// Single visual definition of a SnapTheory account plan.
// This helper does not grant permissions. All Premium research APIs
// independently check the user's verified server-side entitlement.
export function accountTier(s) {
  if (!s?.session) return {kind:'guest',label:'Not signed in',description:'Create a free account to track bets.'};
  if (s.ownerComplimentary === true && s.premium === true)
    return {kind:'owner',label:'Premium · Owner access',description:'All Premium research is unlocked at no charge for the verified owner.'};
  if (s.premium === true)
    return {kind:'premium',label:'Premium account',description:'Your Premium research is unlocked.'};
  if (s.entitlementUnavailable) return {kind:'unknown',label:'Plan status unavailable',description:'The Bet Tracker is still available. Premium research stays locked until your plan can be verified.'};
  return {kind:'free',label:'Free account',description:'The Bet Tracker is included. Premium research is optional and remains locked.'};
}
export function accountTierBadge(s) {
  const tier=accountTier(s);
  if(tier.kind==='guest')return '';
  return `<span class="st-account-tier st-account-tier--${tier.kind}" role="status"
    aria-label="Account plan: ${tier.label}">${tier.label}</span>`;
}
