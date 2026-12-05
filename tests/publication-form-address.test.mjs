import assert from 'node:assert/strict';
import test from 'node:test';
import {readPublicationAddress} from '../src/lib/publication-form-address.ts';

function form(entries) {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.set(name, value);
  return readPublicationAddress(data);
}

test('a typed address is public without a map point, and clearing it exposes only the city', () => {
  assert.deepEqual(form({locationMode:'text',address:'  ул. Красная, 10  ',lat:'45',lng:'39'}), {
    address:'ул. Красная, 10',latitude:null,longitude:null,showExactAddress:true,
  });
  assert.deepEqual(form({locationMode:'text',address:'  '}), {
    address:null,latitude:null,longitude:null,showExactAddress:false,
  });
});

test('an unchanged legacy private location remains private on save', () => {
  assert.deepEqual(form({locationMode:'city',privateMapPoint:'1',privateAddress:'Старый адрес',lat:'45,1',lng:'39'}), {
    address:'Старый адрес',latitude:45.1,longitude:39,showExactAddress:false,
  });
});
