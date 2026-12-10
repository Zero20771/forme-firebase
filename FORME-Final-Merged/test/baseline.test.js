const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./support/app-fixture');
const address = { recipient_name:'Test', recipient_phone:'0123456789', address_line:'1 Jalan Test', city:'KL', state:'KL', postcode:'50000', country:'Malaysia' };
const date = days => new Date(Date.now() + (days*24+8)*3600000).toISOString().slice(0,10);
function fixture(){ const a=openApp(); a.db.seed('address',1,{...address,address_id:1,customer_id:'other',is_default:true}); a.db.seed('product',1,{product_id:1,product_name:'Bag',price:12.25,description:'Test'}); a.db.seed('inventory',1,{product_id:1,inventory_id:1,quantity:8,reorder_level:3}); return a; }
async function addAddress(a){return (await a.ok('POST','addresses',address,'customer')).address.address_id;}
async function place(a, id, code=''){ const q=await a.ok('POST','quote',{code},'customer'); return a.ok('POST','orders',{confirm:true,address_id:id,code,expected_total_cents:Math.round(q.total*100),expected_quote:q.signature},'customer'); }
test('C01/M02 global address floor preserves other owner; concurrent first addresses and default deletion',async()=>{
 const a=fixture();const res=await Promise.all([addAddress(a),addAddress(a)]);assert.deepEqual(res.sort(),[2,3]);assert.equal(a.db.value('address',1).customer_id,'other');
 const rows=await a.ok('GET','addresses',{},'customer');assert.equal(rows.filter(x=>x.is_default).length,1);
 await a.rejected('PUT','addresses/1/default',{},'customer',404);
 await a.ok('PUT','addresses/3/default',{},'customer');await a.ok('DELETE','addresses/3',{},'customer');assert.equal(a.db.value('address',2).is_default,true);
 assert.equal(await addAddress(a),4);
});
test('C02 session-bound OTP, invalid session rejection, one-time proof',async()=>{
 const a=openApp(), sessionA={},sessionB={},email='new@example.test';const send=await a.request('POST','register/send-code',{email},null,{session:sessionA});assert.equal(send.status,200);const code=a.emails[0].text.match(/\b\d{6}\b/)[0];
 assert.equal((await a.request('POST','register/verify-code',{email,code},null,{session:sessionB})).status,403);
 assert.equal((await a.request('POST','register/verify-code',{email,code},null,{session:sessionA})).status,200);
 assert.equal((await a.request('POST','register/verify-code',{email,code},null,{session:sessionB})).status,403);
 const body={email,first_name:'New',last_name:'Customer',password:'example123'};
 assert.equal((await a.request('POST','register',body,null,{session:sessionB})).status,403);
 assert.equal((await a.request('POST','register',body,null,{session:sessionA})).status,200);
 assert.equal((await a.request('POST','register',body,null,{session:sessionA})).status,403);
});
test('C03 stale administrator role, deleted or disabled identity rejected',async()=>{
 const a=fixture();a.db.seed('customer','manager',{role:'customer'});await a.rejected('GET','analytics?start=2026-01-01&end=2026-12-31',{},'admin',401);
 a.identities.get('buyer').disabled=true;await a.rejected('GET','cart',{},'customer',401);a.identities.delete('buyer');await a.rejected('GET','cart',{},'customer',401);
});
test('H01/H02 inactive or unavailable product cannot be purchased; stale cart line removable',async()=>{
 const a=fixture();a.db.seed('product',1,{...a.db.value('product',1),is_active:false});assert.equal((await a.ok('GET','products',{},'customer')).length,0);await a.rejected('PUT','cart/1',{quantity:1},'customer');
 a.db.seed('cart_item','buyer_1',{cart_id:'buyer',product_id:1,quantity:1});assert.equal((await a.ok('GET','cart',{},'customer'))[0].unavailable,true);await a.rejected('POST','quote',{},'customer');
 await a.db.collection('inventory').doc('1').delete();await a.ok('PUT','cart/1',{quantity:0},'customer');assert.equal((await a.ok('GET','cart',{},'customer')).length,0);
});
test('H04 order and promotion ID floors preserve imported rows and historical IDs',async()=>{
 const a=fixture(), id=await addAddress(a);a.db.seed('orders',25,{order_id:25,customer_id:'other',status:'Delivered',promotion_id:30,address_id:1});a.db.seed('promotion',9,{promotion_id:9,promotion_code:'OLD',percentage:5,expiry_date:date(5),is_active:true});
 await a.ok('POST','promotions',{promotion_code:'NEW',percentage:10,expiry_date:date(5)},'admin');assert.equal(a.db.value('promotion',31).promotion_code,'NEW');assert.equal(a.db.value('promotion',9).promotion_code,'OLD');
 await a.ok('PUT','cart/1',{quantity:1},'customer');const order=await place(a,id,'NEW');assert.equal(order.id,26);assert.equal(a.db.value('orders',25).customer_id,'other');
});
test('H03 deletion blocks active orders and removes identity/profile without deleting completed history',async()=>{
 const a=fixture();const id=await addAddress(a);await a.ok('PUT','cart/1',{quantity:1},'customer');const order=await place(a,id);
 await a.rejected('DELETE','customer/account',{},'customer');await a.ok('DELETE','orders/'+order.id,{},'customer');await a.ok('DELETE','customer/account',{},'customer');assert.equal(a.db.value('customer','buyer'),undefined);assert.equal(a.identities.has('buyer'),false);assert.equal(a.db.value('orders',order.id).status,'Cancelled');await a.rejected('GET','cart',{},'customer',401);
});
test('latest promotion minimum, schedule, redemption limit, cancellation and stale quote',async()=>{
 const a=fixture(), id=await addAddress(a);await a.ok('POST','promotions',{promotion_code:'SAVE',percentage:20,expiry_date:date(10),start_date:date(1),minimum_spend:'24.50',per_customer_limit:1},'admin');
 await a.ok('PUT','cart/1',{quantity:1},'customer');await a.rejected('POST','quote',{code:'SAVE'},'customer');
 const promo={promotion_code:'SAVE',percentage:20,expiry_date:date(10),start_date:date(0),minimum_spend:'24.50',per_customer_limit:1};await a.ok('PUT','promotions/1',promo,'admin');await a.rejected('POST','quote',{code:'SAVE'},'customer');
 await a.ok('PUT','cart/1',{quantity:2},'customer');const q=await a.ok('POST','quote',{code:'SAVE'},'customer');assert.equal(q.total,19.6);
 await a.ok('PUT','promotions/1',{...promo,minimum_spend:'24.00'},'admin');await a.rejected('POST','orders',{confirm:true,address_id:id,code:'SAVE',expected_total_cents:1960,expected_quote:q.signature},'customer',409);
 const order=await place(a,id,'SAVE');assert.equal(a.db.value('inventory',1).quantity,6);await a.ok('PUT','cart/1',{quantity:2},'customer');await a.rejected('POST','quote',{code:'SAVE'},'customer');await a.ok('DELETE','orders/'+order.id,{},'customer');assert.equal(a.db.value('inventory',1).quantity,8);assert.equal((await a.ok('POST','quote',{code:'SAVE'},'customer')).total,19.6);
});
test('concurrent duplicate checkout and repeat cancellation preserve stock',async()=>{
 const a=fixture(), id=await addAddress(a);await a.ok('PUT','cart/1',{quantity:2},'customer');const q=await a.ok('POST','quote',{},'customer');const body={confirm:true,address_id:id,expected_total_cents:2450,expected_quote:q.signature};
 const out=await Promise.all([a.request('POST','orders',body,'customer'),a.request('POST','orders',body,'customer')]);assert.deepEqual(out.map(r=>r.status).sort(),[200,400]);assert.equal(a.db.value('inventory',1).quantity,6);const oid=out.find(r=>r.status===200).data.id;await a.ok('DELETE','orders/'+oid,{},'customer');await a.rejected('DELETE','orders/'+oid,{},'customer');assert.equal(a.db.value('inventory',1).quantity,8);
});
