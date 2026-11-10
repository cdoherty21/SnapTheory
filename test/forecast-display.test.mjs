import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isPregame,overlaySelection,overlayStatus} from '../public/js/prediction-integration.js';

const now=Date.parse('2026-11-15T18:00:00Z');
const offer={win:.62,odds:-110,updated:'2026-11-15T17:55:00Z'};
const forecast={kickoff:'2026-11-15T18:05:00Z',home:'BUF',away:'MIA',
 ml:{sufficientHistory:true},score:{sufficientHistory:true},
 markets:{moneyline:offer,spread:offer,total:offer}};

test('pregame surfaces stop at kickoff and reject unknown kickoff',()=>{
 assert.equal(isPregame({ko:'2026-11-15T18:00:01Z'},now),true);
 for(const ko of ['2026-11-15T18:00:00Z','2026-11-15T17:59:00Z','bad',null])
  assert.equal(isPregame({ko},now),false);
 assert.equal(overlaySelection({...forecast,kickoff:new Date(now).toISOString()},'moneyline',now),null);
});

test('inline leans independently require model-specific history and valid probability',()=>{
 assert.equal(overlaySelection(forecast,'moneyline',now).win,.62);
 assert.equal(overlaySelection({...forecast,ml:{sufficientHistory:false}},'moneyline',now),null);
 assert.equal(overlaySelection({...forecast,score:{sufficientHistory:false}},'spread',now),null);
 assert.equal(overlaySelection({...forecast,score:{sufficientHistory:false}},'total',now),null);
 assert.equal(overlaySelection({...forecast,markets:{moneyline:{...offer,win:NaN}}},'moneyline',now),null);
 assert.equal(overlaySelection({...forecast,markets:{moneyline:{...offer,win:1.1}}},'moneyline',now),null);
});

test('quote badges reject all future timestamps and identify passed kickoff',()=>{
 assert.equal(overlayStatus({...offer,updated:'2026-11-15T18:00:01Z'},now),'Future-dated quote');
 assert.equal(overlayStatus({...offer,kickoff:'2026-11-15T18:00:00Z'},now),'Kickoff passed');
 assert.equal(overlayStatus({...offer,updated:'2026-11-15T11:59:59Z'},now),'Older odds');
 assert.equal(overlayStatus({...offer,updated:null},now),'Quote time unknown');
 assert.equal(overlayStatus(offer,now),'Recent snapshot');
});
