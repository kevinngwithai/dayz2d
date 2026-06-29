/* =========================================================
   DAYZ 2D —— 写实风客户端
   Canvas 矢量美术 + 权威服务器插值
   ========================================================= */
"use strict";

/* ============ 工具 ============ */
const TAU=Math.PI*2;
const rand=(a,b)=>a+Math.random()*(b-a);
const clamp=(v,a,b)=>v<a?a:(v>b?b:v);
const lerp=(a,b,t)=>a+(b-a)*t;
const dist=(ax,ay,bx,by)=>Math.hypot(ax-bx,ay-by);
const dist2=(ax,ay,bx,by)=>{const dx=ax-bx,dy=ay-by;return dx*dx+dy*dy;};
const angTo=(ax,ay,bx,by)=>Math.atan2(by-ay,bx-ax);
function hash(x,y){let h=x*374761393+y*668265263;h=(h^(h>>>13))*1274126177;return((h^(h>>>16))>>>0)/4294967295;}

/* ============ Canvas ============ */
const canvas=document.getElementById('game');
const ctx=canvas.getContext('2d');
const miniC=document.getElementById('miniCanvas');
const mctx=miniC.getContext('2d');
let VW=0,VH=0,DPR=Math.min(window.devicePixelRatio||1,2);
function resize(){VW=innerWidth;VH=innerHeight;canvas.width=VW*DPR;canvas.height=VH*DPR;canvas.style.width=VW+'px';canvas.style.height=VH+'px';ctx.setTransform(DPR,0,0,DPR,0,0);ctx.imageSmoothingEnabled=false;}
addEventListener('resize',resize);resize();

/* ============ 输入 ============ */
const keys={};const mouse={x:0,y:0,wx:0,wy:0,down:false};
addEventListener('keydown',e=>{keys[e.code]=true;if(['KeyW','KeyA','KeyS','KeyD','Space'].includes(e.code))e.preventDefault();});
addEventListener('keyup',e=>{keys[e.code]=false;});
canvas.addEventListener('mousemove',e=>{mouse.x=e.clientX;mouse.y=e.clientY;});
canvas.addEventListener('mousedown',e=>{if(e.button===0)mouse.down=true;});
addEventListener('mouseup',e=>{if(e.button===0)mouse.down=false;});
canvas.addEventListener('contextmenu',e=>e.preventDefault());

/* ============ 常量 ============ */
const WORLD={w:6000,h:6000};
const T={TREE:'tree',BUSH:'bush',ROCK:'rock',HOUSE:'house',BIGHOUSE:'bighouse',MILITARY:'military',HOSPITAL:'hospital',CAR:'car',CRATE:'crate',WATER:'water',FIELD:'field',CAMPFIRE:'campfire'};
const WEAPONS={
  fists:{name:'FISTS',melee:true,cd:0.42},
  knife:{name:'KNIFE',melee:true,cd:0.32},
  bat:{name:'BAT',melee:true,cd:0.55},
  pistol:{name:'P226',mag:12,ammo:'9mm',reload:1.1,cd:0.28,auto:false},
  smg:{name:'MP5',mag:30,ammo:'9mm',reload:1.7,cd:0.075,auto:true},
  shotgun:{name:'M870',mag:6,ammo:'buck',reload:2.0,cd:0.85,auto:false},
  rifle:{name:'M4A1',mag:10,ammo:'rifle',reload:2.2,cd:0.16,auto:false},
  sniper:{name:'M24',mag:5,ammo:'rifle',reload:2.8,cd:1.25,auto:false},
};
const STATUS={bleeding:{i:'B',c:'#c03030',t:'出血'},fracture:{i:'F',c:'#c08030',t:'骨折'},infection:{i:'I',c:'#80c030',t:'感染'},unconsc:{i:'U',c:'#888',t:'昏迷'},hungry:{i:'H',c:'#c0a030',t:'饥饿'},thirsty:{i:'T',c:'#3080c0',t:'脱水'}};

/* ============ 状态 ============ */
let ws=null,myId=null,self=null;
const world={roads:[],staticObjs:[],lootSpots:[]};
const remotePlayers=new Map();
const zombies=[];const bullets=[];const drops=[];
let serverTime=6*3600,myKills=0,onlineCount=0;
let cam={x:WORLD.w/2,y:WORLD.h/2};
const pred={x:WORLD.w/2,y:WORLD.h/2,angle:0};
let stance='stand',chatOpen=false;
const allies=new Set();
const game={state:'menu'};
let lootVisibleTimer=0;
let muzzleFlash=0;
const muzzlePos={x:0,y:0};
let lastSnapshot=performance.now();

/* ============ 网络 ============ */
const chatLog=document.getElementById('chatLog');
const chatInput=document.getElementById('chatInput');
function connect(url){
  const c=document.getElementById('connMsg');c.textContent='CONNECTING '+url;
  try{ws=new WebSocket(url);}catch(e){c.textContent='连接失败';return;}
  ws.onopen=()=>{c.textContent='CONNECTED';};
  ws.onclose=()=>{c.textContent='连接断开，刷新重连';};
  ws.onerror=()=>{c.textContent='连接错误';};
  ws.onmessage=ev=>{let m;try{m=JSON.parse(ev.data);}catch(e){return;}handle(m);};
}
function send(m){if(ws&&ws.readyState===1)ws.send(JSON.stringify(m));}
function handle(m){
  switch(m.t){
    case 'init':
      myId=m.id;world.roads=m.world.roads;world.staticObjs=m.world.staticObjs;world.lootSpots=m.world.lootSpots;
      game.state='playing';
      document.getElementById('menu').classList.add('hide');
      document.getElementById('hud').classList.remove('hide');
      break;
    case 'self': self=m.p; pred.x=m.p.x; pred.y=m.p.y; break;
    case 'state':
      lastSnapshot=performance.now();serverTime=m.time;
      remotePlayers.clear();
      for(const p of m.players){if(p.id===myId){if(!self)self={...p};continue;}const o=remotePlayers.get(p.id);remotePlayers.set(p.id,{...p,lx:o?o.x:p.x,ly:o?o.y:p.y,lt:performance.now()});}
      zombies.length=0;for(const z of m.zombies)zombies.push(z);
      bullets.length=0;for(const b of m.bullets)bullets.push(b);
      drops.length=0;for(const d of m.drops)drops.push(d);
      onlineCount=m.players.length;
      break;
    case 'chat':addChat(m);break;
    case 'death':
      notify((m.attackerName?m.attackerName+' 击杀了 ':'')+m.victimName);
      if(m.victim===myId)notify('YOU DIED · 5秒后复活');
      else if(m.attacker===myId)myKills++;
      break;
    case 'respawn':pred.x=m.x;pred.y=m.y;break;
    case 'leave':remotePlayers.delete(m.id);break;
    case 'loot_open':openLootUI(m);break;
    case 'loot_update':if(currentLoot&&currentLoot.id===m.id){currentLoot.items=m.items;refreshLootUI();}break;
    case 'allies':allies.clear();for(const a of m.list)allies.add(a);break;
  }
}
function addChat(m){
  const el=document.createElement('div');el.className='m'+(m.sys?' s':'');
  el.textContent=(m.sys?'':'<'+m.from+'> ')+m.text;chatLog.appendChild(el);
  while(chatLog.children.length>7)chatLog.removeChild(chatLog.firstChild);
}

/* ============ 提示 ============ */
const notifyEl=document.getElementById('notify');
function notify(t,dur=2.8){
  const el=document.createElement('div');el.className='n';el.textContent=t;notifyEl.appendChild(el);
  setTimeout(()=>{el.style.transition='opacity .5s';el.style.opacity=0;setTimeout(()=>el.remove(),500);},dur*1000);
}

/* ============ 按键 ============ */
addEventListener('keydown',e=>{
  if(game.state!=='playing')return;
  // 聊天优先
  if(e.code==='Enter'){toggleChat();return;}
  if(chatOpen)return;
  if(e.code==='KeyE')tryInteract();
  else if(e.code==='Escape'){closeLoot();closeInv();}
  else if(e.code==='KeyF')autoUse();
  else if(e.code==='KeyH')toggleInv();
  else if(e.code==='KeyR')send({t:'reload'});
  else if(e.code==='KeyV')send({t:'melee'});
  else if(e.code==='KeyC')toggleStance('crouch');
  else if(e.code==='ControlLeft')toggleStance('prone');
  else if(e.code==='KeyX')toggleStance('stand');
  else if(e.code==='KeyT')tryToggleAlly();
  else if(e.code.startsWith('Digit')){const n=+e.code.slice(5);if(self&&self.weapons[n-1])send({t:'switch',w:self.weapons[n-1]});}
});
function toggleChat(){
  if(chatOpen){chatOpen=false;chatInput.style.display='none';if(chatInput.value.trim())send({t:'chat',msg:chatInput.value});chatInput.value='';}
  else{chatOpen=true;chatInput.style.display='block';chatInput.focus();}
}
function toggleStance(s){stance=stance===s?'stand':s;}

/* ============ 本地预测 ============ */
function localMove(dt){
  if(!self||!self.alive||self.unconsc)return;
  let mx=0,my=0;
  if(keys.KeyW||keys.ArrowUp)my-=1;
  if(keys.KeyS||keys.ArrowDown)my+=1;
  if(keys.KeyA||keys.ArrowLeft)mx-=1;
  if(keys.KeyD||keys.ArrowRight)mx+=1;
  const moving=mx||my;
  const sm=stance==='stand'?1:stance==='crouch'?0.55:0.28;
  const sp=(keys.ShiftLeft||keys.ShiftRight)&&moving&&stance!=='prone';
  const spd=150*sm*(sp?1.7:1)*0.78;
  if(moving){const l=Math.hypot(mx,my);pred.x+=mx/l*spd*dt;pred.y+=my/l*spd*dt;pred.x=clamp(pred.x,20,WORLD.w-20);pred.y=clamp(pred.y,20,WORLD.h-20);}
  // 服务器权威修正
  if(self){pred.x=lerp(pred.x,self.x,0.28);pred.y=lerp(pred.y,self.y,0.28);}
  mouse.wx=mouse.x-VW/2+cam.x;mouse.wy=mouse.y-VH/2+cam.y;
  pred.angle=angTo(pred.x,pred.y,mouse.wx,mouse.wy);
}
let inputTimer=0;
function sendInput(dt){
  if(!self||!self.alive)return;
  inputTimer+=dt;if(inputTimer<0.05)return;inputTimer=0;
  let mx=0,my=0;
  if(keys.KeyW||keys.ArrowUp)my-=1;
  if(keys.KeyS||keys.ArrowDown)my+=1;
  if(keys.KeyA||keys.ArrowLeft)mx-=1;
  if(keys.KeyD||keys.ArrowRight)mx+=1;
  const sp=(keys.ShiftLeft||keys.ShiftRight)&&(mx||my)&&stance!=='prone';
  send({t:'input',mx,my,angle:pred.angle,stance,sprinting:sp,firing:mouse.down&&!chatOpen});
}

/* ============ 交互 ============ */
function tryInteract(){
  if(!self)return;
  let best=null,bd=80*80;
  for(const s of world.lootSpots){if(s.looted)continue;const d=dist2(self.x,self.y,s.x,s.y);if(d<bd){bd=d;best=s;}}
  if(best){send({t:'loot',kind:'spot',id:best.id});return;}
  let bd2=50*50,bd_d=null;
  for(const d of drops){const dd=dist2(self.x,self.y,d.x,d.y);if(dd<bd2){bd2=dd;bd_d=d;}}
  if(bd_d)send({t:'loot',kind:'drop',id:bd_d.id});
}
function autoUse(){
  if(!self)return;
  const find=f=>self.inventory.findIndex(f);
  let i=-1;
  if(self.bleed>0){i=find(it=>it.type==='med'&&it.stopBleed);if(i>=0){send({t:'use',idx:i});return;}}
  if(self.infection>0.2){i=find(it=>it.type==='med'&&it.cureInfect);if(i>=0){send({t:'use',idx:i});return;}}
  if(self.fracture){i=find(it=>it.type==='med'&&it.cureFracture);if(i>=0){send({t:'use',idx:i});return;}}
  if(self.health<60){i=find(it=>it.type==='med'&&it.heal);if(i>=0){send({t:'use',idx:i});return;}}
  if(self.food<50){i=find(it=>it.type==='food');if(i>=0){send({t:'use',idx:i});return;}}
  if(self.water<50){i=find(it=>it.type==='drink');if(i>=0){send({t:'use',idx:i});return;}}
  notify('NO IMMEDIATE NEED');
}
function tryToggleAlly(){
  let best=null,ba=0.35;
  for(const [id,p] of remotePlayers){
    const a=angTo(pred.x,pred.y,p.x,p.y);
    const d=Math.abs(((a-pred.angle+Math.PI*3)%TAU)-Math.PI);
    if(dist(pred.x,pred.y,p.x,p.y)<420&&d<ba){ba=d;best=id;}
  }
  if(best){send({t:'team',target:best});notify(allies.has(best)?'解除友军':'标记为友军');}
  else notify('准星未对准玩家');
}

/* ============ 面板 ============ */
const lootPanel=document.getElementById('lootPanel');
const lootListEl=document.getElementById('lootList');
const lootTitleEl=document.getElementById('lootTitle');
let currentLoot=null;
function openLootUI(m){currentLoot=m;lootTitleEl.textContent='SEARCH · '+(m.title||'');refreshLootUI();lootPanel.style.display='block';}
function refreshLootUI(){
  lootListEl.innerHTML='';
  if(!currentLoot.items||!currentLoot.items.length){lootListEl.innerHTML='<div style="padding:36px;text-align:center;color:#5a5238;font-size:12px;letter-spacing:2px">EMPTY</div>';return;}
  currentLoot.items.forEach((it,idx)=>{
    if(!it)return;
    const row=document.createElement('div');row.className='li';
    const cv=document.createElement('canvas');cv.width=cv.height=30;cv.className='ic';
    drawItemIcon(cv.getContext('2d'),it,30);
    let extra='';if(it.type==='weapon')extra=WEAPONS[it.sub].name;else if(it.amount)extra='×'+it.amount+' '+it.name;else if(it.heal)extra='+'+it.heal+'HP';
    row.innerHTML='<div class="nm">'+it.name+(extra?'<small>'+extra+'</small>':'')+'</div><div class="btn">TAKE</div>';
    row.insertBefore(cv,row.firstChild);
    row.onclick=()=>send({t:'loot',kind:'take',id:currentLoot.id,idx});
    lootListEl.appendChild(row);
  });
}
function closeLoot(){lootPanel.style.display='none';currentLoot=null;}
document.getElementById('lootClose').onclick=closeLoot;

const invPanel=document.getElementById('invPanel');
const invGrid=document.getElementById('invGrid');
function toggleInv(){invPanel.style.display==='block'?closeInv():openInv();}
function openInv(){refreshInv();invPanel.style.display='block';}
function closeInv(){invPanel.style.display='none';}
function refreshInv(){
  invGrid.innerHTML='';if(!self)return;
  self.inventory.forEach((it,idx)=>{
    const c=document.createElement('div');c.className='icell';c.title=it.name;
    const cv=document.createElement('canvas');cv.width=cv.height=30;
    drawItemIcon(cv.getContext('2d'),it,30);c.appendChild(cv);
    c.onclick=()=>send({t:'use',idx});invGrid.appendChild(c);
  });
  for(let i=self.inventory.length;i<16;i++){const c=document.createElement('div');c.className='icell';c.style.opacity=.25;invGrid.appendChild(c);}
}
document.getElementById('invClose').onclick=closeInv;

/* ============ 写实美术：物品图标（矢量） ============ */
// 把物品类型映射成写实图标绘制
const ITEM_DRAW={
  // 食物
  can:c=>{c.fillStyle='#6a5a3a';c.fillRect(8,6,14,18);c.fillStyle='#8a7a4a';c.fillRect(8,6,14,4);c.strokeStyle='#3a2e1a';c.strokeRect(8,6,14,18);},
  rice:c=>{c.fillStyle='#b8a878';c.fillRect(7,9,16,14);c.fillStyle='#8a7a4a';c.fillRect(7,9,16,3);c.strokeStyle='#5a4a2a';c.strokeRect(7,9,16,14);},
  // 饮料
  soda:c=>{c.fillStyle='#5a3a2a';c.fillRect(10,5,10,20);c.fillStyle='#8a4a2a';c.fillRect(10,5,10,3);},
  water:c=>{c.fillStyle='#2a4a6a';c.fillRect(10,6,10,18);c.fillStyle='#4a6a8a';c.fillRect(10,6,10,3);c.fillStyle='#aaccee';c.fillRect(12,9,2,12);},
  // 医疗
  bandage:c=>{c.fillStyle='#d8d0c0';c.fillRect(8,11,14,8);c.strokeStyle='#a89878';c.strokeRect(8,11,14,8);c.strokeStyle='#b8a898';for(let i=0;i<4;i++){c.beginPath();c.moveTo(10+i*3,11);c.lineTo(10+i*3,19);c.stroke();}},
  pill:c=>{c.fillStyle='#d8d0c0';c.beginPath();c.arc(15,15,9,0,TAU);c.fill();c.strokeStyle='#a89878';c.stroke();c.fillStyle='#b8a060';c.beginPath();c.arc(15,15,4,0,TAU);c.fill();},
  kit:c=>{c.fillStyle='#c8c0a8';c.fillRect(7,8,16,14);c.fillStyle='#c03030';c.fillRect(13,8,4,14);c.fillRect(7,12,16,6);c.strokeStyle='#8a8270';c.strokeRect(7,8,16,14);},
  antibio:c=>{c.fillStyle='#e8d8a0';c.fillRect(9,11,12,8);c.strokeStyle='#a89858';c.strokeRect(9,11,12,8);c.fillStyle='#a89858';c.font='7px sans-serif';c.fillText('A',13,17);},
  splint:c=>{c.fillStyle='#b8a878';c.fillRect(7,13,16,4);c.fillStyle='#8a7a4a';c.fillRect(9,11,3,8);c.fillRect(18,11,3,8);},
  morphine:c=>{c.fillStyle='#d8d0c0';c.fillRect(13,5,4,18);c.fillStyle='#8a8270';c.fillRect(13,21,4,4);c.fillStyle='#c03030';c.fillRect(11,8,8,3);},
  bloodbag:c=>{c.fillStyle='#8a2424';c.fillRect(10,6,10,18);c.fillStyle='#a83838';c.fillRect(12,8,2,14);c.strokeStyle='#5a1414';c.strokeRect(10,6,10,18);},
  // 武器（简化轮廓）
  pistol:c=>{c.fillStyle='#2a2620';c.fillRect(8,13,16,4);c.fillRect(10,15,4,6);c.fillStyle='#1a1812';c.fillRect(20,12,4,2);},
  smg:c=>{c.fillStyle='#2a2620';c.fillRect(5,13,20,3);c.fillRect(7,15,4,6);c.fillStyle='#1a1812';c.fillRect(18,13,8,2);},
  shotgun:c=>{c.fillStyle='#3a2818';c.fillRect(4,13,22,3);c.fillStyle='#5a3a20';c.fillRect(4,12,8,4);c.fillStyle='#1a1812';c.fillRect(8,15,3,7);},
  rifle:c=>{c.fillStyle='#2a2620';c.fillRect(3,13,24,3);c.fillStyle='#1a1812';c.fillRect(8,15,3,5);c.fillStyle='#3a3424';c.fillRect(20,12,6,3);},
  sniper:c=>{c.fillStyle='#2a2620';c.fillRect(2,13,26,3);c.fillStyle='#1a1812';c.fillRect(7,15,3,5);c.fillStyle='#3a3424';c.fillRect(14,11,8,2);},
  knife:c=>{c.fillStyle='#b8b0a0';c.fillRect(6,14,14,2);c.fillStyle='#5a3a1a';c.fillRect(18,13,5,4);},
  bat:c=>{c.fillStyle='#8a6a3a';c.fillRect(5,14,18,2);c.beginPath();c.arc(22,15,3,0,TAU);c.fill();},
  // 弹药
  ammo9:c=>{c.fillStyle='#b8a86a';for(let i=0;i<4;i++)c.fillRect(8+i*4,11,2,8);c.fillStyle='#5a4a2a';for(let i=0;i<4;i++)c.fillRect(8+i*4,11,2,2);},
  ammogreen:c=>{c.fillStyle='#6a7d3a';for(let i=0;i<4;i++)c.fillRect(8+i*4,11,2,8);c.fillStyle='#3a4a1a';for(let i=0;i<4;i++)c.fillRect(8+i*4,11,2,2);},
  // 护甲
  vest:c=>{c.fillStyle='#3a4a3a';c.fillRect(9,7,12,18);c.fillStyle='#5a6a4a';c.fillRect(11,9,8,4);c.fillStyle='#2a3a2a';for(let i=0;i<3;i++)c.fillRect(11,15+i*3,8,1);},
};
function drawItemIcon(c,it,size=30){
  c.clearRect(0,0,size,size);
  const key=it.type==='food'?(it.sub==='rice'?'rice':'can')
    :it.type==='drink'?(it.sub==='water'?'water':'soda')
    :it.type==='med'?(it.sub||'pill')
    :it.type==='weapon'?it.sub
    :it.type==='ammo'?(it.ammoType==='rifle'?'ammogreen':'ammo9')
    :it.type==='armor'?'vest'
    :'pill';
  (ITEM_DRAW[key]||ITEM_DRAW.pill)(c);
}

/* ============ 写实美术：世界物体 ============ */
function w2s(x,y){return{x:x-cam.x+VW/2,y:y-cam.y+VH/2};}
function vis(x,y,m=80){const s=w2s(x,y);return s.x>-m&&s.x<VW+m&&s.y>-m&&s.y<VH+m;}

// 地面：脏污废土质感
function drawGround(){
  ctx.fillStyle='#2a2a1e';ctx.fillRect(0,0,VW,VH);
  // 大块色斑（伪 tile，用 noise）
  const cs=120;
  const x0=Math.floor((cam.x-VW/2)/cs),y0=Math.floor((cam.y-VH/2)/cs);
  const x1=Math.ceil((cam.x+VW/2)/cs),y1=Math.ceil((cam.y+VH/2)/cs);
  for(let gx=x0;gx<=x1;gx++)for(let gy=y0;gy<=y1;gy++){
    const n=hash(gx,gy);
    const s=w2s(gx*cs,gy*cs);
    ctx.fillStyle=`rgba(${30+n*20|0},${32+n*18|0},${20+n*10|0},0.5)`;
    ctx.fillRect(s.x,s.y,cs+1,cs+1);
  }
}
function drawRoads(){
  ctx.lineCap='butt';
  for(const r of world.roads){
    const a=w2s(r.x1,r.y1),b=w2s(r.x2,r.y2);
    // 路基（土色）
    ctx.strokeStyle='#3a342a';ctx.lineWidth=52;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
    // 路面（暗灰沥青）
    ctx.strokeStyle='#2a2620';ctx.lineWidth=44;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
    // 中线（虚线，脏）
    ctx.strokeStyle='rgba(180,160,90,0.25)';ctx.lineWidth=2;ctx.setLineDash([16,18]);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.setLineDash([]);
  }
}

function drawWorld(){
  const list=[];
  for(const o of world.staticObjs){if(!vis(o.x,o.y))continue;list.push(o);}
  list.sort((a,b)=>a.y-b.y);
  for(const o of list)drawObj(o);
}
function drawObj(o){
  const s=w2s(o.x,o.y);
  if(o.t==='tree')drawTree(o,s);
  else if(o.t==='bush'){ctx.fillStyle='#26321a';ctx.beginPath();ctx.arc(s.x,s.y,o.r,0,TAU);ctx.fill();ctx.fillStyle='#1a2412';ctx.beginPath();ctx.arc(s.x+3,s.y+3,o.r*0.7,0,TAU);ctx.fill();}
  else if(o.t==='rock')drawRock(o,s);
  else if(o.t==='water')drawWater(o,s);
  else if(o.t==='campfire')drawCampfire(o,s);
  else if(o.t==='crate')drawCrate(o,s);
  else if(o.t==='car')drawCar(o,s);
  else drawBuilding(o,s);
}
function drawTree(o,s){
  // 阴影
  ctx.fillStyle='rgba(0,0,0,0.35)';ctx.beginPath();ctx.ellipse(s.x+o.r*0.3,s.y+o.r*0.5,o.r,o.r*0.4,0,0,TAU);ctx.fill();
  // 树冠多层（暗绿）
  const g=ctx.createRadialGradient(s.x-o.r*0.3,s.y-o.r*0.3,2,s.x,s.y,o.r);
  g.addColorStop(0,'#3e4e2a');g.addColorStop(0.7,'#28341a');g.addColorStop(1,'#1a2210');
  ctx.fillStyle=g;ctx.beginPath();ctx.arc(s.x,s.y,o.r,0,TAU);ctx.fill();
  // 树枝纹理
  ctx.strokeStyle='rgba(20,30,12,0.5)';ctx.lineWidth=1;
  for(let i=0;i<5;i++){const a=(i/5)*TAU+o.x;ctx.beginPath();ctx.moveTo(s.x,s.y);ctx.lineTo(s.x+Math.cos(a)*o.r*0.8,s.y+Math.sin(a)*o.r*0.8);ctx.stroke();}
}
function drawRock(o,s){
  ctx.fillStyle='rgba(0,0,0,0.3)';ctx.beginPath();ctx.ellipse(s.x+3,s.y+4,o.r*0.95,o.r*0.5,0,0,TAU);ctx.fill();
  ctx.fillStyle='#4a463c';ctx.beginPath();
  ctx.moveTo(s.x+o.r,s.y);
  for(let i=1;i<7;i++){const a=i/7*TAU;const rr=o.r*(0.75+0.25*hash(o.x+i,o.y));ctx.lineTo(s.x+Math.cos(a)*rr,s.y+Math.sin(a)*rr);}
  ctx.closePath();ctx.fill();
  ctx.fillStyle='rgba(120,116,100,0.3)';ctx.beginPath();ctx.arc(s.x-o.r*0.3,s.y-o.r*0.3,o.r*0.4,0,TAU);ctx.fill();
}
function drawWater(o,s){
  ctx.fillStyle='#1a2e3e';ctx.beginPath();ctx.arc(s.x,s.y,o.r,0,TAU);ctx.fill();
  ctx.fillStyle='rgba(60,90,110,0.4)';ctx.beginPath();ctx.arc(s.x-o.r*0.2,s.y-o.r*0.2,o.r*0.7,0,TAU);ctx.fill();
  // 波纹
  const t=performance.now()*0.001;
  ctx.strokeStyle='rgba(140,170,190,0.15)';ctx.lineWidth=1;
  for(let i=0;i<3;i++){const rr=o.r*(0.3+i*0.2)+Math.sin(t+i)*4;if(rr>0){ctx.beginPath();ctx.arc(s.x,s.y,rr,0,TAU);ctx.stroke();}}
}
function drawCampfire(o,s){
  ctx.fillStyle='rgba(0,0,0,0.4)';ctx.beginPath();ctx.ellipse(s.x+2,s.y+2,9,5,0,0,TAU);ctx.fill();
  // 木炭圈
  ctx.fillStyle='#1a140e';ctx.beginPath();ctx.arc(s.x,s.y,8,0,TAU);ctx.fill();
  ctx.strokeStyle='#3a2a1a';ctx.lineWidth=2;ctx.beginPath();ctx.arc(s.x,s.y,7,0,TAU);ctx.stroke();
  // 火焰
  const fl=0.7+0.3*Math.sin(performance.now()*0.012+o.x);
  ctx.fillStyle='#c04020';ctx.beginPath();ctx.moveTo(s.x-5,s.y);ctx.lineTo(s.x,s.y-15*fl);ctx.lineTo(s.x+5,s.y);ctx.closePath();ctx.fill();
  ctx.fillStyle='#e8a030';ctx.beginPath();ctx.moveTo(s.x-3,s.y-1);ctx.lineTo(s.x,s.y-10*fl);ctx.lineTo(s.x+3,s.y-1);ctx.closePath();ctx.fill();
}
function drawCrate(o,s){
  ctx.fillStyle='rgba(0,0,0,0.4)';ctx.fillRect(s.x-12+3,s.y-12+4,24,24);
  // 木箱
  ctx.fillStyle='#5a4020';ctx.fillRect(s.x-12,s.y-12,24,24);
  ctx.fillStyle='#4a3418';ctx.fillRect(s.x-12,s.y-12,24,4);ctx.fillRect(s.x-12,s.y+8,24,4);
  ctx.strokeStyle='#2a1c0a';ctx.lineWidth=2;ctx.strokeRect(s.x-12,s.y-12,24,24);
  ctx.beginPath();ctx.moveTo(s.x-12,s.y);ctx.lineTo(s.x+12,s.y);ctx.stroke();
  // 金属角包
  ctx.fillStyle='#3a3024';ctx.fillRect(s.x-12,s.y-12,4,4);ctx.fillRect(s.x+8,s.y-12,4,4);ctx.fillRect(s.x-12,s.y+8,4,4);ctx.fillRect(s.x+8,s.y+8,4,4);
}
function drawCar(o,s){
  ctx.save();ctx.translate(s.x,s.y);ctx.rotate(o.rot||0);
  ctx.fillStyle='rgba(0,0,0,0.4)';ctx.fillRect(-22,-11,46,24);
  // 车身（锈迹金属）
  const col=hash(o.x,o.y)>0.5?'#4a3a28':'#3a3a32';
  ctx.fillStyle=col;ctx.fillRect(-23,-12,46,24);
  // 锈斑
  ctx.fillStyle='rgba(120,70,30,0.4)';ctx.fillRect(-18,-9,8,5);ctx.fillRect(5,3,7,4);
  // 车窗（破碎感）
  ctx.fillStyle='rgba(30,40,48,0.7)';ctx.fillRect(-13,-8,26,16);
  ctx.strokeStyle='rgba(10,15,20,0.8)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(-2,-8);ctx.lineTo(3,8);ctx.moveTo(-13,2);ctx.lineTo(13,-3);ctx.stroke();
  // 轮
  ctx.fillStyle='#0a0a08';ctx.fillRect(-19,-15,8,4);ctx.fillRect(11,-15,8,4);ctx.fillRect(-19,11,8,4);ctx.fillRect(11,11,8,4);
  ctx.restore();
}
function drawBuilding(o,s){
  ctx.save();ctx.translate(s.x,s.y);ctx.rotate(o.rot||0);
  const w=o.w,h=o.h;
  // 阴影
  ctx.fillStyle='rgba(0,0,0,0.4)';ctx.fillRect(-w/2+6,-h/2+8,w,h);
  // 墙体（水泥/砖）
  let wall='#5a5042',roof='#3a3228';
  if(o.t==='military'){wall='#4a503c';roof='#2e3220';}
  if(o.t==='hospital'){wall='#a8aaa0';roof='#7a8076';}
  ctx.fillStyle=wall;ctx.fillRect(-w/2,-h/2,w,h);
  // 墙体纹理（砖缝）
  ctx.strokeStyle='rgba(0,0,0,0.25)';ctx.lineWidth=1;
  for(let y=-h/2;y<h/2;y+=14){ctx.beginPath();ctx.moveTo(-w/2,y);ctx.lineTo(w/2,y);ctx.stroke();}
  // 屋顶内层
  ctx.fillStyle=roof;ctx.fillRect(-w/2+8,-h/2+8,w-16,h-16);
  // 污渍/破损
  ctx.fillStyle='rgba(0,0,0,0.2)';ctx.fillRect(-w/2+12,h/2-20,w*0.3,12);
  ctx.fillStyle='rgba(80,70,50,0.3)';ctx.fillRect(w/2-30,-h/2+14,18,18);
  // 门
  ctx.fillStyle='#1a140c';ctx.fillRect(-11,h/2-16,22,16);
  ctx.fillStyle='#3a3020';ctx.fillRect(-11,h/2-16,22,2);
  // 窗
  ctx.fillStyle='rgba(40,46,40,0.6)';
  for(let i=-1;i<=1;i+=2){ctx.fillRect(i*w*0.26-9,-h*0.22-7,18,14);ctx.fillRect(i*w*0.26-9,h*0.08-7,18,14);}
  ctx.strokeStyle='rgba(0,0,0,0.5)';ctx.strokeRect(-w/2,-h/2,w,h);
  ctx.restore();
}

/* ============ 人物绘制（写实） ============ */
function drawHuman(x,y,ang,opts){
  const moving=opts.moving,t=opts.animT||0;
  const sc=opts.stance==='crouch'?0.82:opts.stance==='prone'?0.55:1;
  // 阴影
  ctx.fillStyle='rgba(0,0,0,0.4)';ctx.beginPath();ctx.ellipse(x+2,y+4,12*sc,5*sc,0,0,TAU);ctx.fill();
  // 腿（走动摆动）
  ctx.strokeStyle='#1e1a12';ctx.lineWidth=4*sc;
  const sw=moving?Math.sin(t)*4*sc:0;
  ctx.beginPath();ctx.moveTo(x-3*sc,y);ctx.lineTo(x-3*sc,y+9*sc+sw);ctx.moveTo(x+3*sc,y);ctx.lineTo(x+3*sc,y+9*sc-sw);ctx.stroke();
  // 躯干 + 外套
  ctx.save();ctx.translate(x,y);ctx.scale(sc,sc);
  ctx.rotate(ang);
  // 背包（背后）
  ctx.fillStyle='#2a2218';ctx.fillRect(-7,-7,8,14);ctx.fillStyle='#1a140e';ctx.fillRect(-7,-7,8,2);
  // 躯干
  ctx.fillStyle=opts.body;ctx.beginPath();ctx.arc(0,0,8,0,TAU);ctx.fill();
  // 外套暗部
  ctx.fillStyle='rgba(0,0,0,0.25)';ctx.beginPath();ctx.arc(2,0,8,0,TAU);ctx.fill();
  // 武器
  if(opts.weapon&&!WEAPONS[opts.weapon]?.melee){
    const wk=opts.weapon;
    ctx.fillStyle='#18140e';
    if(wk==='pistol'){ctx.fillRect(7,-2,9,4);}
    else if(wk==='smg'){ctx.fillRect(6,-2,14,4);ctx.fillRect(8,2,3,5);}
    else if(wk==='shotgun'){ctx.fillRect(6,-2,18,4);}
    else if(wk==='rifle'){ctx.fillRect(5,-2,20,4);ctx.fillStyle='#3a3424';ctx.fillRect(16,-3,7,3);}
    else if(wk==='sniper'){ctx.fillRect(4,-2,24,3);ctx.fillStyle='#3a3424';ctx.fillRect(12,-4,8,2);}
  }
  ctx.restore();
  // 头
  ctx.save();ctx.translate(x,y);ctx.scale(sc,sc);
  ctx.fillStyle=opts.skin;ctx.beginPath();ctx.arc(Math.cos(ang)*2,Math.sin(ang)*2,5.5,0,TAU);ctx.fill();
  // 头盔/帽子暗部
  ctx.fillStyle='rgba(0,0,0,0.3)';ctx.beginPath();ctx.arc(Math.cos(ang)*2,Math.sin(ang)*2-2,5.5,Math.PI,TAU);ctx.fill();
  ctx.restore();
}

/* ============ 实体绘制 ============ */
function drawSelf(){
  if(!self)return;
  const s=w2s(pred.x,pred.y);
  drawHuman(s.x,s.y,pred.angle,{body:self.armor>0?'#3a4438':'#3a4438',skin:'#b89878',stance,weapon:self.current,moving:keys.KeyW||keys.KeyA||keys.KeyS||keys.KeyD,animT:performance.now()*0.012});
  // 名字
  ctx.fillStyle='#6aa0d8';ctx.font='10px monospace';ctx.textAlign='center';ctx.fillText(self.name+' (YOU)',s.x,s.y-22);
  // 换弹
  if(self.reloadT>0){const w=WEAPONS[self.current];ctx.fillStyle='rgba(0,0,0,.7)';ctx.fillRect(s.x-18,s.y-28,36,4);ctx.fillStyle='#b8a86a';ctx.fillRect(s.x-18,s.y-28,36*(1-self.reloadT/w.reload),4);}
  // 枪口火光
  if(muzzleFlash>0){ctx.fillStyle=`rgba(255,220,120,${muzzleFlash})`;ctx.beginPath();ctx.arc(s.x+Math.cos(pred.angle)*22,s.y+Math.sin(pred.angle)*22,5*muzzleFlash,0,TAU);ctx.fill();}
}
function drawRemotes(){
  const now=performance.now();
  for(const [id,p] of remotePlayers){
    if(!p.alive)continue;if(!vis(p.x,p.y))continue;
    const t=clamp((now-(p.lt||now))/100,0,1);
    const ix=lerp(p.lx,p.x,t),iy=lerp(p.ly,p.y,t);
    const s=w2s(ix,iy);
    const ally=allies.has(id);
    drawHuman(s.x,s.y,p.angle,{body:ally?'#3a5a2a':'#5a2a2a',skin:'#b89878',stance:p.stance,weapon:p.weapon});
    ctx.fillStyle=ally?'#6ad870':'#d86a6a';ctx.font='10px monospace';ctx.textAlign='center';ctx.fillText(p.name,s.x,s.y-22);
    if(p.health<p.maxHealth){ctx.fillStyle='rgba(0,0,0,.6)';ctx.fillRect(s.x-14,s.y-18,28,3);ctx.fillStyle=ally?'#6ad870':'#c03030';ctx.fillRect(s.x-14,s.y-18,28*(p.health/p.maxHealth),3);}
  }
}
function drawZombies(){
  for(const z of zombies){
    if(!z.alive)continue;if(!vis(z.x,z.y))continue;
    const s=w2s(z.x,z.y);
    const col=z.type==='runner'?'#6a3a28':z.type==='brute'?'#3a4028':'#4a4828';
    drawHuman(s.x,s.y,z.angle,{body:col,skin:z.type==='brute'?'#7a8a5a':'#8a8060',stance:'stand'});
    if(z.type==='brute'){ctx.fillStyle=col;ctx.beginPath();ctx.arc(s.x,s.y,11,0,TAU);ctx.fill();}
    if(z.hp<z.zm){ctx.fillStyle='rgba(0,0,0,.6)';ctx.fillRect(s.x-12,s.y-18,24,3);ctx.fillStyle='#8a2424';ctx.fillRect(s.x-12,s.y-18,24*(z.hp/z.zm),3);}
  }
}
function drawDrops(){
  for(const d of drops){if(!vis(d.x,d.y))continue;const s=w2s(d.x,d.y);
    ctx.fillStyle='rgba(0,0,0,0.35)';ctx.beginPath();ctx.ellipse(s.x+1,s.y+3,9,4,0,0,TAU);ctx.fill();
    ctx.save();ctx.translate(s.x,s.y);drawItemIcon(ctx,d,18);ctx.restore();
  }
}
function drawLootMarkers(){
  if(!self)return;
  for(const s of world.lootSpots){if(s.looted)continue;if(dist2(self.x,self.y,s.x,s.y)>130*130)continue;
    const p=w2s(s.x,s.y);const pu=0.5+0.5*Math.sin(performance.now()*0.005);
    ctx.strokeStyle=`rgba(184,168,106,${0.4+0.4*pu})`;ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(p.x,p.y,13+pu*3,0,TAU);ctx.stroke();
  }
}
function drawBullets(){
  ctx.lineCap='round';
  for(const b of bullets){
    const p=w2s(b.x,b.y),p2=w2s(b.x-b.vx*0.018,b.y-b.vy*0.018);
    ctx.strokeStyle=b.ownerType==='player'?'rgba(255,240,180,0.9)':'rgba(255,120,80,0.9)';
    ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p2.x,p2.y);ctx.stroke();
  }
}

/* ============ 昼夜+氛围 ============ */
function isNight(){const h=serverTime/3600;return h<6||h>=19;}
function nightA(){const h=serverTime/3600;if(h<5)return 0.8;else if(h<7)return lerp(0.8,0.05,(h-5)/2);else if(h<18)return 0;else if(h<20)return lerp(0,0.55,(h-18)/2);else if(h<22)return lerp(0.55,0.8,(h-20)/2);else return 0.8;}
function phase(){const h=serverTime/3600;if(h<5)return'NIGHT';if(h<7)return'DAWN';if(h<12)return'MORNING';if(h<17)return'DAY';if(h<19)return'DUSK';if(h<22)return'EVENING';return'NIGHT';}
function drawNight(){
  const a=nightA();if(a<=0.01)return;
  ctx.fillStyle=`rgba(4,6,14,${a})`;ctx.fillRect(0,0,VW,VH);
  const p=w2s(pred.x,pred.y);
  ctx.save();ctx.globalCompositeOperation='destination-out';
  const g=ctx.createRadialGradient(p.x,p.y,8,p.x,p.y,200);g.addColorStop(0,'rgba(0,0,0,0.9)');g.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle=g;ctx.beginPath();ctx.arc(p.x,p.y,200,0,TAU);ctx.fill();ctx.restore();
}
function drawStatusFilter(){
  if(!self)return;
  if(self.infection>0.2){ctx.fillStyle=`rgba(80,140,40,${self.infection*0.16})`;ctx.fillRect(0,0,VW,VH);}
  if(self.health<35){const a=(35-self.health)/35*0.5;const g=ctx.createRadialGradient(VW/2,VH/2,VH*0.25,VW/2,VH/2,VH*0.7);g.addColorStop(0,'rgba(80,0,0,0)');g.addColorStop(1,`rgba(80,0,0,${a})`);ctx.fillStyle=g;ctx.fillRect(0,0,VW,VH);}
}

/* ============ 小地图 ============ */
function drawMini(){
  const W=180,H=180;mctx.clearRect(0,0,W,H);const sc=W/700,cx=W/2,cy=H/2;
  mctx.fillStyle='#16140d';mctx.fillRect(0,0,W,H);
  mctx.strokeStyle='#3a342a';mctx.lineWidth=3;
  for(const r of world.roads){mctx.beginPath();mctx.moveTo(cx+(r.x1-pred.x)*sc,cy+(r.y1-pred.y)*sc);mctx.lineTo(cx+(r.x2-pred.x)*sc,cy+(r.y2-pred.y)*sc);mctx.stroke();}
  for(const o of world.staticObjs){if(!(o.t==='house'||o.t==='military'||o.t==='hospital'))continue;if(Math.abs(o.x-pred.x)>350||Math.abs(o.y-pred.y)>350)continue;mctx.fillStyle=o.t==='military'?'#5a5a3a':o.t==='hospital'?'#8aaa8a':'#4a4438';mctx.fillRect(cx+(o.x-pred.x)*sc-2,cy+(o.y-pred.y)*sc-2,4,4);}
  for(const s of world.lootSpots){if(s.looted)continue;if(Math.abs(s.x-pred.x)>350||Math.abs(s.y-pred.y)>350)continue;mctx.fillStyle=s.kind==='crate'?'#c79546':'#8a7d5a';mctx.fillRect(cx+(s.x-pred.x)*sc-1,cy+(s.y-pred.y)*sc-1,2,2);}
  for(const z of zombies){if(Math.abs(z.x-pred.x)>350||Math.abs(z.y-pred.y)>350)continue;mctx.fillStyle=z.type==='brute'?'#5a7a2a':z.type==='runner'?'#c84a2a':'#7a7a3a';mctx.fillRect(cx+(z.x-pred.x)*sc-1,cy+(z.y-pred.y)*sc-1,2,2);}
  for(const p of remotePlayers.values()){if(Math.abs(p.x-pred.x)>350||Math.abs(p.y-pred.y)>350)continue;mctx.fillStyle=allies.has(p.id)?'#6ad870':'#d83030';mctx.fillRect(cx+(p.x-pred.x)*sc-1.5,cy+(p.y-pred.y)*sc-1.5,3,3);}
  mctx.fillStyle='#6aa0d8';mctx.beginPath();mctx.arc(cx,cy,3,0,TAU);mctx.fill();
  mctx.strokeStyle='#6aa0d8';mctx.beginPath();mctx.moveTo(cx,cy);mctx.lineTo(cx+Math.cos(pred.angle)*8,cy+Math.sin(pred.angle)*8);mctx.stroke();
}

/* ============ HUD ============ */
const statsEl=document.getElementById('stats');
const warnsEl=document.getElementById('warns');
const stanceEl=document.getElementById('stance');
function statCol(v,m=100){const r=v/m;return r>0.5?'#6a7d3a':r>0.25?'#c79546':'#8a2424';}
function updateHUD(){
  if(!self)return;
  const ss=[
    {n:'HEALTH',v:self.health,m:self.maxHealth,c:statCol(self.health,self.maxHealth)},
    {n:'FOOD',v:self.food,c:statCol(self.food)},
    {n:'WATER',v:self.water,c:statCol(self.water)},
    {n:'STAMINA',v:self.stamina,c:statCol(self.stamina)},
  ];
  let h='';for(const s of ss){const p=clamp(s.v/(s.m||100)*100,0,100);h+=`<div class="bar" style="--col:${s.c}"><i style="width:${p}%"></i><span>${s.n}</span><b>${Math.ceil(s.v)}</b></div>`;}
  statsEl.innerHTML=h;
  const st=[];if(self.bleed>0)st.push('bleeding');if(self.fracture)st.push('fracture');if(self.infection>0.2)st.push('infection');if(self.unconsc)st.push('unconsc');if(self.food<20)st.push('hungry');if(self.water<20)st.push('thirsty');
  let w='';for(const k of st){w+=`<div class="w" title="${STATUS[k].t}">${STATUS[k].i}</div>`;}
  warnsEl.innerHTML=w;
  const hh=Math.floor(serverTime/3600),mm=Math.floor((serverTime%3600)/60);
  document.getElementById('clock').innerHTML=String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0')+'<small>'+phase()+'</small>';
  stanceEl.textContent={stand:'STAND',crouch:'CROUCH',prone:'PRONE'}[stance];
  document.getElementById('online').textContent=onlineCount;
  document.getElementById('kills').textContent=myKills;
  // 武器栏（小图标）
  const wb=document.getElementById('wbar');wb.innerHTML='';
  self.weapons.forEach((wk,i)=>{
    const w=WEAPONS[wk];const sl=document.createElement('div');sl.className='slot'+(self.current===wk?' on':'');
    let ammo='∞';if(!w.melee)ammo=`${self.mags[wk]||0}/${self.ammo[w.ammo]||0}`;
    const cv=document.createElement('canvas');cv.width=cv.height=22;drawItemIcon(cv.getContext('2d'),{type:'weapon',sub:wk},22);
    sl.innerHTML=`<span class="n">${i+1}</span><div class="a">${ammo}</div>`;
    sl.insertBefore(cv,sl.children[1]);sl.onclick=()=>send({t:'switch',w:wk});wb.appendChild(sl);
  });
  // 交互提示
  const hint=document.getElementById('hint');
  if(lootPanel.style.display==='block'||invPanel.style.display==='block'){hint.style.display='none';return;}
  let best=null,bd=80*80;for(const s of world.lootSpots){if(s.looted)continue;const d=dist2(self.x,self.y,s.x,s.y);if(d<bd){bd=d;best=s;}}
  let bd2=50*50,bd_d=null;for(const d of drops){const dd=dist2(self.x,self.y,d.x,d.y);if(dd<bd2){bd2=dd;bd_d=d;}}
  if(best){hint.style.display='block';const m={house:'BUILDING',military:'BARRACKS',hospital:'HOSPITAL',car:'VEHICLE',crate:'CACHE',water_source:'WATER'};hint.innerHTML=`<b>[E]</b> SEARCH ${m[best.kind]||''}`;}
  else if(bd_d){hint.style.display='block';hint.innerHTML=`<b>[E]</b> PICKUP ${bd_d.name}`;}
  else hint.style.display='none';
}

/* ============ 主循环 ============ */
let lastT=performance.now();
function loop(now){
  const dt=Math.min(0.05,(now-lastT)/1000);lastT=now;
  muzzleFlash=Math.max(0,muzzleFlash-dt*6);
  if(game.state==='playing'){
    localMove(dt);sendInput(dt);
    cam.x=lerp(cam.x,pred.x,0.15);cam.y=lerp(cam.y,pred.y,0.15);
    document.getElementById('blood').style.opacity=self&&self.health<40?(0.5*(1-self.health/40)).toFixed(2):'0';
  }
  if(world.staticObjs.length){
    drawGround();drawRoads();drawWorld();drawLootMarkers();drawDrops();drawZombies();drawRemotes();
    if(self)drawSelf();drawBullets();drawNight();drawStatusFilter();
    if(game.state==='playing'){drawMini();updateHUD();}
  }
  requestAnimationFrame(loop);
}

/* ============ 菜单 ============ */
document.getElementById('btnJoin').onclick=()=>{
  const name=document.getElementById('nameInput').value.trim()||'SURVIVOR';
  let srv=document.getElementById('serverInput').value.trim();
  if(!srv){const proto=location.protocol==='https:'?'wss':'ws';srv=`${proto}://${location.host}?name=${encodeURIComponent(name)}`;}
  else{if(!srv.startsWith('ws://')&&!srv.startsWith('wss://'))srv='ws://'+srv;srv=srv+(srv.includes('?')?'&':'?')+'name='+encodeURIComponent(name);}
  connect(srv);
};
// 监听服务器推送的射击事件来显示枪口火光（需服务器额外支持，这里用 input firing 推断）
let lastFireState=false;
setInterval(()=>{
  if(mouse.down&&self&&self.alive&&!chatOpen&&WEAPONS[self.current]&&!WEAPONS[self.current].melee){
    if(!lastFireState){muzzleFlash=1;muzzlePos.x=pred.x;muzzlePos.y=pred.y;}
    lastFireState=true;
  }else lastFireState=false;
},50);
requestAnimationFrame(loop);
