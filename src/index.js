// Bluroa Café app — single Cloudflare Worker (free tier: keep requests lean, indexed queries)
import HTML from './app.html';

const MODULES = ['orders','billing','kitchen','inventory','purchases','loyalty','customers','campaigns','staff','attendance','leave','reports','settings','admin'];
const json = (o, s=200) => new Response(JSON.stringify(o), {status:s, headers:{'content-type':'application/json','cache-control':'no-store'}});
const err = (m, s=400) => json({error:m}, s);
const now = () => new Date().toISOString().slice(0,19).replace('T',' ');
const today = () => new Date().toISOString().slice(0,10);
async function sha(s){ const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join(''); }
const token = () => [...crypto.getRandomValues(new Uint8Array(24))].map(x=>x.toString(16).padStart(2,'0')).join('');
async function settings(db){ const r = await db.prepare('SELECT key,value FROM settings').all();
  return Object.fromEntries(r.results.map(x=>[x.key,x.value])); }
async function audit(db, actor, action, detail){ await db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES(?,?,?)').bind(actor||'system',action,String(detail||'').slice(0,500)).run(); }


async function ensureRecovery(db){
  await db.prepare(`CREATE TABLE IF NOT EXISTS password_resets(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL, used INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')))`).run();
  try{ await db.prepare('ALTER TABLE users ADD COLUMN email TEXT').run(); }catch(e){}
}

async function auth(req, db){
  const t = (req.headers.get('authorization')||'').replace('Bearer ','');
  if(!t) return null;
  const s = await db.prepare(`SELECT u.id,u.username,u.display_name,u.role,u.must_change FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token=? AND s.expires_at>datetime('now') AND u.active=1`).bind(t).first();
  if(!s) return null;
  const r = await db.prepare('SELECT module,level FROM role_rights WHERE role=?').bind(s.role).all();
  s.rights = Object.fromEntries(r.results.map(x=>[x.module,x.level]));
  return s;
}
const can = (u,m,l=1) => u && (u.role==='owner' || (u.rights[m]||0) >= l);

async function deductStock(db, orderId, actor){
  const lines = await db.prepare(`SELECT r.ingredient_id, SUM(r.qty*oi.qty) q FROM order_items oi
    JOIN recipes r ON r.item_id=oi.item_id WHERE oi.order_id=? GROUP BY r.ingredient_id`).bind(orderId).all();
  const stmts = [];
  for(const l of lines.results){
    stmts.push(db.prepare('UPDATE ingredients SET stock=stock-? WHERE id=?').bind(l.q,l.ingredient_id));
    stmts.push(db.prepare("INSERT INTO stock_movements(ingredient_id,delta,kind,reason,actor,order_id) VALUES(?,?,'sale','order prep',?,?)").bind(l.ingredient_id,-l.q,actor,orderId));
  }
  if(stmts.length) await db.batch(stmts);
}
async function creditPoints(db, order, actor){
  if(!order.customer_id || order.points_credited) return;
  const st = await settings(db);
  const earn = Math.floor(order.total / (+st.loyalty_earn_per_rupees||10));
  if(earn>0){
    const exp = new Date(Date.now() + (+st.loyalty_expiry_months||6)*30.44*864e5).toISOString().slice(0,10);
    await db.batch([
      db.prepare('UPDATE customers SET points=points+? WHERE id=?').bind(earn,order.customer_id),
      db.prepare("INSERT INTO points_ledger(customer_id,delta,reason,order_id,expires_at) VALUES(?,?,'earn',?,?)").bind(order.customer_id,earn,order.id,exp)]);
  }
  await db.prepare('UPDATE orders SET points_credited=1 WHERE id=?').bind(order.id).run();
}

export default {
  async scheduled(event, env, ctx){ ctx.waitUntil(dailyCron(env.DB)); },
  async fetch(req, env){
    const url = new URL(req.url), p = url.pathname, db = env.DB;
    if(p === '/' || p === '/index.html')
      return new Response(HTML, {headers:{'content-type':'text/html;charset=utf-8','cache-control':'public,max-age=300'}});
    if(p === '/manifest.json') return json({name:'Bluroa Café',short_name:'Bluroa',start_url:'/',display:'standalone',background_color:'#FAF6EE',theme_color:'#0A2540',icons:[]});
    if(!p.startsWith('/api/')) return err('not found',404);
    let body = {}; if(req.method !== 'GET'){ try{ body = await req.json(); }catch(e){} }
    const seg = p.split('/').filter(Boolean); // api,...
    try{ return await route(req, db, url, seg, body, env); }
    catch(e){ return err('server error: '+e.message, 500); }
  }
};

async function dailyCron(db){
  const d = new Date(Date.now()-864e5).toISOString().slice(0,10);
  const agg = await db.prepare(`SELECT COALESCE(SUM(total),0) rev, COUNT(*) n, COALESCE(SUM(discount),0) disc
    FROM orders WHERE date(created_at)=? AND status='paid'`).bind(d).first();
  const pays = await db.prepare(`SELECT method, COALESCE(SUM(amount),0) s FROM payments WHERE date(created_at)=? GROUP BY method`).bind(d).all();
  const pm = Object.fromEntries(pays.results.map(x=>[x.method,x.s]));
  await db.prepare(`INSERT OR REPLACE INTO daily_aggregates(day,revenue,orders,discounts,cash,upi,card) VALUES(?,?,?,?,?,?,?)`)
    .bind(d,agg.rev,agg.n,agg.disc,pm.cash||0,pm.upi||0,pm.card||0).run();
  // expire points (ledger lots past expiry, capped at balance)
  const lots = await db.prepare(`SELECT customer_id, SUM(delta) pts FROM points_ledger WHERE delta>0 AND expires_at<? GROUP BY customer_id`).bind(today()).all();
  for(const l of lots.results){
    const c = await db.prepare('SELECT points FROM customers WHERE id=?').bind(l.customer_id).first();
    const cut = Math.min(c?.points||0, l.pts);
    if(cut>0) await db.batch([
      db.prepare('UPDATE customers SET points=points-? WHERE id=?').bind(cut,l.customer_id),
      db.prepare("INSERT INTO points_ledger(customer_id,delta,reason) VALUES(?,?,'expiry')").bind(l.customer_id,-cut),
      db.prepare("UPDATE points_ledger SET expires_at=NULL WHERE customer_id=? AND delta>0 AND expires_at<?").bind(l.customer_id,today())]);
  }
  const low = await db.prepare('SELECT name,stock,unit FROM ingredients WHERE stock<min_level AND min_level>0 LIMIT 20').all();
  for(const i of low.results)
    await db.prepare("INSERT INTO alerts(kind,message) VALUES('low_stock',?)").bind(`${i.name}: ${i.stock} ${i.unit} left`).run();
}

async function route(req, db, url, seg, b, env){
  const m = req.method, q = url.searchParams;
  // ---- public ----
  if(seg[1]==='menu' && m==='GET'){
    const [cats, items, st] = await Promise.all([
      db.prepare('SELECT * FROM categories ORDER BY sort').all(),
      db.prepare('SELECT id,name,name_hi,category,station,price,description,veg,image,available,featured FROM menu_items WHERE phase=1 ORDER BY sort').all(),
      settings(db)]);
    return json({categories:cats.results, items:items.results,
      cafe:{name:st.cafe_name,outlet:st.outlet_name,banner:st.banner,offer:st.offer_text,event:st.event_text,
        google_review_url:st.google_review_url, online_pay_mode:st.online_pay_mode}});
  }
  if(seg[1]==='loyalty' && seg[2]==='balance' && m==='GET'){
    const c = await db.prepare('SELECT points FROM customers WHERE mobile=?').bind(q.get('mobile')||'').first();
    return json({points:c?c.points:0});
  }
  if(seg[1]==='orders' && m==='POST' && !seg[2]) return placeOrder(db,b);
  if(seg[1]==='orders' && seg[2]==='status' && m==='GET'){
    const o = await db.prepare('SELECT id,code,status,total,table_id,pay_mode,created_at FROM orders WHERE code=? AND guest_token=?')
      .bind(q.get('code')||'', q.get('token')||'').first();
    if(!o) return err('order not found',404);
    o.items = (await db.prepare('SELECT name,qty,price,notes FROM order_items WHERE order_id=?').bind(o.id).all()).results;
    return json(o);
  }
  if(seg[1]==='orders' && seg[3]==='feedback' && m==='POST'){
    const o = await db.prepare('SELECT id,mobile FROM orders WHERE id=? AND guest_token=?').bind(+seg[2], b.token||'').first();
    if(!o) return err('order not found',404);
    await db.prepare('INSERT INTO feedback(order_id,rating,comment,mobile) VALUES(?,?,?,?)').bind(o.id,+b.rating||5,b.comment||'',o.mobile).run();
    if(+b.rating<=2) await db.prepare("INSERT INTO alerts(kind,message) VALUES('low_rating',?)").bind(`Low rating ${b.rating} on order #${o.id}: ${b.comment||''}`).run();
    return json({ok:true});
  }
  // ---- auth ----

  if(seg[1]==='auth' && seg[2]==='forgot-pin' && m==='POST'){
    // Always answer the same way so usernames cannot be probed.
    const generic={ok:true,message:'If that login has a recovery email linked, a reset link has been sent to it.'};
    try{
      await ensureRecovery(db);
      const u=await db.prepare('SELECT * FROM users WHERE username=? AND active=1').bind(b.username||'').first();
      if(!u) return json(generic);
      const st=await settings(db);
      const to=(u.email||st.recovery_email||'').trim();
      if(!to || !env || !env.EMAIL){
        await db.prepare("INSERT INTO alerts(kind,message) VALUES('pin_recovery',?)")
          .bind('PIN recovery requested for '+u.username+' but no recovery email / mail sending is set up yet').run();
        return json(generic);
      }
      const recent=await db.prepare("SELECT COUNT(*) n FROM password_resets WHERE user_id=? AND created_at>datetime('now','-1 hour')").bind(u.id).first();
      if(recent && recent.n>=3) return json(generic);
      await db.prepare('UPDATE password_resets SET used=1 WHERE user_id=? AND used=0').bind(u.id).run();
      const tok=token()+token();
      await db.prepare("INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,datetime('now','+30 minutes'))")
        .bind(await sha(tok),u.id).run();
      const link='https://order.bluroacafe.com/?reset='+tok;
      const from=(st.recovery_from||'noreply@bluroacafe.com').trim();
      await env.EMAIL.send({to,from:{email:from,name:'Bluroa Café'},
        subject:'Bluroa Café app — reset your PIN ('+u.username+')',
        text:'A PIN reset was requested for the Bluroa Café app login "'+u.username+'".\n\nSet a new PIN here (link works once, for 30 minutes):\n'+link+'\n\nIf you did not request this, ignore this email — your PIN stays unchanged.',
        html:'<p>A PIN reset was requested for the Bluroa Café app login <b>'+u.username+'</b>.</p><p><a href="'+link+'">Set a new PIN</a> — the link works once, for 30 minutes.</p><p>If you did not request this, ignore this email — your PIN stays unchanged.</p>'});
      await audit(db,u.username,'pin_recovery_mail','reset link sent to linked recovery email');
    }catch(e){
      try{ await db.prepare("INSERT INTO alerts(kind,message) VALUES('pin_recovery',?)")
        .bind('PIN recovery mail failed: '+(e.code||'')+' '+e.message).run(); }catch(_){}
    }
    return json(generic);
  }
  if(seg[1]==='auth' && seg[2]==='reset-pin' && m==='POST'){
    if(!b.token || !b.new_password || String(b.new_password).length<4) return err('new PIN too short');
    await ensureRecovery(db);
    const r=await db.prepare('SELECT * FROM password_resets WHERE token_hash=? AND used=0 AND expires_at>datetime(\'now\')')
      .bind(await sha(b.token)).first();
    if(!r) return err('reset link is invalid or expired — request a new one',400);
    const u=await db.prepare('SELECT * FROM users WHERE id=? AND active=1').bind(r.user_id).first();
    if(!u) return err('reset link is invalid or expired — request a new one',400);
    await db.batch([
      db.prepare('UPDATE users SET pass_hash=?,must_change=0,failed=0,locked_until=NULL WHERE id=?')
        .bind(await sha(u.salt+':'+b.new_password),u.id),
      db.prepare('UPDATE password_resets SET used=1 WHERE token_hash=?').bind(r.token_hash),
      db.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id)]);
    await audit(db,u.username,'pin_reset_mail','PIN reset via emailed link');
    return json({ok:true,username:u.username});
  }
  if(seg[1]==='auth' && seg[2]==='login' && m==='POST'){
    const u = await db.prepare('SELECT * FROM users WHERE username=? AND active=1').bind(b.username||'').first();
    if(!u) return err('invalid login',401);
    if(u.locked_until && u.locked_until > now()) return err('account locked, try later',423);
    if(u.pass_hash === 'SET_OWNER_PASSWORD_HASH') return err('owner password not set yet — see README',503);
    if(await sha(u.salt+':'+(b.password||'')) !== u.pass_hash){
      const f = (u.failed||0)+1;
      await db.prepare('UPDATE users SET failed=?, locked_until=? WHERE id=?')
        .bind(f, f>=5 ? new Date(Date.now()+5*6e4).toISOString().slice(0,19).replace('T',' ') : null, u.id).run();
      return err('invalid login',401);
    }
    await db.prepare('UPDATE users SET failed=0,locked_until=NULL WHERE id=?').bind(u.id).run();
    if(u.must_change) return json({must_change:true, username:u.username});
    const t = token();
    await db.prepare("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,datetime('now','+12 hours'))").bind(t,u.id).run();
    await audit(db,u.username,'login',u.role);
    const r = await db.prepare('SELECT module,level FROM role_rights WHERE role=?').bind(u.role).all();
    return json({token:t, user:{username:u.username,name:u.display_name,role:u.role},
      rights:Object.fromEntries(r.results.map(x=>[x.module,x.level]))});
  }
  if(seg[1]==='auth' && seg[2]==='change-pin' && m==='POST'){
    const u = await db.prepare('SELECT * FROM users WHERE username=? AND active=1').bind(b.username||'').first();
    if(!u || await sha(u.salt+':'+(b.old_password||'')) !== u.pass_hash) return err('invalid login',401);
    if(!b.new_password || String(b.new_password).length<4) return err('new PIN too short');
    await db.prepare('UPDATE users SET pass_hash=?,must_change=0,failed=0 WHERE id=?')
      .bind(await sha(u.salt+':'+b.new_password), u.id).run();
    await audit(db,u.username,'pin_change','');
    return json({ok:true});
  }
  const user = await auth(req, db);
  if(!user) return err('login required',401);
  if(seg[1]==='auth' && seg[2]==='logout'){ await db.prepare('DELETE FROM sessions WHERE token=?')
    .bind((req.headers.get('authorization')||'').replace('Bearer ','')).run(); return json({ok:true}); }
  if(seg[1]==='me') return json({user:{username:user.username,name:user.display_name,role:user.role},rights:user.rights});

  // ---- staff orders / kitchen / billing ----
  if(seg[1]==='orders' && m==='GET'){
    if(!can(user,'orders') && !can(user,'kitchen') && !can(user,'billing')) return err('forbidden',403);
    const st = q.get('status');
    const rows = await db.prepare(`SELECT o.*,c.name cust_name FROM orders o LEFT JOIN customers c ON c.id=o.customer_id
      ${st?'WHERE o.status=?':"WHERE o.status NOT IN ('paid','cancelled') OR date(o.created_at)=date('now')"}
      ORDER BY o.id DESC LIMIT 100`).bind(...(st?[st]:[])).all();
    const ids = rows.results.map(o=>o.id);
    let items = [];
    if(ids.length) items = (await db.prepare(`SELECT * FROM order_items WHERE order_id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all()).results;
    for(const o of rows.results) o.items = items.filter(i=>i.order_id===o.id);
    return json({orders:rows.results});
  }
  if(seg[1]==='orders' && seg[3]==='status' && m==='POST'){
    if(!can(user,'kitchen',2) && !can(user,'orders',2)) return err('forbidden',403);
    const o = await db.prepare('SELECT * FROM orders WHERE id=?').bind(+seg[2]).first();
    if(!o) return err('not found',404);
    const next = b.status;
    if(!['accepted','preparing','ready','served','cancelled'].includes(next)) return err('bad status');
    if(next==='cancelled' && ['preparing','ready','served'].includes(o.status) && !can(user,'billing',3))
      return err('manager approval needed to cancel after preparation',403);
    await db.prepare("UPDATE orders SET status=?,updated_at=datetime('now') WHERE id=?").bind(next,o.id).run();
    if(next==='preparing' && !o.stock_deducted){ await deductStock(db,o.id,user.username);
      await db.prepare('UPDATE orders SET stock_deducted=1 WHERE id=?').bind(o.id).run(); }
    if(next==='cancelled'){
      if(o.points_redeemed && o.customer_id) await db.batch([
        db.prepare('UPDATE customers SET points=points+? WHERE id=?').bind(o.points_redeemed,o.customer_id),
        db.prepare("INSERT INTO points_ledger(customer_id,delta,reason,order_id) VALUES(?,?,'refund',?)").bind(o.customer_id,o.points_redeemed,o.id)]);
      if(o.stock_deducted) await db.prepare("INSERT INTO alerts(kind,message) VALUES('wastage',?)").bind(`Order ${o.code} cancelled after prep — log wastage`).run();
    }
    await audit(db,user.username,'order_status',`${o.code} -> ${next}`);
    return json({ok:true});
  }
  if(seg[1]==='orders' && seg[3]==='pay' && m==='POST'){
    if(!can(user,'billing',2)) return err('forbidden',403);
    const o = await db.prepare('SELECT * FROM orders WHERE id=?').bind(+seg[2]).first();
    if(!o || o.status==='paid') return err('not payable');
    const method = ['cash','upi','card'].includes(b.method)?b.method:'cash';
    await db.batch([
      db.prepare("UPDATE orders SET status='paid',updated_at=datetime('now') WHERE id=?").bind(o.id),
      db.prepare('INSERT INTO payments(order_id,method,amount,actor) VALUES(?,?,?,?)').bind(o.id,method,o.total,user.username)]);
    await creditPoints(db,o,user.username);
    await audit(db,user.username,'payment',`${o.code} ₹${o.total} ${method}`);
    return json({ok:true});
  }
  if(seg[1]==='orders' && seg[3]==='refund' && m==='POST'){
    if(!can(user,'billing',3)) return err('manager approval needed',403);
    const o = await db.prepare('SELECT * FROM orders WHERE id=?').bind(+seg[2]).first();
    if(!o || o.status!=='paid') return err('not refundable');
    await db.batch([
      db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").bind(o.id),
      db.prepare('INSERT INTO payments(order_id,method,amount,actor) VALUES(?,?,?,?)').bind(o.id,'refund',-o.total,user.username)]);
    if(o.customer_id && o.points_credited){
      const st = await settings(db); const earn = Math.floor(o.total/(+st.loyalty_earn_per_rupees||10));
      if(earn>0) await db.batch([
        db.prepare('UPDATE customers SET points=MAX(0,points-?) WHERE id=?').bind(earn,o.customer_id),
        db.prepare("INSERT INTO points_ledger(customer_id,delta,reason,order_id) VALUES(?,?,'refund',?)").bind(o.customer_id,-earn,o.id)]);
    }
    await audit(db,user.username,'refund',`${o.code} ₹${o.total} ${b.reason||''}`);
    return json({ok:true});
  }
  if(seg[1]==='sop' && m==='GET'){
    if(!can(user,'kitchen')) return err('forbidden',403);
    const s = await db.prepare('SELECT s.*,m.name,m.target_mins FROM sops s JOIN menu_items m ON m.id=s.item_id WHERE s.item_id=?').bind(q.get('item')||'').first();
    const rec = await db.prepare('SELECT i.name,i.unit,r.qty FROM recipes r JOIN ingredients i ON i.id=r.ingredient_id WHERE r.item_id=?').bind(q.get('item')||'').all();
    return json({sop:s||null, recipe:rec.results});
  }
  // ---- menu admin ----
  if(seg[1]==='admin' && seg[2]==='menu'){
    if(m==='GET'){ if(!can(user,'admin')&&!can(user,'settings')) return err('forbidden',403);
      return json({items:(await db.prepare('SELECT * FROM menu_items ORDER BY sort').all()).results}); }
    if(!can(user,'admin',2) && user.role!=='owner') return err('forbidden',403);
    if(m==='POST'){ const id = b.id || 'item-'+Date.now();
      await db.prepare(`INSERT OR REPLACE INTO menu_items(id,name,name_hi,category,section,station,price,description,veg,image,phase,available,featured,sort,target_mins)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,b.name,b.name_hi||null,b.category,b.section||'',b.station||'kitchen',+b.price||0,
        b.description||'',b.veg||'veg',b.image||'',+b.phase||1,b.available?1:0,b.featured?1:0,+b.sort||0,+b.target_mins||8).run();
      if(b.sop) await db.prepare('INSERT OR REPLACE INTO sops(item_id,recipe,method,serveware,quality,plating,version) VALUES(?,?,?,?,?,?,COALESCE((SELECT version+1 FROM sops WHERE item_id=?),1))')
        .bind(id,b.sop.recipe||'',b.sop.method||'',b.sop.serveware||'',b.sop.quality||'',b.sop.plating||'',id).run();
      await audit(db,user.username,'menu_edit',`${id} ${b.name} ₹${b.price}`); return json({ok:true,id}); }
    if(m==='DELETE'){ await db.prepare('DELETE FROM menu_items WHERE id=?').bind(q.get('id')).run();
      await audit(db,user.username,'menu_delete',q.get('id')); return json({ok:true}); }
  }
  if(seg[1]==='menu' && seg[2]==='soldout' && m==='POST'){
    if(!can(user,'kitchen',2) && !can(user,'admin',2)) return err('forbidden',403);
    await db.prepare('UPDATE menu_items SET available=? WHERE id=?').bind(b.available?1:0,b.id).run();
    await audit(db,user.username,'soldout',`${b.id} available=${b.available?1:0}`); return json({ok:true});
  }
  // ---- inventory ----
  if(seg[1]==='inventory'){
    if(m==='GET'){ if(!can(user,'inventory')) return err('forbidden',403);
      const rows = await db.prepare(`SELECT i.*, COALESCE((SELECT SUM(-delta) FROM stock_movements sm WHERE sm.ingredient_id=i.id AND sm.kind='sale' AND sm.created_at>datetime('now','-14 days')),0)/14.0 avg_use
        FROM ingredients i ORDER BY i.name`).all();
      for(const r of rows.results){ const use = r.avg_use>0?r.avg_use:(r.est_daily_use||0);
        r.days_in_hand = use>0? +(r.stock/use).toFixed(1) : null;
        r.reorder_point = +(use*(r.lead_days||2) + (r.min_level||0)).toFixed(1);
        r.low = r.stock < r.reorder_point; }
      return json({ingredients:rows.results}); }
    if(m==='POST' && seg[2]==='movement'){ const mod = b.kind==='purchase'?'purchases':'inventory';
      if(!can(user,mod,2)) return err('forbidden',403);
      await db.batch([
        db.prepare('UPDATE ingredients SET stock=stock+? WHERE id=?').bind(+b.delta,+b.ingredient_id),
        db.prepare('INSERT INTO stock_movements(ingredient_id,delta,kind,reason,actor) VALUES(?,?,?,?,?)')
          .bind(+b.ingredient_id,+b.delta,b.kind,b.reason||'',user.username)]);
      await audit(db,user.username,'stock_'+b.kind,`${b.ingredient_id} ${b.delta} ${b.reason||''}`); return json({ok:true}); }
    if(m==='POST' && seg[2]==='ingredient'){ if(!can(user,'inventory',2)) return err('forbidden',403);
      if(b.id) await db.prepare('UPDATE ingredients SET name=?,unit=?,min_level=?,cost_per_unit=?,supplier=?,lead_days=?,est_daily_use=?,expiry=? WHERE id=?')
        .bind(b.name,b.unit,+b.min_level||0,+b.cost_per_unit||0,b.supplier||'',+b.lead_days||2,+b.est_daily_use||0,b.expiry||null,+b.id).run();
      else await db.prepare('INSERT INTO ingredients(name,unit,stock,min_level,cost_per_unit,supplier,lead_days,est_daily_use) VALUES(?,?,?,?,?,?,?,?)')
        .bind(b.name,b.unit||'g',+b.stock||0,+b.min_level||0,+b.cost_per_unit||0,b.supplier||'',+b.lead_days||2,+b.est_daily_use||0).run();
      return json({ok:true}); }
    if(m==='GET' && seg[2]==='recipes') return json({});
  }
  if(seg[1]==='recipes'){
    if(m==='GET'){ if(!can(user,'inventory')) return err('forbidden',403);
      return json({recipes:(await db.prepare('SELECT r.item_id,r.ingredient_id,r.qty,i.name ing,i.unit FROM recipes r JOIN ingredients i ON i.id=r.ingredient_id').all()).results}); }
    if(m==='POST'){ if(!can(user,'inventory',2)) return err('forbidden',403);
      const stmts=[db.prepare('DELETE FROM recipes WHERE item_id=?').bind(b.item_id)];
      for(const l of (b.lines||[])) stmts.push(db.prepare('INSERT INTO recipes VALUES(?,?,?)').bind(b.item_id,+l.ingredient_id,+l.qty));
      await db.batch(stmts); await audit(db,user.username,'recipe_edit',b.item_id); return json({ok:true}); }
  }
  // ---- customers / loyalty ----
  if(seg[1]==='customers'){
    if(m==='GET'){ if(!can(user,'customers')&&!can(user,'loyalty')) return err('forbidden',403);
      const s = q.get('q')||'';
      return json({customers:(await db.prepare(`SELECT c.*,(SELECT COUNT(*) FROM orders o WHERE o.customer_id=c.id AND o.status='paid') visits,
        (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.customer_id=c.id AND o.status='paid') lifetime
        FROM customers c WHERE c.mobile LIKE ? OR c.name LIKE ? ORDER BY c.id DESC LIMIT 100`).bind('%'+s+'%','%'+s+'%').all()).results}); }
    if(m==='POST' && seg[2]==='points'){ if(!can(user,'loyalty',2)) return err('forbidden',403);
      await db.batch([
        db.prepare('UPDATE customers SET points=MAX(0,points+?) WHERE id=?').bind(+b.delta,+b.customer_id),
        db.prepare("INSERT INTO points_ledger(customer_id,delta,reason) VALUES(?,?,'manual: '||?)").bind(+b.customer_id,+b.delta,b.reason||'')]);
      await audit(db,user.username,'points_adjust',`${b.customer_id} ${b.delta} ${b.reason||''}`); return json({ok:true}); }
    if(m==='POST'){ if(!can(user,'customers',2)&&!can(user,'loyalty',2)) return err('forbidden',403);
      await db.prepare(`INSERT INTO customers(mobile,name,email,birthday,anniversary,consent) VALUES(?,?,?,?,?,?)
        ON CONFLICT(mobile) DO UPDATE SET name=excluded.name,email=excluded.email,birthday=excluded.birthday,anniversary=excluded.anniversary,consent=excluded.consent`)
        .bind(b.mobile,b.name||'',b.email||'',b.birthday||null,b.anniversary||null,b.consent?1:0).run(); return json({ok:true}); }
  }
  // ---- staff ----
  if(seg[1]==='staff'){
    if(m==='GET'){ if(!can(user,'staff')&&!can(user,'attendance')) return err('forbidden',403);
      const [staff,att,shifts,leave] = await Promise.all([
        db.prepare('SELECT * FROM staff WHERE active=1 ORDER BY name').all(),
        db.prepare("SELECT * FROM attendance WHERE day=date('now')").all(),
        db.prepare("SELECT * FROM shifts WHERE day>=date('now') ORDER BY day LIMIT 100").all(),
        db.prepare('SELECT l.*,s.name FROM leave_requests l JOIN staff s ON s.id=l.staff_id ORDER BY l.id DESC LIMIT 50').all()]);
      return json({staff:staff.results,attendance:att.results,shifts:shifts.results,leave:leave.results}); }
    if(m==='POST' && !seg[2]){ if(!can(user,'staff',2)) return err('forbidden',403);
      if(b.id) await db.prepare('UPDATE staff SET name=?,role=?,mobile=?,email=?,joined=?,active=? WHERE id=?')
        .bind(b.name,b.role,b.mobile||'',b.email||'',b.joined||null,b.active===0?0:1,+b.id).run();
      else await db.prepare('INSERT INTO staff(name,role,mobile,email,joined) VALUES(?,?,?,?,?)').bind(b.name,b.role,b.mobile||'',b.email||'',b.joined||null).run();
      await audit(db,user.username,'staff_edit',b.name); return json({ok:true}); }
    if(m==='POST' && seg[2]==='attendance'){ if(!can(user,'attendance',2)) return err('forbidden',403);
      if(b.action==='in') await db.prepare("INSERT INTO attendance(staff_id,day,check_in) VALUES(?,date('now'),datetime('now')) ON CONFLICT(staff_id,day) DO UPDATE SET check_in=COALESCE(check_in,excluded.check_in)").bind(+b.staff_id).run();
      else await db.prepare("UPDATE attendance SET check_out=datetime('now') WHERE staff_id=? AND day=date('now')").bind(+b.staff_id).run();
      return json({ok:true}); }
    if(m==='POST' && seg[2]==='shift'){ if(!can(user,'staff',2)&&!can(user,'attendance',3)) return err('forbidden',403);
      await db.prepare('INSERT INTO shifts(staff_id,day,start,end,note) VALUES(?,?,?,?,?)').bind(+b.staff_id,b.day,b.start,b.end,b.note||'').run(); return json({ok:true}); }
    if(m==='POST' && seg[2]==='leave'){ if(!can(user,'leave',2)) return err('forbidden',403);
      await db.prepare('INSERT INTO leave_requests(staff_id,from_day,to_day,kind,reason) VALUES(?,?,?,?,?)').bind(+b.staff_id,b.from_day,b.to_day,b.kind||'casual',b.reason||'').run(); return json({ok:true}); }
    if(m==='POST' && seg[2]==='leave-decide'){ if(!can(user,'leave',3)) return err('forbidden',403);
      await db.prepare('UPDATE leave_requests SET status=?,decided_by=? WHERE id=?').bind(b.status,user.username,+b.id).run();
      await audit(db,user.username,'leave_'+b.status,String(b.id)); return json({ok:true}); }
  }
  // ---- admin ----
  if(seg[1]==='admin'){
    if(seg[2]==='dashboard' && m==='GET'){ if(!can(user,'reports')) return err('forbidden',403);
      const [t,agg,best,alerts,fb,pts] = await Promise.all([
        db.prepare(`SELECT COALESCE(SUM(total),0) rev,COUNT(*) n FROM orders WHERE date(created_at)=date('now') AND status='paid'`).first(),
        db.prepare('SELECT * FROM daily_aggregates ORDER BY day DESC LIMIT 14').all(),
        db.prepare(`SELECT oi.name,SUM(oi.qty) qty,SUM(oi.qty*oi.price) amt FROM order_items oi JOIN orders o ON o.id=oi.order_id
          WHERE o.status='paid' AND o.created_at>datetime('now','-30 days') GROUP BY oi.name ORDER BY qty DESC LIMIT 10`).all(),
        db.prepare('SELECT * FROM alerts WHERE seen=0 ORDER BY id DESC LIMIT 20').all(),
        db.prepare('SELECT * FROM feedback ORDER BY id DESC LIMIT 20').all(),
        db.prepare('SELECT COALESCE(SUM(points),0) pts,COUNT(*) cust FROM customers').first()]);
      return json({today:t,last14:agg.results,best:best.results,alerts:alerts.results,feedback:fb.results,loyalty:pts}); }
    if(seg[2]==='settings'){ if(m==='GET'){ if(!can(user,'settings')&&user.role!=='owner') return err('forbidden',403);
        return json({settings:await settings(db)}); }
      if(user.role!=='owner' && !can(user,'settings',2)) return err('forbidden',403);
      const stmts = Object.entries(b.settings||{}).map(([k,v])=>db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').bind(k,String(v)));
      if(stmts.length) await db.batch(stmts);
      await audit(db,user.username,'settings_edit',Object.keys(b.settings||{}).join(',')); return json({ok:true}); }
    if(seg[2]==='users'){ if(user.role!=='owner') return err('owner only',403);
      if(m==='GET'){ await ensureRecovery(db); return json({users:(await db.prepare('SELECT id,username,display_name,role,must_change,active,email FROM users').all()).results,
        rights:(await db.prepare('SELECT * FROM role_rights').all()).results, modules:MODULES}); }
      if(m==='POST' && seg[3]==='rights'){ const stmts=[];
        for(const r of (b.rights||[])){ if(r.role==='owner') continue;
          stmts.push(db.prepare('INSERT OR REPLACE INTO role_rights VALUES(?,?,?)').bind(r.role,r.module,+r.level)); }
        if(stmts.length) await db.batch(stmts);
        await audit(db,user.username,'rights_edit',JSON.stringify(b.rights).slice(0,300)); return json({ok:true}); }
      if(m==='POST'){ // create/update/reset
        if(b.reset_pin){ const u = await db.prepare('SELECT * FROM users WHERE id=?').bind(+b.id).first();
          await db.prepare('UPDATE users SET pass_hash=?,must_change=1,failed=0,locked_until=NULL,active=1 WHERE id=?').bind(await sha(u.salt+':'+b.reset_pin),u.id).run();
          await audit(db,user.username,'pin_reset',u.username); return json({ok:true}); }
        if(b.id){ const owners = await db.prepare("SELECT COUNT(*) n FROM users WHERE role='owner' AND active=1").first();
          const cur = await db.prepare('SELECT role FROM users WHERE id=?').bind(+b.id).first();
          if(cur.role==='owner' && (b.role!=='owner'||b.active===0) && owners.n<=1) return err('cannot remove last owner');
          await ensureRecovery(db); await db.prepare('UPDATE users SET display_name=?,role=?,active=?,email=COALESCE(?,email) WHERE id=?').bind(b.display_name,b.role,b.active===0?0:1,(b.email===undefined?null:b.email),+b.id).run();
        } else { const salt='bluroa-'+b.username;
          await db.prepare('INSERT INTO users(username,display_name,role,salt,pass_hash,must_change) VALUES(?,?,?,?,?,1)')
            .bind(b.username,b.display_name,b.role,salt,await sha(salt+':'+(b.pin||'1234'))).run(); }
        await audit(db,user.username,'user_edit',b.username||String(b.id)); return json({ok:true}); } }
    if(seg[2]==='coupons'){ if(m==='GET') return json({coupons:(await db.prepare('SELECT * FROM coupons').all()).results});
      if(!can(user,'admin',2)&&user.role!=='owner') return err('forbidden',403);
      await db.prepare('INSERT OR REPLACE INTO coupons VALUES(?,?,?,?,?,?)').bind(b.code.toUpperCase(),b.kind||'percent',+b.value,+b.min_bill||0,b.active?1:0,b.expires||null).run();
      return json({ok:true}); }
    if(seg[2]==='campaigns'){ if(m==='GET') return json({campaigns:(await db.prepare('SELECT * FROM campaigns').all()).results});
      if(!can(user,'campaigns',2)) return err('forbidden',403);
      await db.prepare('INSERT OR REPLACE INTO campaigns(id,name,template,trigger_kind,offer_code,budget_cap,active) VALUES(?,?,?,?,?,?,?)')
        .bind(b.id||null,b.name,b.template,b.trigger_kind,b.offer_code,+b.budget_cap||0,0).run(); // sending stays off until WhatsApp connected
      return json({ok:true,note:'saved; sending disabled until WhatsApp provider connected'}); }
    if(seg[2]==='audit' && m==='GET'){ if(!can(user,'admin')&&user.role!=='owner') return err('forbidden',403);
      return json({audit:(await db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all()).results}); }
    if(seg[2]==='dayclose'){ if(m==='GET'){ const pays = await db.prepare(`SELECT method,SUM(amount) s FROM payments WHERE date(created_at)=date('now') GROUP BY method`).all();
        return json({today:Object.fromEntries(pays.results.map(x=>[x.method,x.s])),
          history:(await db.prepare('SELECT * FROM day_close ORDER BY day DESC LIMIT 14').all()).results}); }
      if(!can(user,'billing',3)) return err('forbidden',403);
      await db.prepare(`INSERT OR REPLACE INTO day_close(day,expected_cash,counted_cash,upi,card,note,actor) VALUES(date('now'),?,?,?,?,?,?)`)
        .bind(+b.expected_cash||0,+b.counted_cash||0,+b.upi||0,+b.card||0,b.note||'',user.username).run();
      await audit(db,user.username,'day_close',JSON.stringify(b)); return json({ok:true}); }
    if(seg[2]==='export' && m==='GET'){ if(!can(user,'reports',4)&&user.role!=='owner') return err('export forbidden',403);
      const kind = q.get('kind')||'orders';
      const sql = {orders:`SELECT o.code,o.created_at,o.table_id,o.status,o.pay_mode,o.total,o.discount,o.gst_amount,c.mobile FROM orders o LEFT JOIN customers c ON c.id=o.customer_id ORDER BY o.id DESC LIMIT 5000`,
        customers:'SELECT mobile,name,email,points,birthday,anniversary,consent,created_at FROM customers',
        menu:'SELECT id,name,category,price,phase,available FROM menu_items ORDER BY sort',
        inventory:'SELECT name,unit,stock,min_level,cost_per_unit,supplier FROM ingredients ORDER BY name',
        attendance:'SELECT s.name,a.day,a.check_in,a.check_out FROM attendance a JOIN staff s ON s.id=a.staff_id ORDER BY a.day DESC LIMIT 5000'}[kind];
      if(!sql) return err('bad export kind');
      const rows = (await db.prepare(sql).all()).results;
      const cols = rows.length?Object.keys(rows[0]):[];
      const csv = [cols.join(','),...rows.map(r=>cols.map(c=>`"${String(r[c]??'').replace(/"/g,'""')}"`).join(','))].join('\n');
      return new Response(csv,{headers:{'content-type':'text/csv','content-disposition':`attachment; filename=bluroa-${kind}.csv`}}); }
    if(seg[2]==='tables' && m==='GET') return json({tables:(await db.prepare('SELECT * FROM cafe_tables WHERE active=1').all()).results,
      base_url:(await settings(db)).base_url});
  }
  return err('not found',404);
}

async function placeOrder(db, b){
  const items = (b.items||[]).filter(i=>i.id && +i.qty>0);
  if(!items.length) return err('empty cart');
  const mobile = String(b.mobile||'').replace(/\D/g,'').slice(-10);
  if(mobile.length<10) return err('valid mobile number required at checkout');
  const ids = items.map(i=>i.id);
  const menu = (await db.prepare(`SELECT id,name,price,station,available,phase FROM menu_items WHERE id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all()).results;
  const byId = Object.fromEntries(menu.map(x=>[x.id,x]));
  let subtotal = 0; const lines = [];
  for(const i of items){ const mi = byId[i.id];
    if(!mi || mi.phase!==1) return err('item not on live menu: '+i.id);
    if(!mi.available) return err(mi.name+' is sold out');
    const qty = Math.min(20,+i.qty); subtotal += mi.price*qty;
    lines.push({item_id:mi.id,name:mi.name,price:mi.price,qty,notes:i.notes||'',station:mi.station}); }
  const st = await settings(db);
  let discount = 0, coupon = null;
  if(b.coupon){ const c = await db.prepare("SELECT * FROM coupons WHERE code=? AND active=1 AND (expires IS NULL OR expires>=date('now'))").bind(String(b.coupon).toUpperCase()).first();
    if(c && subtotal>=(c.min_bill||0)){ coupon=c.code; discount = c.kind==='percent'?Math.round(subtotal*c.value/100):Math.min(subtotal,+c.value); } }
  // customer + loyalty redemption (balance checked server-side)
  let cust = await db.prepare('SELECT * FROM customers WHERE mobile=?').bind(mobile).first();
  if(!cust){ const r = await db.prepare('INSERT INTO customers(mobile,name,consent) VALUES(?,?,?)').bind(mobile,b.name||'',b.consent?1:0).run();
    cust = {id:r.meta.last_row_id, points:0}; }
  let redeem = 0, redeemVal = 0;
  if(+b.points_redeem>0){ const min = +st.loyalty_min_redeem||100, val = +st.loyalty_point_value||0.5;
    redeem = Math.min(+b.points_redeem, cust.points||0);
    if(redeem>=min){ redeemVal = Math.min(Math.floor(redeem*val), subtotal-discount); redeem = Math.ceil(redeemVal/val); }
    else redeem = 0; }
  const total = subtotal - discount - redeemVal;
  const gstPct = +st.gst_percent||5;
  const gst = st.gst_included==='1' ? Math.round(total*gstPct/(100+gstPct)) : Math.round(total*gstPct/100);
  const payMode = ['tab','online_test'].includes(b.pay_mode)?b.pay_mode:'counter';
  if(payMode==='tab'){ const open = await db.prepare(`SELECT COALESCE(SUM(total),0) s FROM orders WHERE mobile=? AND pay_mode='tab' AND status NOT IN ('paid','cancelled')`).bind(mobile).first();
    if(open.s + total > (+st.tab_limit||1000)) return err(`tab limit ₹${st.tab_limit} exceeded — please settle at counter`); }
  const code = 'BLR-' + (1000 + Math.floor(Math.random()*9000)) + '-' + Date.now().toString(36).slice(-3).toUpperCase();
  const gt = token();
  const r = await db.prepare(`INSERT INTO orders(code,table_id,channel,customer_id,mobile,guest_token,status,pay_mode,subtotal,discount,points_redeemed,points_value,total,gst_amount,coupon,notes)
    VALUES(?,?,?,?,?,?, 'placed',?,?,?,?,?,?,?,?,?)`).bind(code,b.table_id||'takeaway',b.channel||'qr',cust.id,mobile,gt,
    payMode,subtotal,discount,redeem,redeemVal,total,gst,coupon,b.notes||'').run();
  const oid = r.meta.last_row_id;
  const stmts = lines.map(l=>db.prepare('INSERT INTO order_items(order_id,item_id,name,price,qty,notes,station) VALUES(?,?,?,?,?,?,?)')
    .bind(oid,l.item_id,l.name,l.price,l.qty,l.notes,l.station));
  if(redeem>0){ stmts.push(db.prepare('UPDATE customers SET points=points-? WHERE id=?').bind(redeem,cust.id));
    stmts.push(db.prepare("INSERT INTO points_ledger(customer_id,delta,reason,order_id) VALUES(?,?,'redeem',?)").bind(cust.id,-redeem,oid)); }
  await db.batch(stmts);
  return json({ok:true,code,token:gt,order_id:oid,total,gst_amount:gst,
    gst_note:`GST ${gstPct}% ${st.gst_included==='1'?'included':'extra'}: ₹${gst} (CGST ₹${Math.ceil(gst/2)} + SGST ₹${Math.floor(gst/2)})`,
    pay_note: payMode==='online_test' ? 'Online payment is in TEST mode — please pay at counter.' : 'Please pay at counter (UPI / card / cash).'});
}
