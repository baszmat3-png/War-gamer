// Static server + simple leaderboard API (no dependencies). Run: node server.js
const http=require('http'),fs=require('fs'),path=require('path');
const PORT=process.env.PORT||3000;
const FILE=process.env.SCORES_FILE||path.join(__dirname,'scores.json');
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.json':'application/json','.ico':'image/x-icon'};
let scores=[];try{scores=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(e){}
let t=null;const save=()=>{clearTimeout(t);t=setTimeout(()=>fs.writeFile(FILE,JSON.stringify(scores),()=>{}),500)};
const WEAPONS=new Set(['pistol','smg','carbine','shotgun','sniper','minigun','launcher','rpg','plasma_rifle','plasma_cannon','katana','bow']);
const better=(a,b)=>a.wave>b.wave||(a.wave===b.wave&&a.score>b.score);
function send(res,code,obj){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
http.createServer((req,res)=>{
 const u=new URL(req.url,'http://x');
 if(u.pathname==='/api/scores'){
  if(req.method==='GET'){
   const top=[...scores].sort((a,b)=>b.wave-a.wave||b.score-a.score).slice(0,50);
   return send(res,200,top);
  }
  if(req.method==='POST'){
   let body='';req.on('data',c=>{body+=c;if(body.length>2000)req.destroy()});
   req.on('end',()=>{
    try{
     const d=JSON.parse(body);
     const name=String(d.name||'').replace(/[<>]/g,'').trim().slice(0,16);
     const wave=Math.floor(+d.wave),score=Math.floor(+d.score);
     if(!name||!(wave>=1&&wave<=500)||!(score>=0&&score<=5e6))return send(res,400,{error:'bad'});
     const weapon=WEAPONS.has(d.weapon)?d.weapon:'pistol';
     const rec={name,wave,score,weapon,t:Date.now()};
     const i=scores.findIndex(s=>s.name===name);
     if(i<0)scores.push(rec);else if(better(rec,scores[i]))scores[i]=rec;
     if(scores.length>2000)scores=scores.sort((a,b)=>b.wave-a.wave||b.score-a.score).slice(0,1000);
     save();send(res,200,{ok:1});
    }catch(e){send(res,400,{error:'bad'})}
   });return;
  }
  return send(res,405,{error:'method'});
 }
 let p=decodeURIComponent(u.pathname);if(p==='/')p='/index.html';
 const f=path.normalize(path.join(__dirname,p));
 if(!f.startsWith(__dirname)||/server\.js|scores\.json|package\.json/.test(f)){res.writeHead(404);return res.end('Not found')}
 fs.readFile(f,(err,data)=>{
  if(err){res.writeHead(404);return res.end('Not found')}
  res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Cache-Control':'public, max-age=3600'});res.end(data);
 });
}).listen(PORT,()=>console.log('listening on '+PORT));
