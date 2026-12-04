export const photos = Object.freeze({
  'barley-ais': 'Barley Ais',
  'cafe-latte': 'Cafe Latte',
  'cafe-mocha': 'Cafe Mocha',
  'kopi-susu': 'Kopi Susu',
  'kuih-ketayap': 'Kuih Ketayap',
  'kuih-lapis': 'Kuih Lapis',
  'seri-muka': 'Kuih Seri Muka',
  'limau-ais': 'Limau Ais',
  'long-black': 'Long Black',
  'mee-goreng': 'Mee Goreng',
  'nasi-lemak': 'Nasi Lemak',
  'onde-onde': 'Onde-Onde',
  'pandan-cake': 'Pandan Cake',
  'roti-bakar': 'Roti Bakar',
  'roti-bawang': 'Roti Bawang',
  'roti-canai': 'Roti Canai',
  'roti-pisang': 'Roti Pisang',
  'roti-telur': 'Roti Telur',
  'teh-tarik': 'Teh Tarik',
  'milo-ais': 'Milo Ais',
  'air-suam': 'Air Suam',
});

// Menu item name -> photo key, for the seeded demo menu. Matching on the name
// keeps this readable and lets the migration below run safely on any database.
const PHOTO_BY_NAME = {
  'Barley Ais': 'barley-ais',
  'Cafe Latte': 'cafe-latte',
  'Cafe Mocha': 'cafe-mocha',
  'Kopi Susu': 'kopi-susu',
  'Kuih Ketayap': 'kuih-ketayap',
  'Kuih Lapis': 'kuih-lapis',
  'Kuih Seri Muka': 'seri-muka',
  'Limau Ais': 'limau-ais',
  'Long Black': 'long-black',
  'Mee Goreng': 'mee-goreng',
  'Nasi Lemak Ayam': 'nasi-lemak',
  'Nasi Lemak': 'nasi-lemak',
  'Onde-Onde': 'onde-onde',
  'Pandan Cake Slice': 'pandan-cake',
  'Roti Bakar': 'roti-bakar',
  'Roti Bawang': 'roti-bawang',
  'Roti Canai': 'roti-canai',
  'Roti Pisang': 'roti-pisang',
  'Roti Telur': 'roti-telur',
  'Teh Tarik': 'teh-tarik',
  'Milo Ais': 'milo-ais',
  'Air Suam': 'air-suam',
};

export async function expandDemoMenu(db) {
  await db.transaction(async tx => {
    const marker = await tx.query("insert into demo_migration (name) values ('illustrated-catalog-v2') on conflict do nothing returning name");
    if (!marker.rows.length) return;
    const {rows:branches}=await tx.query("select b.id from branch b join tenant t on t.id=b.tenant_id where t.slug='kuali'");
    for(const {id} of branches){
      const wanted=[['Beverages',1],['Roti Canai',2],['Desserts & Kuih',4]];
      const legacy={Beverages:['Coffee','Tea and Local'],'Desserts & Kuih':['Dessert']};
      const ids={};
      for(const [name,sort] of wanted){
        const existing=(await tx.query('select id,name from category where branch_id=$1 and name=$2',[id,name])).rows[0];
        if(existing){ids[name]=existing.id;continue;}
        const alias=(await tx.query('select id from category where branch_id=$1 and name=any($2::text[]) order by sort_order limit 1',[id,legacy[name]||[]])).rows[0];
        ids[name]=alias
          ? (await tx.query('update category set name=$2,sort_order=$3 where id=$1 returning id',[alias.id,name,sort])).rows[0].id
          : (await tx.query('insert into category(branch_id,name,sort_order) values($1,$2,$3) returning id',[id,name,sort])).rows[0].id;
      }
      const breads=ids['Roti Canai'], sweets=ids['Desserts & Kuih'], drinks=ids.Beverages;
      await tx.query('delete from category c where c.branch_id=$1 and c.name=any($2::text[]) and not exists(select 1 from product p where p.category_id=c.id)',[id,Object.values(legacy).flat()]);
      for(const [cat,name,price,description,photo] of [
        [breads,'Roti Canai',250,'Flaky flatbread with dhal and curry.','roti-canai'],[breads,'Roti Telur',420,'Flaky flatbread folded around egg.',null],[breads,'Roti Bawang',380,'Flatbread with sliced onions.',null],[breads,'Roti Pisang',500,'Flatbread folded around banana.',null],
        [sweets,'Kuih Lapis',280,'Soft, colorful layers of steamed rice flour.','kuih-lapis'],[sweets,'Onde-Onde',400,'Pandan rice balls with palm sugar and coconut.',null],[sweets,'Kuih Ketayap',380,'Pandan crepe rolled around sweet coconut.',null],
        [drinks,'Kopi Susu',480,'Local coffee with condensed milk.',null],[drinks,'Barley Ais',400,'Chilled barley drink.',null]
      ]) await tx.query('insert into product(branch_id,category_id,name,price_sen,description,image_key) values($1,$2,$3,$4,$5,$6) on conflict (branch_id,name) do nothing',[id,cat,name,price,description,photo]);
      for(const [name,key] of [['Teh Tarik','teh-tarik'],['Kuih Seri Muka','seri-muka'],['Nasi Lemak Ayam','nasi-lemak']]) {
        await tx.query('update product set image_key=$1 where branch_id=$2 and name=$3 and image_key is null',[key,id,name]);
      }
      // give every seeded dish a photo, so the picture view is never a wall of
      // blank cards. Only fills gaps: an image someone chose by hand is kept.
      for (const [name, key] of Object.entries(PHOTO_BY_NAME)) {
        await tx.query(
          'update product set image_key=$1 where branch_id=$2 and name=$3 and image_key is null',
          [key, id, name]
        );
      }
    }
  });
}

/**
 * Backfill photos on a database that was seeded before every dish had one.
 * Safe to run at boot: it only touches rows whose image_key is null.
 */
export async function backfillMenuPhotos(db) {
  await db.transaction(async (tx) => {
    const marker = await tx.query(
      "insert into demo_migration (name) values ('menu-photos-v3') on conflict do nothing returning name"
    );
    if (!marker.rows.length) return;

    let updated = 0;
    for (const [name, key] of Object.entries(PHOTO_BY_NAME)) {
      const out = await tx.query(
        'update product set image_key=$1 where name=$2 and image_key is null',
        [key, name]
      );
      updated += out.affectedRows || 0;
    }
    if (updated) console.log(`menu photos: filled ${updated} item${updated === 1 ? '' : 's'}`);
  });
}

export function mountCatalog(app,{db,requireUser,wrap,requireBranch,fail}){
  const scoped=(req,branch)=>{
    if(!['staff','admin'].includes(req.user.role)) fail(403,'Staff or cafe admin access required');
    return requireBranch(req.scope,branch);
  };
  const text=(value,max,label,required=false)=>{
    if(typeof value!=='string' || value.trim().length>max || (required&&!value.trim())) fail(400,`Invalid ${label}`);
    return value.trim();
  };
  const uuid=(value,label)=>{
    if(typeof value!=='string'||!(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value))) fail(400,`Invalid ${label}`);
    return value;
  };
  async function fields(tx,body,branch,existing){
    const value=(key,fallback)=>Object.hasOwn(body,key)?body[key]:fallback;
    const name=text(value('name',existing?.name),100,'name',true);
    const description=text(value('description',existing?.description ?? ''),500,'description');
    const price=value('priceSen',existing?.price_sen);
    if(!Number.isInteger(price)||price<0||price>1000000) fail(400,'Price must be whole sen between RM0 and RM10,000.');
    const available=value('isAvailable',existing?.is_available ?? true);
    const archived=value('archived',Boolean(existing?.archived_at));
    if(typeof available!=='boolean'||typeof archived!=='boolean') fail(400,'Invalid availability');
    const photo=value('imageKey',existing?.image_key ?? null);
    if(photo!==null&&(typeof photo!=='string'||!Object.hasOwn(photos,photo))) fail(400,'Choose a photo from the library');
    const category=uuid(value('categoryId',existing?.category_id),'category');
    const {rows}=await tx.query('select id from category where id=$1 and branch_id=$2',[category,branch]);
    if(!rows.length) fail(400,'Category must belong to this branch');
    return [name,description,price,available,photo,category,archived];
  }
  const audit=(tx,branch,actor,id,action)=>tx.query('insert into audit_event(branch_id,actor_id,action,entity,entity_id) values ($1,$2,$3,\'product\',$4)',[branch,actor,action,id]);
  const change=async fn=>{try{return await db.transaction(fn);}catch(e){if(e.code==='23505') fail(409,'A product with that name already exists in this branch');throw e;}};
  app.get('/api/catalog',requireUser,wrap(async(req,res)=>{
    const branch=scoped(req,req.query.branch);
    const {rows:categories}=await db.query('select id,name from category where branch_id=$1 order by sort_order,name',[branch]);
    const {rows:products}=await db.query('select id,name,description,price_sen,category_id,image_key,is_available,archived_at from product where branch_id=$1 order by archived_at nulls first,name',[branch]);
    res.json({categories,products,photos});
  }));
  app.post('/api/catalog/products',requireUser,wrap(async(req,res)=>{
    const body=req.body||{},branch=scoped(req,body.branchId);
    const id=await change(async tx=>{
      const values=await fields(tx,body,branch);
      const {rows}=await tx.query(`insert into product(branch_id,name,description,price_sen,is_available,image_key,category_id,archived_at)
        values ($1,$2,$3,$4,$5,$6,$7,case when $8::boolean then now() end) returning id`,[branch,...values]);
      await audit(tx,branch,req.user.id,rows[0].id,'product.create'); return rows[0].id;
    });
    res.status(201).json({id});
  }));
  for(const method of ['patch','delete']) app[method]('/api/catalog/products/:id',requireUser,wrap(async(req,res)=>{
    const id=uuid(req.params.id,'product');
    await change(async tx=>{
      const {rows}=await tx.query('select * from product where id=$1 for update',[id]);
      const p=rows[0]; if(!p) fail(404,'Product not found');
      const branch=scoped(req,p.branch_id);
      if(method==='delete') await tx.query('update product set archived_at=coalesce(archived_at,now()) where id=$1',[id]);
      else await tx.query(`update product set name=$2,description=$3,price_sen=$4,is_available=$5,image_key=$6,category_id=$7,
        archived_at=case when $8::boolean then coalesce(archived_at,now()) else null end where id=$1`,[id,...await fields(tx,req.body||{},branch,p)]);
      await audit(tx,branch,req.user.id,id,method==='delete'?'product.archive':'product.update');
    });
    res.json({ok:true});
  }));
}
