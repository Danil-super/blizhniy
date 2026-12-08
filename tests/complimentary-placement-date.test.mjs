import assert from 'node:assert/strict';
import test from 'node:test';
import {complimentaryPlacementEnd} from '../src/lib/complimentary-placement-date.ts';

test('a complimentary placement ends at the end of the selected Moscow day',()=>{
 assert.equal(complimentaryPlacementEnd('2028-02-29'),'2028-02-29T20:59:59.999Z');
 assert.equal(complimentaryPlacementEnd('9999-12-31'),'9999-12-31T20:59:59.999Z');
});

test('invalid or ambiguous dates cannot become a placement period',()=>{
 for(const value of ['2027-02-29','2028-11-31','2028-4-01','2028-04-00','0000-01-01','10000-01-01','infinity','2028-04-01T10:00:00Z',null,20300101]){
  assert.equal(complimentaryPlacementEnd(value),null);
 }
});
