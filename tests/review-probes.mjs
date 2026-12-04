import assert from 'node:assert/strict';
const base=process.env.BASE, token0=process.env.TABLE_TOKEN;
const call=async(path,{status=200,method='GET',body,token}={})=>{
 const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await r.json().catch(()=>null);
 assert.equal(r.status,status,`${method} ${path} -> ${r.status}: ${JSON.stringify(data)}`);
 return data;
};
const sign=async email=>(await call('/api/auth/login',{method:'POST',body:{email,password:'foodle123'}})).token;
const [staff,admin,foreign]=await Promise.all(['staff@foodle.test','admin@foodle.test','admin@rezeki.test'].map(sign));
const staff2=await sign('staff2@foodle.test');
const menu=await call('/api/menu?table='+encodeURIComponent(token0));
const branch=menu.branch.id, cat=menu.categories[0].id;
const item={branchId:branch,categoryId:cat,name:'PROBE '+Date.now(),priceSen:100,description:'probe'};

// guest and platform boundaries
await call('/api/catalog?branch='+branch,{status:401});
// input validation
for(const bad of [{...item,priceSen:1.5},{...item,priceSen:-1},{...item,imageKey:'../../server.js'},{...item,name:''},{...item,categoryId:'not-a-uuid'}])
 await call('/api/catalog/products',{status:400,method:'POST',body:bad,token:staff});
// duplicate names are 409, and only within the branch
const {id}=await call('/api/catalog/products',{status:201,method:'POST',body:item,token:staff});
await call('/api/catalog/products',{status:409,method:'POST',body:item,token:admin});
await call('/api/catalog/products',{status:403,method:'POST',body:{...item,branchId:branch,name:item.name+'x'},token:foreign});

// an archived item cannot be ordered
await call('/api/catalog/products/'+id,{method:'DELETE',token:admin});
const afterArchive=await call('/api/menu?table='+encodeURIComponent(token0));
assert.ok(!afterArchive.products.some(p=>p.id===id));
await call('/api/orders',{status:409,method:'POST',token:undefined,body:{tableToken:token0,requestId:crypto.randomUUID(),items:[{productId:id,quantity:1,optionIds:[]}]}});
// restore, then order it successfully to prove the link between catalog state and ordering
await call('/api/catalog/products/'+id,{method:'PATCH',body:{archived:false},token:admin});
const created=await call('/api/orders',{status:201,method:'POST',body:{tableToken:token0,requestId:crypto.randomUUID(),items:[{productId:id,quantity:1,optionIds:[]}]}});
assert.match(created.orderNumber,/^ORD-\d{4}$/);
// settle nothing here; clean up by archiving again
await call('/api/catalog/products/'+id,{method:'DELETE',token:staff});
// unknown ids and cross-branch edits
await call('/api/catalog/products/00000000-0000-4000-8000-000000000000',{status:404,method:'PATCH',body:{priceSen:200},token:admin});
await call('/api/catalog/products/not-a-uuid',{status:400,method:'DELETE',token:admin});
// no state leaked by a rejected write
const list=await call('/api/catalog?branch='+branch,{token:staff});
assert.equal(list.products.filter(p=>p.name.startsWith('PROBE ')).length,1);
// a staff account assigned to another branch of the same tenant cannot read or write this branch
await call('/api/catalog?branch='+branch,{status:403,token:staff2});
await call('/api/catalog/products',{status:403,method:'POST',token:staff2,body:{...item,name:item.name+' other'}});
await call('/api/catalog/products/'+id,{status:403,method:'DELETE',token:staff2});
console.log('Adversarial probes passed: auth, validation, branch isolation, archive blocks ordering, restore re-enables ordering, no partial writes.');
