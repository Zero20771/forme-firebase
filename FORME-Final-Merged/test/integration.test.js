const test=require('node:test');const assert=require('node:assert/strict');const {shopFixture,addProduct,addStock,product}=require('./support/app-fixture');
const address={address_id:1,customer_id:'buyer',recipient_name:'Buyer',recipient_phone:'0123456789',address_line:'1 Jalan Demo',city:'KL',state:'KL',postcode:'50000',country:'Malaysia',is_default:true};
test('integrated product-to-cart-to-order-to-alert-to-cancel and historical deletion',async()=>{
 const a=shopFixture();a.db.seed('address',1,address);const id=await addProduct(a);const stock=await addStock(a,id,6,4);
 assert.equal((await a.ok('GET','products?q=field',{},'customer'))[0].product_id,id);await a.ok('PUT','cart/'+id,{quantity:2},'customer');
 const q=await a.ok('POST','quote',{},'customer');const order=await a.ok('POST','orders',{confirm:true,address_id:1,expected_total_cents:Math.round(q.total*100),expected_quote:q.signature},'customer');assert.equal(a.db.value('inventory',id).quantity,4);
 assert.equal((await a.ok('GET','admin/inventory/low-stock')).some(x=>x.product_id===id),true);
 await a.rejected('PUT','admin/inventory/'+id,{quantity:8,reorder_level:4,version:stock.version},'admin',409);
 const current=await a.ok('GET','admin/inventory/'+id);await a.rejected('DELETE','admin/inventory/'+id,{confirm:true,version:current.version},'admin',409);
 await a.ok('PUT','admin/products/'+id,{...product,product_name:'Updated bag',price:30});await a.ok('DELETE','admin/products/'+id,{confirm:true});assert.equal((await a.ok('GET','products',{},'customer')).length,0);await a.rejected('PUT','cart/'+id,{quantity:1},'customer');
 await a.ok('DELETE','orders/'+order.id,{},'customer');assert.equal(a.db.value('inventory',id).quantity,6);assert.equal((await a.ok('GET','admin/inventory/low-stock')).some(x=>x.product_id===id),false);const detail=await a.ok('GET','orders/'+order.id,{},'customer');assert.equal(detail.items[0].product_name,product.product_name);assert.equal(detail.items[0].unit_price,product.price);
});
test('one catalogue route and one copy of every method/path',()=>{const a=shopFixture();const keys=a.routes.map(r=>r.method+' '+r.pattern);assert.equal(new Set(keys).size,keys.length);assert.equal(keys.filter(x=>x==='get /api/products').length,1);});
