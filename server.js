// Static server + accounts (numeric player ID + Google) + leaderboard API (no dependencies). Run: node server.js
// Env: PORT, GOOGLE_CLIENT_ID (enables "Continue with Google"),
//      SUPABASE_URL + SUPABASE_SERVICE_KEY (unified Supabase DB; tables wg_players/wg_sessions/wg_scores),
//      ADMIN_PASSWORD (enables the /admin dashboard; leave unset to disable it),
//      SCORES_FILE / USERS_FILE (JSON-file fallback when Supabase is not configured)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||3000;
const FILE=process.env.SCORES_FILE||path.join(__dirname,'scores.json');
const UFILE=process.env.USERS_FILE||path.join(__dirname,'users.json');
const GCID=(process.env.GOOGLE_CLIENT_ID||'').trim();
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.json':'application/json','.ico':'image/x-icon'};
let scores=[];try{scores=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(e){}
let t=null;const save=()=>{clearTimeout(t);t=setTimeout(()=>fs.writeFile(FILE,JSON.stringify(scores),()=>{}),500)};

/* ---------- storage: Supabase (preferred) or local JSON files ---------- */
const SB_URL=(process.env.SUPABASE_URL||'').trim().replace(/\/+$/,'');
const SB_KEY=(process.env.SUPABASE_SERVICE_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
const USE_SB=!!(SB_URL&&SB_KEY);
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const scrypt=(pw,salt)=>new Promise((ok,no)=>crypto.scrypt(pw,salt,32,(e,k)=>e?no(e):ok(k.toString('hex'))));
const cleanName=s=>String(s||'').replace(/[<>]/g,'').replace(/\s+/g,' ').trim().slice(0,16);
const enc=encodeURIComponent;
async function sb(method,pathq,body,prefer){
 const r=await fetch(SB_URL+'/rest/v1/'+pathq,{method,headers:Object.assign({apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,'Content-Type':'application/json'},prefer?{Prefer:prefer}:{}),body:body===undefined?undefined:JSON.stringify(body)});
 if(r.status===409)throw new Error('dup');
 if(!r.ok)throw new Error('db '+r.status);
 const t=await r.text();return t?JSON.parse(t):null;
}
async function sbCount(table,filter){
 const r=await fetch(SB_URL+'/rest/v1/'+table+'?select=*'+(filter?'&'+filter:'')+'&limit=1',{headers:{apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,Prefer:'count=exact'}});
 if(!r.ok)throw new Error('db '+r.status);
 const m=/\/(\d+)$/.exec(r.headers.get('content-range')||'');return m?+m[1]:0;
}
function aggStats(players,google,scoreRows,sessions,rows){
 const weapons={};let bw=0,bs=0,sw=0;
 for(const r of rows){weapons[r.weapon]=(weapons[r.weapon]||0)+1;bw=Math.max(bw,r.wave);bs=Math.max(bs,r.score);sw+=r.wave}
 return{players,google,scores:scoreRows,sessions,weapons,bestWave:bw,bestScore:bs,avgWave:rows.length?Math.round(sw/rows.length*10)/10:0};
}
const rowUser=r=>r&&{id:r.id,name:r.name,salt:r.salt,hash:r.hash,g:r.google_sub};
const SBStore={
 async user(id){return rowUser((await sb('GET','wg_players?id=eq.'+enc(id)+'&select=*'))[0])},
 async userByGoogle(sub){return rowUser((await sb('GET','wg_players?google_sub=eq.'+enc(sub)+'&select=*'))[0])},
 async addUser(u){await sb('POST','wg_players',{id:u.id,name:u.name,salt:u.salt,hash:u.hash,google_sub:u.g},'return=minimal')},
 async rename(id,name){await sb('PATCH','wg_players?id=eq.'+enc(id),{name},'return=minimal')},
 async addSession(h,id){
  await sb('POST','wg_sessions',{token_hash:h,player_id:id},'return=minimal');
  const old=await sb('GET','wg_sessions?player_id=eq.'+enc(id)+'&select=token_hash&order=created_at.desc&offset=5&limit=50');   // keep the 5 newest
  if(old&&old.length)await sb('DELETE','wg_sessions?token_hash=in.('+old.map(o=>'"'+o.token_hash+'"').join(',')+')',undefined,'return=minimal');
 },
 async session(h){const r=(await sb('GET','wg_sessions?token_hash=eq.'+enc(h)+'&select=wg_players(*)'))[0];return r&&rowUser(r.wg_players)},
 async delSession(h){await sb('DELETE','wg_sessions?token_hash=eq.'+enc(h),undefined,'return=minimal')},
 async top(){return(await sb('GET','wg_scores?select=player_id,wave,score,weapon,wg_players(name)&order=wave.desc,score.desc&limit=50')).map(r=>({id:r.player_id,name:r.wg_players?r.wg_players.name:'?',wave:r.wave,score:r.score,weapon:r.weapon}))},
 async submit(me,rec){await sb('POST','rpc/wg_submit_score',{p_id:me.id,p_wave:rec.wave,p_score:rec.score,p_weapon:rec.weapon})},
 /* admin */
 async stats(){
  const[a,b,c,d,rows]=await Promise.all([sbCount('wg_players'),sbCount('wg_players','google_sub=not.is.null'),sbCount('wg_scores'),sbCount('wg_sessions'),sb('GET','wg_scores?select=wave,score,weapon&limit=5000')]);
  return aggStats(a,b,c,d,rows||[]);
 },
 async players(q){
  let f='wg_players?select=id,name,google_sub,hash,wg_scores(wave,score,weapon)&limit=200';
  if(q)f+=/^\d+$/.test(q)?'&id=eq.'+enc(q):'&name=ilike.'+enc('*'+q.replace(/[*,()]/g,'')+'*');
  return(await sb('GET',f)).map(r=>{const s=[].concat(r.wg_scores||[]).sort((x,y)=>y.wave-x.wave||y.score-x.score)[0];
   return{id:r.id,name:r.name,google:!!r.google_sub,pw:!!r.hash,wave:s?s.wave:0,score:s?s.score:0,weapon:s?s.weapon:''}});
 },
 async setPw(id,salt,hash){await sb('PATCH','wg_players?id=eq.'+enc(id),{salt,hash},'return=minimal')},
 async kick(id){await sb('DELETE','wg_sessions?player_id=eq.'+enc(id),undefined,'return=minimal')},
 async delScore(id){await sb('DELETE','wg_scores?player_id=eq.'+enc(id),undefined,'return=minimal')},
 async delPlayer(id){await this.delScore(id);await this.kick(id);await sb('DELETE','wg_players?id=eq.'+enc(id),undefined,'return=minimal')},
 async resetScores(){await sb('DELETE','wg_scores?player_id=not.is.null',undefined,'return=minimal')}
};
let DB={users:{},google:{},sessions:{}};   // file mode: users[id]={id,name,salt,hash,g,created} ; google[sub]=id ; sessions[sha256(token)]={id,t}
if(!USE_SB)try{const d=JSON.parse(fs.readFileSync(UFILE,'utf8'));DB=Object.assign(DB,d)}catch(e){}
let ut=null;const saveU=()=>{clearTimeout(ut);ut=setTimeout(()=>fs.writeFile(UFILE,JSON.stringify(DB),()=>{}),400)};
const FileStore={
 async user(id){return DB.users[id]||null},
 async userByGoogle(sub){return DB.users[DB.google[sub]]||null},
 async addUser(u){if(DB.users[u.id])throw new Error('dup');DB.users[u.id]=Object.assign({created:Date.now()},u);if(u.g)DB.google[u.g]=u.id;saveU()},
 async rename(id,name){if(DB.users[id]){DB.users[id].name=name;saveU()}},
 async addSession(h,id){
  DB.sessions[h]={id,t:Date.now()};
  const mine=Object.entries(DB.sessions).filter(([,s])=>s.id===id).sort((a,b)=>a[1].t-b[1].t);
  while(mine.length>5)delete DB.sessions[mine.shift()[0]];saveU();
 },
 async session(h){const s=DB.sessions[h];return s&&DB.users[s.id]||null},
 async delSession(h){delete DB.sessions[h];saveU()},
 async top(){return[...scores].sort((a,b)=>b.wave-a.wave||b.score-a.score).slice(0,50).map(s=>{const us=s.id&&DB.users[s.id];return us?Object.assign({},s,{name:us.name}):s})},
 async submit(me,rec){
  const r=Object.assign({id:me.id,name:me.name,t:Date.now()},rec),i=scores.findIndex(s=>s.id===me.id);
  if(i<0)scores.push(r);else if(better(r,scores[i]))scores[i]=r;
  if(scores.length>2000)scores=scores.sort((a,b)=>b.wave-a.wave||b.score-a.score).slice(0,1000);
  save();
 },
 /* admin */
 async stats(){
  const us=Object.values(DB.users);
  return aggStats(us.length,us.filter(u=>u.g).length,scores.length,Object.keys(DB.sessions).length,scores);
 },
 async players(q){
  const best={};for(const s of scores)if(!best[s.id]||better(s,best[s.id]))best[s.id]=s;
  const ql=(q||'').toLowerCase();
  return Object.values(DB.users).filter(u=>!ql||u.id===q||String(u.name).toLowerCase().includes(ql)).slice(0,200)
   .map(u=>{const s=best[u.id];return{id:u.id,name:u.name,google:!!u.g,pw:!!u.hash,wave:s?s.wave:0,score:s?s.score:0,weapon:s?s.weapon:''}});
 },
 async setPw(id,salt,hash){if(DB.users[id]){DB.users[id].salt=salt;DB.users[id].hash=hash;saveU()}},
 async kick(id){for(const[h,s]of Object.entries(DB.sessions))if(s.id===id)delete DB.sessions[h];saveU()},
 async delScore(id){scores=scores.filter(s=>s.id!==id);save()},
 async delPlayer(id){
  const u=DB.users[id];await this.delScore(id);await this.kick(id);
  if(u){if(u.g)delete DB.google[u.g];delete DB.users[id];saveU()}
 },
 async resetScores(){scores=[];save()}
};
const store=USE_SB?SBStore:FileStore;
console.log('storage:',USE_SB?'Supabase':'local JSON files');
async function addNewUser(base){   // allocates a unique 8-digit ID (retries on collision)
 for(let i=0;i<20;i++){
  const u=Object.assign({id:String(10000000+crypto.randomInt(90000000)),salt:'',hash:'',g:null},base);
  try{await store.addUser(u);return u}catch(e){if(e.message!=='dup')throw e}
 }
 throw new Error('id');
}
async function newSession(id){const tok=crypto.randomBytes(24).toString('hex');await store.addSession(sha(tok),id);return tok}
const authUser=async req=>{const m=/^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization||'');return m?store.session(sha(m[1])):null};
const pub=u=>({id:u.id,name:u.name,google:!!u.g,pw:!!u.hash});
const hits=new Map();   // crude per-IP rate limit for auth endpoints
function limited(req){
 const ip=(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim(),n=Date.now(),a=(hits.get(ip)||[]).filter(x=>n-x<60000);
 a.push(n);hits.set(ip,a);if(hits.size>5000)hits.clear();return a.length>12;
}
async function verifyGoogle(cred){
 if(!GCID)throw new Error('nocfg');
 const r=await fetch('https://oauth2.googleapis.com/tokeninfo?id_token='+encodeURIComponent(cred));
 if(!r.ok)throw new Error('bad');const p=await r.json();
 if(p.aud!==GCID||!/^(https:\/\/)?accounts\.google\.com$/.test(p.iss||'')||+p.exp*1000<Date.now()||String(p.email_verified)!=='true'||!p.sub)throw new Error('bad');
 return p;
}

const ADMIN_PW=(process.env.ADMIN_PASSWORD||'').trim();
const adminTok=new Map();   // admin session token -> expiry (ms)
const adminOk=req=>{const t=String(req.headers['x-admin-token']||''),e=adminTok.get(t);if(e&&e>Date.now())return true;adminTok.delete(t);return false};
const WEAPONS=new Set(['pistol','smg','carbine','shotgun','sniper','minigun','launcher','rpg','plasma_rifle','plasma_cannon','katana','bow']);
const better=(a,b)=>a.wave>b.wave||(a.wave===b.wave&&a.score>b.score);
function send(res,code,obj){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
function body(req,res,cb){
 let b='';req.on('data',c=>{b+=c;if(b.length>4000)req.destroy()});
 req.on('end',async()=>{let d;try{d=JSON.parse(b||'{}')}catch(e){return send(res,400,{error:'bad'})}
  try{await cb(d)}catch(e){e.message==='nocfg'?send(res,503,{error:'nocfg'}):/^db/.test(e.message)?send(res,500,{error:'db'}):send(res,400,{error:'bad'})}});
}
http.createServer((req,res)=>{
 const u=new URL(req.url,'http://x');
if(u.pathname==='/api/config')return send(res,200,{google:GCID});
 if(u.pathname.startsWith('/api/admin/')){
  if(!ADMIN_PW)return send(res,503,{error:'noadmin'});
  const ep=u.pathname.slice(11);
  if(ep==='login'&&req.method==='POST'){
   if(limited(req))return send(res,429,{error:'rate'});
   return body(req,res,async d=>{
    if(!crypto.timingSafeEqual(Buffer.from(sha(String(d.password||''))),Buffer.from(sha(ADMIN_PW))))return send(res,401,{error:'login'});
    const tok=crypto.randomBytes(24).toString('hex');adminTok.set(tok,Date.now()+12*3600e3);
    if(adminTok.size>50)for(const[k,v]of adminTok)if(v<Date.now())adminTok.delete(k);
    send(res,200,{token:tok});
   });
  }
  if(!adminOk(req))return send(res,401,{error:'auth'});
  if(ep==='stats'&&req.method==='GET')return store.stats().then(st=>send(res,200,Object.assign(st,{storage:USE_SB?'Supabase':'ملفات محلية',googleOn:!!GCID,uptime:Math.round(process.uptime())}))).catch(()=>send(res,500,{error:'db'}));
  if(ep==='players'&&req.method==='GET')return store.players(String(u.searchParams.get('q')||'').slice(0,40).trim()).then(l=>send(res,200,l)).catch(()=>send(res,500,{error:'db'}));
  if(ep==='player'&&req.method==='POST')return body(req,res,async d=>{
   const id=String(d.id||'').replace(/\D/g,'').slice(0,8),us=await store.user(id);
   if(!us)return send(res,404,{error:'nouser'});
   if(d.action==='rename'){const n=cleanName(d.name);if(!n)return send(res,400,{error:'bad'});await store.rename(id,n)}
   else if(d.action==='resetpw'){const pw=String(d.password||'');if(pw.length<6||pw.length>100)return send(res,400,{error:'bad'});const salt=crypto.randomBytes(16).toString('hex');await store.setPw(id,salt,await scrypt(pw,salt));await store.kick(id)}
   else if(d.action==='kick')await store.kick(id);
   else if(d.action==='delscore')await store.delScore(id);
   else if(d.action==='delete')await store.delPlayer(id);
   else return send(res,400,{error:'bad'});
   send(res,200,{ok:1});
  });
  if(ep==='reset-scores'&&req.method==='POST')return body(req,res,async d=>{if(d.confirm!=='RESET')return send(res,400,{error:'bad'});await store.resetScores();send(res,200,{ok:1})});
  return send(res,404,{error:'nf'});
 }
 if(u.pathname==='/api/me'&&req.method==='GET'){return authUser(req).then(me=>me?send(res,200,pub(me)):send(res,401,{error:'auth'})).catch(()=>send(res,500,{error:'db'}))}
 if(u.pathname==='/api/register'&&req.method==='POST'){
  if(limited(req))return send(res,429,{error:'rate'});
  return body(req,res,async d=>{
   const name=cleanName(d.name),pw=String(d.password||'');
   if(!name||pw.length<6||pw.length>100)return send(res,400,{error:'bad'});
   const salt=crypto.randomBytes(16).toString('hex'),us=await addNewUser({name,salt,hash:await scrypt(pw,salt)});
   send(res,200,Object.assign(pub(us),{token:await newSession(us.id)}));
  });
 }
 if(u.pathname==='/api/login'&&req.method==='POST'){
  if(limited(req))return send(res,429,{error:'rate'});
  return body(req,res,async d=>{
   const us=await store.user(String(d.id||'').replace(/\D/g,'').slice(0,8));
   if(!us||!us.hash)return send(res,401,{error:'login'});
   const h=await scrypt(String(d.password||''),us.salt);
   if(!crypto.timingSafeEqual(Buffer.from(h),Buffer.from(us.hash)))return send(res,401,{error:'login'});
   send(res,200,Object.assign(pub(us),{token:await newSession(us.id)}));
  });
 }
 if(u.pathname==='/api/google'&&req.method==='POST'){
  if(limited(req))return send(res,429,{error:'rate'});
  return body(req,res,async d=>{
   const p=await verifyGoogle(String(d.credential||''));
   let us=await store.userByGoogle(p.sub),isNew=false;
   if(!us){us=await addNewUser({name:cleanName(p.given_name||p.name)||'لاعب',g:p.sub});isNew=true}
   send(res,200,Object.assign(pub(us),{token:await newSession(us.id),isNew}));
  });
 }
 if(u.pathname==='/api/rename'&&req.method==='POST'){
  return body(req,res,async d=>{const me=await authUser(req);if(!me)return send(res,401,{error:'auth'});const n=cleanName(d.name);if(!n)return send(res,400,{error:'bad'});await store.rename(me.id,n);me.name=n;send(res,200,pub(me))});
 }
 if(u.pathname==='/api/logout'&&req.method==='POST'){
  const m=/^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization||'');if(m)store.delSession(sha(m[1])).catch(()=>{});return send(res,200,{ok:1});
 }
 if(u.pathname==='/api/scores'){
  if(req.method==='GET')return store.top().then(l=>send(res,200,l)).catch(()=>send(res,500,{error:'db'}));
  if(req.method==='POST'){
   return body(req,res,async d=>{
    const me=await authUser(req);if(!me)return send(res,401,{error:'auth'});
    const wave=Math.floor(+d.wave),score=Math.floor(+d.score);
    if(!(wave>=1&&wave<=500)||!(score>=0&&score<=5e6))return send(res,400,{error:'bad'});
    await store.submit(me,{wave,score,weapon:WEAPONS.has(d.weapon)?d.weapon:'pistol'});
    send(res,200,{ok:1});
   });
  }
  return send(res,405,{error:'method'});
 }
 let p=decodeURIComponent(u.pathname);if(p==='/')p='/index.html';if(p==='/admin')p='/admin.html';
 const f=path.normalize(path.join(__dirname,p));
 if(!f.startsWith(__dirname)||/server\.js|scores\.json|users\.json|package\.json|\.git/.test(f)){res.writeHead(404);return res.end('Not found')}
 fs.readFile(f,(err,data)=>{
  if(err){res.writeHead(404);return res.end('Not found')}
  res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Cache-Control':'public, max-age=3600'});res.end(data);
 });
}).listen(PORT,()=>console.log('listening on '+PORT));
