/* =========================================================
   2D DayZ —— 多人客户端
   输入上报 + 服务器状态插值渲染 + 本地预测
   ========================================================= */
"use strict";

/* ---------- 工具 ---------- */
const TAU = Math.PI * 2;
const rand = (a,b)=>a+Math.random()*(b-a);
const clamp = (v,a,b)=>v<a?a:(v>b?b:v);
const lerp = (a,b,t)=>a+(b-a)*t;
const dist2 = (ax,ay,bx,by)=>{const dx=ax-bx,dy=ay-by;return dx*dx+dy*dy;};
const angTo = (ax,ay,bx,by)=>Math.atan2(by-ay,bx-ax);

/* ---------- Canvas ---------- */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const miniC = document.getElementById('miniCanvas');
const mctx = miniC.getContext('2d');
let VW=0,VH=0,DPR=Math.min(window.devicePixelRatio||1,2);
function resize(){ VW=window.innerWidth;VH=window.innerHeight;canvas.width=VW*DPR;canvas.height=VH*DPR;canvas.style.width=VW+'px';canvas.style.height=VH+'px';ctx.setTransform(DPR,0,0,DPR,0,0); }
addEventListener('resize',resize); resize();

/* ---------- 输入 ---------- */
const keys={}; const mouse={x:0,y:0,wx:0,wy:0,down:false};
addEventListener('keydown',e=>{keys[e.code]=true; if(['KeyW','KeyA','KeyS','KeyD','Space'].includes(e.code))e.preventDefault();});
addEventListener('keyup',e=>{keys[e.code]=false;});
canvas.addEventListener('mousemove',e=>{mouse.x=e.clientX;mouse.y=e.clientY;});
canvas.addEventListener('mousedown',e=>{if(e.button===0)mouse.down=true;});
addEventListener('mouseup',e=>{if(e.button===0)mouse.down=false;});
canvas.addEventListener('contextmenu',e=>e.preventDefault());

/* ---------- 游戏常量（与服务器一致） ---------- */
const WORLD={w:6000,h:6000};
const TYPES={TREE:'tree',BUSH:'bush',ROCK:'rock',HOUSE:'house',BIGHOUSE:'bighouse',MILITARY:'military',HOSPITAL:'hospital',CAR:'car',CRATE:'crate',WATER:'water',FIELD:'field',CAMPFIRE:'campfire'};
const WEAPONS={
  fists:{name:'拳头',melee:true,cd:0.42},knife:{name:'小刀',melee:true},bat:{name:'球棒',melee:true},
  pistol:{name:'手枪',mag:12,ammoType:'9mm',reload:1.1,cd:0.28,auto:false,melee:false},
  smg:{name:'冲锋枪',mag:30,ammoType:'9mm',reload:1.7,cd:0.075,auto:true,melee:false},
  shotgun:{name:'霰弹枪',mag:6,ammoType:'buck',reload:2.0,cd:0.85,auto:false,melee:false},
  rifle:{name:'步枪',mag:10,ammoType:'rifle',reload:2.2,cd:0.16,auto:false,melee:false},
  sniper:{name:'狙击枪',mag:5,ammoType:'rifle',reload:2.8,cd:1.25,auto:false,melee:false},
};
const STATUS_DEFS={bleeding:{icon:'🩸',name:'出血'},fracture:{icon:'🦴',name:'骨折'},infection:{icon:'☣️',name:'感染'},unconsc:{icon:'😵',name:'昏迷'},hungry:{icon:'🍖',name:'饥饿'},thirsty:{icon:'👄',name:'脱水'}};

/* ---------- 状态 ---------- */
let ws=null; let myId=null;
const world={roads:[],staticObjs:[],lootSpots:[]};
let self=null;                 // 服务器权威的自己（health/inventory等）
const remotePlayers=new Map(); // id -> {x,y,angle,...,lx,ly} 用于插值
const zombies=[];              // 当前帧丧尸
const bullets=[];              // 当前帧子弹
const drops=[];                // 地面掉落
let serverTime=6*3600;
let myKills=0, onlineCount=0;
let cam={x:WORLD.w/2,y:WORLD.h/2};
let lastSentInput=0;

/* 本地预测状态（仅位置，让移动手感不依赖网络） */
const pred={x:WORLD.w/2,y:WORLD.h/2,angle:0};

/* ---------- 网络 ---------- */
const chatLog=document.getElementById('chatLog');
const chatInput=document.getElementById('chatInput');
let chatOpen=false;

function connect(url){
  const connMsg=document.getElementById('connMsg');
  connMsg.textContent='正在连接 '+url+' …';
  try { ws=new WebSocket(url); } catch(e){ connMsg.textContent='连接失败：'+e.message; return; }
  ws.onopen=()=>{ connMsg.textContent='已连接！'; };
  ws.onclose=()=>{ if(game.state==='playing'){ game.state='disconnected'; connMsg.textContent='连接断开，请刷新重连'; } };
  ws.onerror=()=>{ connMsg.textContent='连接出错，检查服务器地址'; };
  ws.onmessage=ev=>{
    let msg; try{msg=JSON.parse(ev.data);}catch(e){return;}
    handle(msg);
  };
}

function send(msg){ if(ws&&ws.readyState===1) ws.send(JSON.stringify(msg)); }

function handle(msg){
  switch(msg.t){
    case 'init': {
      myId=msg.id;
      world.roads=msg.world.roads;
      world.staticObjs=msg.world.staticObjs;
      world.lootSpots=msg.world.lootSpots;
      game.state='playing';
      document.getElementById('menu').classList.add('hide');
      document.getElementById('hud').classList.remove('hide');
      break;
    }
    case 'self': { self=msg.p; pred.x=msg.p.x; pred.y=msg.p.y; break; }
    case 'state': {
      lastSnapshot=performance.now();
      serverTime=msg.time;
      // 远程玩家
      remotePlayers.clear();
      for (const pp of msg.players){
        if (pp.id===myId){ if(!self){ self={...pp}; } continue; }
        // 插值目标
        const old=remotePlayers.get(pp.id);
        remotePlayers.set(pp.id, {...pp, lx:old?old.x:pp.x, ly:old?old.y:pp.y, tx:pp.x, ty:pp.y, lt:performance.now()});
      }
      zombies.length=0; for (const z of msg.zombies) zombies.push(z);
      bullets.length=0; for (const b of msg.bullets) bullets.push(b);
      drops.length=0; for (const d of msg.drops) drops.push(d);
      onlineCount=msg.players.length;
      break;
    }
    case 'chat': {
      const line=document.createElement('div');
      line.className='msg'+(msg.sys?' sys':'');
      line.textContent=(msg.sys?'':'<'+msg.from+'> ')+msg.text;
      chatLog.appendChild(line);
      while(chatLog.children.length>8) chatLog.removeChild(chatLog.firstChild);
      break;
    }
    case 'death': {
      notify((msg.attackerName? msg.attackerName+' 击杀了 ':'')+msg.victimName);
      if (msg.victim===myId){ notify('💀 你被击杀了，5秒后复活'); }
      else if (msg.attacker===myId){ myKills++; }
      break;
    }
    case 'respawn': { pred.x=msg.x; pred.y=msg.y; break; }
    case 'leave': { remotePlayers.delete(msg.id); break; }
    case 'loot_open': { openLootUI(msg); break; }
    case 'loot_update': { if(currentLoot && currentLoot.id===msg.id){ currentLoot.items=msg.items; currentLoot.looted=msg.looted; refreshLootUI(); } break; }
    case 'allies': { allies.clear(); for(const a of msg.list) allies.add(a); break; }
  }
}

let lastSnapshot=0;
let pingMs=0;
const allies=new Set();
const game={state:'menu'};

/* ---------- 提示 ---------- */
const notifyEl=document.getElementById('notify');
function notify(t,dur=2.5){
  const line=document.createElement('div'); line.className='line'; line.textContent=t;
  notifyEl.appendChild(line);
  setTimeout(()=>{line.style.transition='opacity .4s';line.style.opacity='0';setTimeout(()=>line.remove(),400);},dur*1000);
}

/* ---------- 按键 ---------- */
addEventListener('keydown',e=>{
  if (game.state!=='playing') return;
  if (e.code==='Enter'){
    if (chatOpen){ chatOpen=false; chatInput.style.display='none'; if(chatInput.value.trim())send({t:'chat',msg:chatInput.value}); chatInput.value=''; }
    else { chatOpen=true; chatInput.style.display='block'; chatInput.focus(); }
    return;
  }
  if (chatOpen) return;
  if (e.code==='KeyE'){ tryInteract(); }
  else if (e.code==='Escape'){ closeLoot(); closeInv(); }
  else if (e.code==='KeyF'){ autoUse(); }
  else if (e.code==='KeyH'){ toggleInv(); }
  else if (e.code==='KeyR'){ send({t:'reload'}); }
  else if (e.code==='KeyV'){ send({t:'melee'}); }
  else if (e.code==='KeyC'){ toggleStance('crouch'); }
  else if (e.code==='KeyZ'){ toggleStance('prone'); }
  else if (e.code==='KeyX'){ toggleStance('stand'); }
  else if (e.code==='KeyT'){ tryToggleAlly(); }
  else if (e.code.startsWith('Digit')){ const n=+e.code.slice(5); if(self&&self.weapons[n-1]) send({t:'switch',w:self.weapons[n-1]}); }
});
let stance='stand';
function toggleStance(s){ stance = stance===s?'stand':s; }

addEventListener('keyup',e=>{});

/* ---------- 本地预测移动 ---------- */
function localMove(dt){
  if (!self||!self.alive) return;
  let mx=0,my=0;
  if (keys.KeyW||keys.ArrowUp)my-=1;
  if (keys.KeyS||keys.ArrowDown)my+=1;
  if (keys.KeyA||keys.ArrowLeft)mx-=1;
  if (keys.KeyD||keys.ArrowRight)mx+=1;
  const moving=mx||my;
  const stanceMul=stance==='stand'?1:stance==='crouch'?0.55:0.28;
  const sprint=(keys.ShiftLeft||keys.ShiftRight)&&moving&&stance!=='prone';
  const spd=150*stanceMul*(sprint?1.7:1)*0.75;
  if (moving){
    const l=Math.hypot(mx,my); mx/=l;my/=l;
    pred.x+=mx*spd*dt; pred.y+=my*spd*dt;
    pred.x=clamp(pred.x,20,WORLD.w-20); pred.y=clamp(pred.y,20,WORLD.h-20);
  }
  // 服务器权威位置会通过 self 覆盖预测（避免漂移）
  if (self){ pred.x=lerp(pred.x,self.x,0.25); pred.y=lerp(pred.y,self.y,0.25); }
  // 瞄准
  mouse.wx=mouse.x-VW/2+cam.x; mouse.wy=mouse.y-VH/2+cam.y;
  pred.angle=angTo(pred.x,pred.y,mouse.wx,mouse.wy);
}

/* ---------- 输入上报（20Hz） ---------- */
let inputTimer=0;
function sendInput(dt){
  if (!self||!self.alive) return;
  inputTimer+=dt;
  if (inputTimer<0.05) return;
  inputTimer=0;
  let mx=0,my=0;
  if (keys.KeyW||keys.ArrowUp)my-=1;
  if (keys.KeyS||keys.ArrowDown)my+=1;
  if (keys.KeyA||keys.ArrowLeft)mx-=1;
  if (keys.KeyD||keys.ArrowRight)mx+=1;
  const sprint=(keys.ShiftLeft||keys.ShiftRight)&&(mx||my)&&stance!=='prone';
  const w=WEAPONS[self.current];
  const firing=mouse.down && !chatOpen;
  send({t:'input', mx,my, angle:pred.angle, stance, sprinting:sprint, firing});
}

/* ---------- 拾取 ---------- */
function tryInteract(){
  if (!self) return;
  // 最近的物资点
  let best=null,bd=70*70;
  for (const s of world.lootSpots){ if(s.looted)continue; const d=dist2(self.x,self.y,s.x,s.y); if(d<bd){bd=d;best=s;} }
  if (best){ send({t:'loot',kind:'spot',id:best.id}); return; }
  // 地面掉落
  let bd2=45*45, bd_drop=null;
  for (const d of drops){ const dd=dist2(self.x,self.y,d.x,d.y); if(dd<bd2){bd2=dd;bd_drop=d;} }
  if (bd_drop){ send({t:'loot',kind:'drop',id:bd_drop.id}); }
}
function autoUse(){
  if(!self)return;
  // 找最急需的医疗/食物
  const find=p=>self.inventory.findIndex(p);
  if (self.bleed>0){ const i=self.inventory.findIndex(it=>it.type==='med'&&it.stopBleed); if(i>=0)send({t:'use',idx:i}); return; }
  if (self.infection>0.2){ const i=self.inventory.findIndex(it=>it.type==='med'&&it.cureInfect); if(i>=0)send({t:'use',idx:i}); return; }
  if (self.fracture){ const i=self.inventory.findIndex(it=>it.type==='med'&&it.cureFracture); if(i>=0)send({t:'use',idx:i}); return; }
  if (self.health<60){ const i=self.inventory.findIndex(it=>it.type==='med'&&it.heal); if(i>=0)send({t:'use',idx:i}); return; }
  if (self.food<50){ const i=self.inventory.findIndex(it=>it.type==='food'); if(i>=0)send({t:'use',idx:i}); return; }
  if (self.water<50){ const i=self.inventory.findIndex(it=>it.type==='drink'); if(i>=0)send({t:'use',idx:i}); return; }
  notify('暂无急需处理的状况');
}
function tryToggleAlly(){
  // 对准的玩家
  let best=null,bd=999,bestA=0.3;
  for (const [id,p] of remotePlayers){
    const a=Math.atan2(p.y-pred.y,p.x-pred.x);
    let d=Math.abs(((a-pred.angle+Math.PI*3)%(TAU))-Math.PI);
    const dd=dist(pred.x,pred.y,p.x,p.y);
    if (dd<400 && d<bestA){ bestA=d; best=id; }
  }
  if (best){ send({t:'team',target:best}); notify('已切换友军状态'); }
  else notify('准星未对准任何玩家');
}
function dist(ax,ay,bx,by){return Math.hypot(ax-bx,ay-by);}

/* ---------- 拾取 UI ---------- */
const lootPanel=document.getElementById('lootPanel');
const lootList=document.getElementById('lootList');
const lootTitle=document.getElementById('lootTitle');
let currentLoot=null;
function openLootUI(msg){
  currentLoot=msg;
  lootTitle.textContent='📦 '+msg.title;
  refreshLootUI();
  lootPanel.style.display='block';
}
function refreshLootUI(){
  lootList.innerHTML='';
  if(!currentLoot.items||currentLoot.items.length===0){
    lootList.innerHTML='<div style="padding:30px;text-align:center;color:#777;">空空如也…</div>'; return;
  }
  currentLoot.items.forEach((it,idx)=>{
    if(!it)return;
    const row=document.createElement('div'); row.className='loot-item';
    row.innerHTML=`<div class="li-ico">${it.icon}</div><div class="li-name">${it.name}${it.amount?' ×'+it.amount:''}</div>`;
    row.onclick=()=>{ send({t:'loot',kind:'take',id:currentLoot.id,idx}); };
    lootList.appendChild(row);
  });
}
function closeLoot(){ lootPanel.style.display='none'; currentLoot=null; }
document.getElementById('lootClose').onclick=closeLoot;

/* ---------- 背包 UI ---------- */
const invPanel=document.getElementById('invPanel');
const invGrid=document.getElementById('invGrid');
function toggleInv(){ if(invPanel.style.display==='block')closeInv(); else openInv(); }
function openInv(){ refreshInv(); invPanel.style.display='block'; }
function closeInv(){ invPanel.style.display='none'; }
function refreshInv(){
  invGrid.innerHTML='';
  if(!self)return;
  self.inventory.forEach((it,idx)=>{
    const c=document.createElement('div'); c.className='inv-cell'; c.title=it.name;
    c.innerHTML=it.icon+(it.amount?`<span style="position:absolute;bottom:1px;right:3px;font-size:9px;color:#ffd24a">${it.amount}</span>`:'');
    c.onclick=()=>{ send({t:'use',idx}); };
    invGrid.appendChild(c);
  });
  for(let i=self.inventory.length;i<16;i++){const c=document.createElement('div');c.className='inv-cell';c.style.opacity='0.3';invGrid.appendChild(c);}
}
document.getElementById('invClose').onclick=closeInv;

/* ---------- 渲染辅助 ---------- */
function w2s(x,y){return{x:x-cam.x+VW/2,y:y-cam.y+VH/2};}
function visible(x,y,m=80){const s=w2s(x,y);return s.x>-m&&s.x<VW+m&&s.y>-m&&s.y<VH+m;}

function drawGround(){
  ctx.fillStyle='#2c3a1f'; ctx.fillRect(0,0,VW,VH);
  const tile=80, ox=-((cam.x-VW/2)%tile), oy=-((cam.y-VH/2)%tile);
  ctx.strokeStyle='rgba(0,0,0,0.08)'; ctx.lineWidth=1; ctx.beginPath();
  for(let x=ox;x<VW;x+=tile){ctx.moveTo(x,0);ctx.lineTo(x,VH);}
  for(let y=oy;y<VH;y+=tile){ctx.moveTo(0,y);ctx.lineTo(VW,y);}
  ctx.stroke();
}
function drawRoads(){
  ctx.strokeStyle='#3a3530'; ctx.lineWidth=48; ctx.lineCap='round';
  for(const r of world.roads){const a=w2s(r.x1,r.y1),b=w2s(r.x2,r.y2);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();}
}
function drawWorld(){
  // 按 y 排序
  const list=[];
  for(const o of world.staticObjs){ if(!visible(o.x,o.y))continue; list.push(o); }
  list.sort((a,b)=>a.y-b.y);
  for(const o of list) drawObj(o);
}
function drawObj(o){
  const s=w2s(o.x,o.y);
  if(o.t==='tree'){
    ctx.fillStyle='rgba(0,0,0,0.28)';ctx.beginPath();ctx.ellipse(s.x+4,s.y+6,o.r*0.9,o.r*0.5,0,0,TAU);ctx.fill();
    const g=ctx.createRadialGradient(s.x-o.r*0.3,s.y-o.r*0.3,o.r*0.2,s.x,s.y,o.r);g.addColorStop(0,'#3e6b2a');g.addColorStop(1,'#1f3a16');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(s.x,s.y,o.r,0,TAU);ctx.fill();
  } else if(o.t==='bush'){ ctx.fillStyle='#2c4a1c';ctx.beginPath();ctx.arc(s.x,s.y,o.r,0,TAU);ctx.fill(); }
  else if(o.t==='rock'){
    ctx.fillStyle='#5a544a';ctx.beginPath();ctx.arc(s.x,s.y,o.r,0,TAU);ctx.fill();
  } else if(o.t==='water'){ ctx.fillStyle='#1c3a52';ctx.beginPath();ctx.arc(s.x,s.y,o.r,0,TAU);ctx.fill(); }
  else if(o.t==='campfire'){
    ctx.fillStyle='#2a1a10';ctx.beginPath();ctx.arc(s.x,s.y,7,0,TAU);ctx.fill();
    const fl=0.7+0.3*Math.sin(performance.now()*0.01+o.x);
    ctx.fillStyle='#ff8a2a';ctx.beginPath();ctx.moveTo(s.x-5,s.y);ctx.lineTo(s.x,s.y-13*fl);ctx.lineTo(s.x+5,s.y);ctx.closePath();ctx.fill();
  } else if(o.t==='crate'){
    ctx.fillStyle='#7a5a2a';ctx.fillRect(s.x-11,s.y-11,22,22);
    ctx.strokeStyle='#3a2a14';ctx.lineWidth=2;ctx.strokeRect(s.x-11,s.y-11,22,22);
  } else if(o.t==='car'){
    ctx.save();ctx.translate(s.x,s.y);ctx.rotate(o.rot||0);
    ctx.fillStyle='#3a3530';ctx.fillRect(-23,-12,46,24);
    ctx.fillStyle='rgba(40,60,70,0.8)';ctx.fillRect(-13,-8,26,16);
    ctx.restore();
  } else { // 建筑
    ctx.save();ctx.translate(s.x,s.y);ctx.rotate(o.rot||0);
    let wallCol='#6a5a48',roofCol='#4a3826';
    if(o.t==='military'){wallCol='#5a5f4a';roofCol='#3a3f2a';}
    if(o.t==='hospital'){wallCol='#cdd6cf';roofCol='#9aa8a0';}
    ctx.fillStyle='rgba(0,0,0,0.35)';ctx.fillRect(-o.w/2+5,-o.h/2+7,o.w,o.h);
    ctx.fillStyle=wallCol;ctx.fillRect(-o.w/2,-o.h/2,o.w,o.h);
    ctx.fillStyle=roofCol;ctx.fillRect(-o.w/2+6,-o.h/2+6,o.w-12,o.h-12);
    ctx.fillStyle='#2a1f14';ctx.fillRect(-10,o.h/2-14,20,14);
    ctx.strokeStyle='#1a140d';ctx.lineWidth=2;ctx.strokeRect(-o.w/2,-o.h/2,o.w,o.h);
    ctx.restore();
  }
}

function drawDrops(){
  for(const d of drops){ if(!visible(d.x,d.y))continue; const s=w2s(d.x,d.y);
    ctx.fillStyle='rgba(0,0,0,0.3)';ctx.beginPath();ctx.ellipse(s.x+2,s.y+4,9,5,0,0,TAU);ctx.fill();
    ctx.font='18px sans-serif';ctx.textAlign='center';ctx.fillText(d.icon,s.x,s.y);
  }
}

function drawLootMarkers(){
  if(!self)return;
  for(const s of world.lootSpots){ if(s.looted)continue; if(dist2(self.x,self.y,s.x,s.y)>130*130)continue;
    const p=w2s(s.x,s.y); const pulse=0.5+0.5*Math.sin(performance.now()*0.005);
    ctx.strokeStyle=`rgba(255,210,74,${0.4+0.4*pulse})`;ctx.lineWidth=2;ctx.beginPath();ctx.arc(p.x,p.y,14+pulse*4,0,TAU);ctx.stroke();
  }
}

function drawCharacter(x,y,ang,body,skin,opts={}){
  ctx.fillStyle='rgba(0,0,0,0.32)';ctx.beginPath();ctx.ellipse(x+2,y+5,13,6,0,0,TAU);ctx.fill();
  const stanceScale=opts.stance==='crouch'?0.8:opts.stance==='prone'?0.55:1;
  ctx.save();ctx.translate(x,y);ctx.scale(stanceScale,opts.stance==='prone'?stanceScale*0.7:stanceScale);ctx.translate(-x,-y);
  ctx.strokeStyle='#2a2418';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(x-3,y+2);ctx.lineTo(x-3,y+10);ctx.moveTo(x+3,y+2);ctx.lineTo(x+3,y+10);ctx.stroke();
  ctx.save();ctx.translate(x,y);ctx.rotate(ang);
  ctx.fillStyle=body;ctx.beginPath();ctx.arc(0,0,9,0,TAU);ctx.fill();
  ctx.fillStyle='#3a2c1a';ctx.beginPath();ctx.arc(-3,0,6,0,TAU);ctx.fill();
  if(opts.weapon&&!WEAPONS[opts.weapon]?.melee){ctx.fillStyle='#222';ctx.fillRect(4,-2,16,4);}
  ctx.restore();
  ctx.fillStyle=skin;ctx.beginPath();ctx.arc(x+Math.cos(ang)*3,y+Math.sin(ang)*3,6,0,TAU);ctx.fill();
  ctx.restore();
}

function drawRemotePlayers(){
  const now=performance.now();
  for(const [id,p] of remotePlayers){
    if(!p.alive)continue;
    if(!visible(p.x,p.y))continue;
    // 插值
    const t=clamp((now-(p.lt||now))/100,0,1);
    const ix=lerp(p.lx,p.tx,t), iy=lerp(p.ly,p.ty,t);
    const s=w2s(ix,iy);
    const isAlly=allies.has(id);
    drawCharacter(s.x,s.y,p.angle, isAlly?'#2a7a4a':'#8a2a2a', '#caa080', {stance:p.stance, weapon:p.weapon});
    // 名字 + 血条
    ctx.fillStyle=isAlly?'#5aff8a':'#ff7a5a'; ctx.font='11px sans-serif'; ctx.textAlign='center';
    ctx.fillText(p.name+(isAlly?' [友]':''), s.x, s.y-24);
    if(p.health<p.maxHealth){ ctx.fillStyle='rgba(0,0,0,.6)';ctx.fillRect(s.x-15,s.y-19,30,4);ctx.fillStyle=isAlly?'#5aff8a':'#c83030';ctx.fillRect(s.x-15,s.y-19,30*(p.health/p.maxHealth),4); }
    if(p.unconsc){ ctx.font='14px sans-serif';ctx.fillText('😵',s.x,s.y-32); }
  }
}

function drawSelf(){
  if(!self)return;
  const s=w2s(pred.x,pred.y);
  drawCharacter(s.x,s.y,pred.angle, self.armor>0?'#3a4a5a':'#2c5a8a', '#e0b888', {stance, weapon:self.current});
  // 名字
  ctx.fillStyle='#5ac8ff';ctx.font='11px sans-serif';ctx.textAlign='center';ctx.fillText(self.name+' (你)',s.x,s.y-24);
  // 换弹条
  if(self.reloadT>0){ const w=WEAPONS[self.current]; ctx.fillStyle='rgba(0,0,0,.6)';ctx.fillRect(s.x-18,s.y-30,36,5);ctx.fillStyle='#ffd24a';ctx.fillRect(s.x-18,s.y-30,36*(1-self.reloadT/w.reload),5); }
}

function drawZombies(){
  for(const z of zombies){
    if(!z.alive)continue;
    if(!visible(z.x,z.y))continue;
    const s=w2s(z.x,z.y);
    const col=z.type==='runner'?'#7a3a2a':z.type==='brute'?'#3a4a2a':'#5a6a3a';
    drawCharacter(s.x,s.y,z.angle,col,z.type==='brute'?'#8a9a6a':'#9aa070',{stance:'stand'});
    if(z.hp<z.zm){ctx.fillStyle='rgba(0,0,0,.6)';ctx.fillRect(s.x-13,s.y-19,26,3);ctx.fillStyle='#c83030';ctx.fillRect(s.x-13,s.y-19,26*(z.hp/z.zm),3);}
  }
}

function drawBullets(){
  ctx.lineCap='round';
  for(const b of bullets){
    const p=w2s(b.x,b.y), p2=w2s(b.x-b.vx*0.02,b.y-b.vy*0.02);
    ctx.strokeStyle=b.ownerType==='player'?'#fff0a0':'#ff7a5a';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p2.x,p2.y);ctx.stroke();
  }
}

/* 夜晚 */
function isNight(){const h=serverTime/3600;return h<6||h>=19;}
function nightAlpha(){const h=serverTime/3600;if(h<5)return 0.78;else if(h<7)return lerp(0.78,0.05,(h-5)/2);else if(h<18)return 0;else if(h<20)return lerp(0,0.55,(h-18)/2);else if(h<22)return lerp(0.55,0.78,(h-20)/2);else return 0.78;}
function dayPhase(){const h=serverTime/3600;if(h<5)return'深夜';if(h<7)return'黎明';if(h<12)return'清晨';if(h<14)return'正午';if(h<17)return'午后';if(h<19)return'黄昏';if(h<22)return'入夜';return'深夜';}
function drawNight(){
  const a=nightAlpha(); if(a<=0.01)return;
  ctx.fillStyle=`rgba(5,8,20,${a})`;ctx.fillRect(0,0,VW,VH);
  const p=w2s(pred.x,pred.y);
  ctx.save();ctx.globalCompositeOperation='destination-out';
  const g=ctx.createRadialGradient(p.x,p.y,10,p.x,p.y,180);g.addColorStop(0,'rgba(0,0,0,0.85)');g.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle=g;ctx.beginPath();ctx.arc(p.x,p.y,180,0,TAU);ctx.fill();ctx.restore();
}
function drawStatusFilter(){
  if(!self)return;
  if(self.infection>0.2){ctx.fillStyle=`rgba(80,140,40,${self.infection*0.18})`;ctx.fillRect(0,0,VW,VH);}
  if(self.health<35){const a=(35-self.health)/35*0.5;const g=ctx.createRadialGradient(VW/2,VH/2,VH*0.25,VW/2,VH/2,VH*0.7);g.addColorStop(0,'rgba(120,0,0,0)');g.addColorStop(1,`rgba(120,0,0,${a})`);ctx.fillStyle=g;ctx.fillRect(0,0,VW,VH);}
}

/* 小地图 */
function drawMini(){
  const W=190,H=190; mctx.clearRect(0,0,W,H);
  const scale=W/700, cx=W/2, cy=H/2;
  mctx.fillStyle='#20281a';mctx.fillRect(0,0,W,H);
  mctx.strokeStyle='#5a4a38';mctx.lineWidth=3;
  for(const r of world.roads){mctx.beginPath();mctx.moveTo(cx+(r.x1-pred.x)*scale,cy+(r.y1-pred.y)*scale);mctx.lineTo(cx+(r.x2-pred.x)*scale,cy+(r.y2-pred.y)*scale);mctx.stroke();}
  for(const o of world.staticObjs){if(o.t==='house'||o.t==='military'||o.t==='hospital'){if(Math.abs(o.x-pred.x)>350||Math.abs(o.y-pred.y)>350)continue;mctx.fillStyle=o.t==='military'?'#7a7a4a':o.t==='hospital'?'#cfd':'#6a5a48';mctx.fillRect(cx+(o.x-pred.x)*scale-2,cy+(o.y-pred.y)*scale-2,4,4);}}
  for(const s of world.lootSpots){if(s.looted)continue;if(Math.abs(s.x-pred.x)>350||Math.abs(s.y-pred.y)>350)continue;mctx.fillStyle=s.kind==='crate'?'#ff8a2a':'#ffd24a';mctx.fillRect(cx+(s.x-pred.x)*scale-1,cy+(s.y-pred.y)*scale-1,2,2);}
  for(const p of remotePlayers.values()){if(Math.abs(p.x-pred.x)>350||Math.abs(p.y-pred.y)>350)continue;mctx.fillStyle=allies.has(p.id)?'#5aff8a':'#ff3030';mctx.fillRect(cx+(p.x-pred.x)*scale-1.5,cy+(p.y-pred.y)*scale-1.5,3,3);}
  for(const z of zombies){if(Math.abs(z.x-pred.x)>350||Math.abs(z.y-pred.y)>350)continue;mctx.fillStyle=z.type==='brute'?'#6a8a3a':z.type==='runner'?'#c84a2a':'#8a9a3a';mctx.fillRect(cx+(z.x-pred.x)*scale-1,cy+(z.y-pred.y)*scale-1,2,2);}
  mctx.fillStyle='#5ac8ff';mctx.beginPath();mctx.arc(cx,cy,3,0,TAU);mctx.fill();
  mctx.strokeStyle='#5ac8ff';mctx.beginPath();mctx.moveTo(cx,cy);mctx.lineTo(cx+Math.cos(pred.angle)*8,cy+Math.sin(pred.angle)*8);mctx.stroke();
}

/* ---------- HUD ---------- */
const statMatrix=document.getElementById('statMatrix');
const statusWarn=document.getElementById('statusWarn');
function statColor(v,max=100){const r=v/max;if(r>0.5)return'#3a7a3a';if(r>0.25)return'#9a8a2a';return'#9a2a2a';}
function updateHUD(){
  if(!self)return;
  const stats=[
    {ico:'❤️',name:'血量',val:self.health,max:self.maxHealth,col:statColor(self.health,self.maxHealth)},
    {ico:'🍔',name:'能量',val:self.food,col:statColor(self.food)},
    {ico:'💧',name:'水分',val:self.water,col:statColor(self.water)},
    {ico:'⚡',name:'体力',val:self.stamina,col:statColor(self.stamina)},
  ];
  let html=''; for(const s of stats){const pct=clamp(s.val/(s.max||100)*100,0,100);html+=`<div class="stat-row"><div class="stat-bar"><div class="fill" style="width:${pct}%;background:${s.col}"></div><span class="name">${s.name}</span><span class="val">${Math.ceil(s.val)}</span></div></div>`;}
  statMatrix.innerHTML=html;
  // 警告
  const st=[]; if(self.bleed>0)st.push('bleeding'); if(self.fracture)st.push('fracture'); if(self.infection>0.2)st.push('infection'); if(self.unconsc>0)st.push('unconsc'); if(self.food<20)st.push('hungry'); if(self.water<20)st.push('thirsty');
  let wh=''; for(const k of st){wh+=`<div class="warn-ico" title="${STATUS_DEFS[k].name}">${STATUS_DEFS[k].icon}</div>`;}
  statusWarn.innerHTML=wh;
  // 时钟
  const h=Math.floor(serverTime/3600),m=Math.floor((serverTime%3600)/60);
  document.getElementById('clockTime').textContent=String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
  document.getElementById('envTemp').textContent='--';
  document.getElementById('envLoad').textContent=self.inventory.length<15?'轻':self.inventory.length<30?'中':'重';
  document.getElementById('stanceInd').textContent={stand:'🧍 站立',crouch:'🧎 蹲伏',prone:'🧎‍♂️ 匍匐'}[stance];
  document.getElementById('sbOnline').textContent=onlineCount;
  document.getElementById('sbKills').textContent=myKills;
  // 武器栏
  const wb=document.getElementById('weaponBar'); wb.innerHTML='';
  self.weapons.forEach((wk,i)=>{
    const w=WEAPONS[wk]; const slot=document.createElement('div'); slot.className='slot'+(self.current===wk?' active':'');
    let ammo='∞'; if(!w.melee){ammo=`${self.mags[wk]||0}/${self.ammo[w.ammoType]||0}`;}
    slot.innerHTML=`<span class="num">${i+1}</span><span class="ico">${w.melee?'✊':'🔫'}</span><span class="ammo">${ammo}</span>`;
    slot.onclick=()=>send({t:'switch',w:wk}); wb.appendChild(slot);
  });
  // 交互提示
  const hint=document.getElementById('interactHint');
  if(lootPanel.style.display==='block'||invPanel.style.display==='block'){hint.style.display='none';}
  else if(self){
    let best=null,bd=70*70; for(const s of world.lootSpots){if(s.looted)continue;const d=dist2(self.x,self.y,s.x,s.y);if(d<bd){bd=d;best=s;}}
    let bd2=45*45,bd_d=null; for(const d of drops){const dd=dist2(self.x,self.y,d.x,d.y);if(dd<bd2){bd2=dd;bd_d=d;}}
    if(best){hint.style.display='block';const map={house:'房屋',military:'军营',hospital:'医院',car:'车辆',crate:'空投箱',water_source:'水源'};hint.innerHTML=`<b>[E]</b> 搜刮 ${map[best.kind]||'物资'}`;}
    else if(bd_d){hint.style.display='block';hint.innerHTML=`<b>[E]</b> 拾取 ${bd_d.name}`;}
    else hint.style.display='none';
  }
}

/* ---------- 主循环 ---------- */
let lastT=performance.now();
function loop(now){
  const dt=Math.min(0.05,(now-lastT)/1000); lastT=now;
  if (game.state==='playing'){
    localMove(dt);
    sendInput(dt);
    cam.x=lerp(cam.x,pred.x,0.15); cam.y=lerp(cam.y,pred.y,0.15);
    document.getElementById('bloodOverlay').style.opacity=self&&self.health<40?(0.4*(1-self.health/40)).toFixed(2):'0';
  }
  // 渲染
  if (world.staticObjs.length){
    drawGround();drawRoads();drawWorld();drawLootMarkers();drawDrops();drawZombies();drawRemotePlayers();
    if(self)drawSelf();drawBullets();drawNight();drawStatusFilter();
    if(game.state==='playing'){drawMini();updateHUD();}
  }
  requestAnimationFrame(loop);
}

/* ---------- 菜单 ---------- */
document.getElementById('btnJoin').onclick=()=>{
  const name=document.getElementById('nameInput').value.trim()||'Survivor';
  let srv=document.getElementById('serverInput').value.trim();
  if(!srv){
    // 自动连当前网站：页面是 https 就用 wss，http 就用 ws（否则浏览器拦截）
    const proto = location.protocol==='https:' ? 'wss' : 'ws';
    srv=`${proto}://${location.host}?name=${encodeURIComponent(name)}`;
  } else {
    // 手动填：自动补协议 + 名字
    if(!srv.startsWith('ws://') && !srv.startsWith('wss://')) srv='ws://'+srv;
    srv = srv + (srv.includes('?')?'&':'?') + 'name='+encodeURIComponent(name);
  }
  connect(srv);
};
requestAnimationFrame(loop);
