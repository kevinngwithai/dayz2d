/* =========================================================
   2D DayZ —— 多人服务器（权威服务器）
   托管静态页面 + WebSocket 同步 + 丧尸/Bandit/伤害模拟
   部署：node server.js  （PORT 环境变量）
   ========================================================= */
"use strict";

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const TICK_HZ = 20;            // 服务器 tick 频率
const TICK_DT = 1000 / TICK_HZ;

/* ---------- 共享常量（与单机版一致） ---------- */
const TAU = Math.PI * 2;
const rand  = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const pick  = arr => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
const dist2 = (ax, ay, bx, by) => { const dx = ax - bx, dy = ay - by; return dx*dx + dy*dy; };
const dist  = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const lerp  = (a, b, t) => a + (b - a) * t;

const WORLD = { w: 6000, h: 6000 };
const TYPES = { TREE:'tree', BUSH:'bush', ROCK:'rock', HOUSE:'house', BIGHOUSE:'bighouse',
                MILITARY:'military', HOSPITAL:'hospital', CAR:'car', CRATE:'crate',
                WATER:'water', FIELD:'field', CAMPFIRE:'campfire' };

const WEAPONS = {
  fists:   { name:'拳头', dmg:8,  range:42,  cd:0.42, melee:true,  auto:true },
  knife:   { name:'小刀', dmg:22, range:48,  cd:0.32, melee:true },
  bat:     { name:'球棒', dmg:30, range:54,  cd:0.55, melee:true },
  pistol:  { name:'手枪', dmg:26, cd:0.28, auto:false, range:520, spread:0.045, mag:12, ammoType:'9mm', reload:1.1, speed:14, pellets:1 },
  smg:     { name:'冲锋枪', dmg:18, cd:0.075, auto:true,  range:480, spread:0.07, mag:30, ammoType:'9mm', reload:1.7, speed:15, pellets:1 },
  shotgun: { name:'霰弹枪', dmg:14, cd:0.85, auto:false, range:340, spread:0.16, mag:6, ammoType:'buck', reload:2.0, speed:13, pellets:7 },
  rifle:   { name:'步枪', dmg:48, cd:0.16, auto:false, range:780, spread:0.012, mag:10, ammoType:'rifle', reload:2.2, speed:22, pellets:1 },
  sniper:  { name:'狙击枪', dmg:115, cd:1.25, auto:false, range:1200, spread:0.002, mag:5, ammoType:'rifle', reload:2.8, speed:30, pellets:1 },
};

function rollLoot(kind){
  const pool = [];
  const add = (item, w) => { for (let i=0;i<w;i++) pool.push(item); };
  add({type:'food',  sub:'can',     name:'罐头',   icon:'🥫', heal:25, food:35}, 5);
  add({type:'food',  sub:'rice',    name:'大米',   icon:'🍚', food:50}, 3);
  add({type:'drink', sub:'soda',    name:'汽水',   icon:'🥤', water:28, food:6}, 5);
  add({type:'drink', sub:'water',   name:'瓶装水', icon:'💧', water:45}, 4);
  add({type:'med',   sub:'bandage', name:'绷带',   icon:'🩹', heal:12, stopBleed:true}, 4);
  add({type:'med',   sub:'pill',    name:'止痛药', icon:'💊', heal:30}, 2);
  add({type:'med',   sub:'kit',     name:'医疗包', icon:'🧰', heal:65, stopBleed:true}, 1);
  add({type:'med',   sub:'antibio', name:'抗生素', icon:'💊', cureInfect:true}, 1);
  add({type:'med',   sub:'splint',  name:'夹板',   icon:'🩼', cureFracture:true}, 1);
  add({type:'armor', sub:'vest',    name:'战术背心', icon:'🦺'}, 2);

  switch (kind){
    case TYPES.MILITARY:
      add({type:'weapon', sub:'rifle',  name:'步枪',  icon:'🔫'}, 4);
      add({type:'weapon', sub:'sniper', name:'狙击枪',icon:'🎯'}, 1);
      add({type:'weapon', sub:'smg',    name:'冲锋枪',icon:'🔫'}, 3);
      add({type:'ammo',   sub:'rifle',  name:'步枪弹',icon:'🧨', amount:()=>randi(8,20), ammoType:'rifle'}, 5);
      add({type:'ammo',   sub:'9mm',    name:'9mm弹', icon:'🧨', amount:()=>randi(12,30), ammoType:'9mm'}, 4);
      add({type:'armor',  sub:'vest',   name:'战术背心',icon:'🦺'}, 3);
      break;
    case TYPES.HOSPITAL:
      add({type:'med', sub:'bandage', name:'绷带', icon:'🩹', heal:12, stopBleed:true}, 8);
      add({type:'med', sub:'kit',     name:'医疗包',icon:'🧰', heal:65, stopBleed:true}, 6);
      add({type:'med', sub:'antibio', name:'抗生素',icon:'💊', cureInfect:true}, 6);
      add({type:'med', sub:'splint',  name:'夹板',  icon:'🩼', cureFracture:true}, 4);
      break;
    case TYPES.HOUSE: case TYPES.BIGHOUSE:
      add({type:'weapon', sub:'bat',    name:'球棒', icon:'🏏'}, 3);
      add({type:'weapon', sub:'pistol', name:'手枪', icon:'🔫'}, 2);
      add({type:'ammo',   sub:'9mm',    name:'9mm弹',icon:'🧨', amount:()=>randi(6,16), ammoType:'9mm'}, 3);
      break;
    case TYPES.CAR:
      add({type:'ammo',  sub:'9mm',  name:'9mm弹', icon:'🧨', amount:()=>randi(3,8), ammoType:'9mm'}, 2);
      add({type:'food',  sub:'can',  name:'罐头',  icon:'🥫', heal:25, food:35}, 2);
      add(null, 3);
      break;
    case TYPES.CRATE:
      add({type:'weapon', sub:'rifle',  name:'步枪',  icon:'🔫'}, 3);
      add({type:'weapon', sub:'sniper', name:'狙击枪',icon:'🎯'}, 2);
      add({type:'weapon', sub:'shotgun',name:'霰弹枪',icon:'🔫'}, 2);
      add({type:'ammo',   sub:'rifle',  name:'步枪弹',icon:'🧨', amount:()=>randi(10,25), ammoType:'rifle'}, 4);
      add({type:'armor',  sub:'vest',   name:'战术背心',icon:'🦺'}, 2);
      add({type:'med',    sub:'kit',    name:'医疗包',icon:'🧰', heal:65, stopBleed:true}, 3);
      break;
  }
  const cnt = kind === TYPES.CRATE ? randi(3,5) : randi(1,3);
  const out = [];
  for (let i=0;i<cnt;i++){
    const it = pick(pool);
    if (!it) continue;
    const copy = {...it};
    if (copy.type === 'ammo') copy.amount = it.amount();
    out.push(copy);
  }
  return out;
}

/* ---------- 世界生成（服务器权威，生成一次广播给所有人） ---------- */
function genWorld(){
  const solids = [];   // 碰撞用
  const lootSpots = [];
  const roads = [
    {x1:0, y1:WORLD.h/2, x2:WORLD.w, y2:WORLD.h/2},
    {x1:WORLD.w/2, y1:0, x2:WORLD.w/2, y2:WORLD.h},
  ];
  // 区域
  const cols=3, rows=3, cw=WORLD.w/cols, ch=WORLD.h/rows;
  const zones = [];
  for (let i=0;i<cols;i++) for (let j=0;j<rows;j++){
    zones.push({ cx:cw*(i+0.5), cy:ch*(j+0.5), r:Math.min(cw,ch)*0.4,
      type:'town', military:false, hospital:false });
  }
  zones[0].type='military'; zones[0].military=true;
  zones[4].type='city'; zones[4].hospital=true;
  zones[2].type='forest';

  const staticObjs = []; // 发给客户端用于渲染（精简：类型+坐标+尺寸）
  zones.forEach(z => {
    if (z.type === 'forest'){
      for (let i=0;i<280;i++){
        const a=rand(0,TAU), r=Math.sqrt(Math.random())*z.r*1.3;
        const x=z.cx+Math.cos(a)*r, y=z.cy+Math.sin(a)*r;
        const rr=rand(13,20);
        staticObjs.push({t:'tree',x,y,r:rr}); solids.push({x,y,r:rr});
      }
      return;
    }
    const isMil=z.military, isCity=z.type==='city';
    const houses=isMil?8:isCity?24:13;
    let placed=0, tries=0;
    while (placed<houses && tries<houses*30){
      tries++;
      const x=z.cx+rand(-z.r,z.r), y=z.cy+rand(-z.r,z.r);
      if (dist(x,y,z.cx,z.cy)>z.r) continue;
      let ok=true;
      for (const s of solids){ if (dist2(x,y,s.x,s.y)<(s.r+50)**2){ ok=false; break; } }
      if (!ok) continue;
      const w=isMil?160:rand(70,120), h=isMil?160:rand(60,95);
      let type=TYPES.HOUSE;
      if (isMil) type=TYPES.MILITARY;
      if (z.hospital && placed===0) type=TYPES.HOSPITAL;
      staticObjs.push({t:type, x, y, w, h, rot: pick([0, Math.PI/2])});
      solids.push({x, y, r: Math.max(w,h)*0.5});
      // 物资点
      let lc = type===TYPES.HOSPITAL?5: type===TYPES.MILITARY?4: isCity?3:2;
      for (let i=0;i<lc;i++){
        lootSpots.push({ id: lootSpots.length, x:x+rand(-w/2+10,w/2-10), y:y+rand(-h/2+10,h/2-10),
          looted:false, kind:type, items:null });
      }
      placed++;
    }
  });

  // 散布
  for (let i=0;i<800;i++){
    const x=rand(0,WORLD.w), y=rand(0,WORLD.h);
    let near=false;
    for (const s of solids){ if (dist2(x,y,s.x,s.y)<(s.r+60)**2){ near=true; break; } }
    if (near) continue;
    if (Math.random()>0.55){ const rr=rand(13,20); staticObjs.push({t:'tree',x,y,r:rr}); solids.push({x,y,r:rr}); }
    else if (Math.random()<0.06){ const rr=rand(14,26); staticObjs.push({t:'rock',x,y,r:rr}); solids.push({x,y,r:rr}); }
    else if (Math.random()<0.3){ staticObjs.push({t:'bush',x,y,r:rand(8,14)}); }
  }
  // 车辆
  for (let i=0;i<60;i++){
    const x=rand(200,WORLD.w-200), y=rand(200,WORLD.h-200);
    let near=false;
    for (const s of solids){ if (dist2(x,y,s.x,s.y)<(s.r+40)**2){ near=true; break; } }
    if (near) continue;
    staticObjs.push({t:'car', x, y, rot:rand(0,TAU)});
    solids.push({x, y, r:26});
    if (Math.random()<0.55) lootSpots.push({id:lootSpots.length, x, y, looted:false, kind:TYPES.CAR, items:null});
  }
  // 空投箱
  for (let i=0;i<30;i++){
    const x=rand(300,WORLD.w-300), y=rand(300,WORLD.h-300);
    staticObjs.push({t:'crate', x, y}); solids.push({x,y,r:14});
    lootSpots.push({id:lootSpots.length, x, y, looted:false, kind:TYPES.CRATE, items:null});
  }
  // 湖
  const lake={x:WORLD.w*0.78, y:WORLD.h*0.22, r:380};
  staticObjs.push({t:'water', x:lake.x, y:lake.y, r:lake.r});
  lootSpots.push({id:lootSpots.length, x:lake.x, y:lake.y+lake.r*0.7, looted:false, kind:'water_source', items:null});
  // 篝火
  for (let i=0;i<12;i++) staticObjs.push({t:'campfire', x:rand(200,WORLD.w-200), y:rand(200,WORLD.h-200)});

  return { roads, staticObjs, lootSpots, solids };
}

/* ---------- 服务器游戏状态 ---------- */
const state = {
  world: null,            // genWorld 结果
  players: new Map(),     // id -> player
  zombies: [],
  bullets: [],
  drops: [],              // 地面掉落 {id,item,x,y}
  time: 6*3600,
  weather: { type:'clear', intensity:0, fog:0 },
  nextDropId: 1,
  kills: {},              // id -> kills
};

function spawnZombies(n){
  for (let i=0;i<n;i++){
    const a=rand(0,TAU), r=rand(500,1600);
    // 围绕地图中心区域生成
    let cx=WORLD.w/2, cy=WORLD.h/2;
    const x=clamp(cx+Math.cos(a)*r, 80, WORLD.w-80);
    const y=clamp(cy+Math.sin(a)*r, 80, WORLD.h-80);
    const tp=Math.random();
    state.zombies.push({
      x, y, r:13,
      type: tp<0.7?'walker':(tp<0.9?'runner':'brute'),
      health: tp<0.7?55:(tp<0.9?35:140),
      maxHealth: tp<0.7?55:(tp<0.9?35:140),
      speed: tp<0.7?rand(38,55):(tp<0.9?rand(80,108):rand(28,40)),
      dmg: tp<0.7?9:(tp<0.9?6:22),
      angle:0, attackCd:0, alive:true, aware:false, wanderA:rand(0,TAU), wanderT:0,
    });
  }
}

/* ---------- 玩家工厂 ---------- */
function makePlayer(id, name){
  // 在地图边缘随机出生
  const side = randi(0,3);
  let x, y;
  if (side===0){ x=rand(200,WORLD.w-200); y=200; }
  else if (side===1){ x=WORLD.w-200; y=rand(200,WORLD.h-200); }
  else if (side===2){ x=rand(200,WORLD.w-200); y=WORLD.h-200; }
  else { x=200; y=rand(200,WORLD.h-200); }
  return {
    id, name: (name||'Survivor').slice(0,14),
    x, y, r:14, angle:0, stance:'stand',
    vx:0, vy:0,
    health:100, maxHealth:100, food:100, water:100, stamina:100,
    bleed:0, infection:0, fracture:false, temp:36.6,
    armor:0, helmet:0,
    weapons:['fists','pistol'], current:'pistol',
    mags:{pistol:6}, ammo:{'9mm':24, 'buck':0, 'rifle':0},
    inventory:[
      {type:'food', sub:'can', name:'罐头', icon:'🥫', heal:25, food:35},
      {type:'med', sub:'bandage', name:'绷带', icon:'🩹', heal:12, stopBleed:true},
    ],
    reloadT:0, shootCd:0,
    // 输入（客户端上报）
    input:{mx:0,my:0,angle:0,stance:'stand',firing:false,sprinting:false},
    // 网络
    allies:new Set(),     // 友军 id 集合（PvE）
    alive:true, unconsc:0,
    lastShoot:0,
  };
}

/* ---------- 碰撞 ---------- */
function collide(x, y, r){
  const solids = state.world.solids;
  let nx=x, ny=y;
  for (const o of solids){
    const d=dist(nx,ny,o.x,o.y), min=r+o.r;
    if (d<min && d>0.001){
      const a=Math.atan2(ny-o.y, nx-o.x);
      nx=o.x+Math.cos(a)*min; ny=o.y+Math.sin(a)*min;
    }
  }
  return {x:clamp(nx,20,WORLD.w-20), y:clamp(ny,20,WORLD.h-20)};
}
function lineOfSight(ax,ay,bx,by){
  // 仅检查建筑（大物体），不查树
  for (const o of state.world.staticObjs){
    if (o.t===TYPES.HOUSE||o.t===TYPES.BIGHOUSE||o.t===TYPES.MILITARY||o.t===TYPES.HOSPITAL){
      if (segCircle(ax,ay,bx,by,o.x,o.y,Math.max(o.w,o.h)*0.4)) return false;
    }
  }
  return true;
}
function segCircle(x1,y1,x2,y2,cx,cy,r){
  const dx=x2-x1, dy=y2-y1, fx=x1-cx, fy=y1-cy;
  const a=dx*dx+dy*dy; if(a<1e-6) return false;
  const b=2*(fx*dx+fy*dy), c=fx*fx+fy*fy-r*r;
  let disc=b*b-4*a*c; if(disc<0) return false;
  disc=Math.sqrt(disc);
  const t1=(-b-disc)/(2*a), t2=(-b+disc)/(2*a);
  return (t1>=0&&t1<=1)||(t2>=0&&t2<=1);
}

/* ---------- 伤害 ---------- */
function damagePlayer(target, dmg, opts={}){
  if (!target.alive) return;
  const fromZombie=opts.fromZombie, heavy=opts.heavy, attacker=opts.attacker;
  // 友军免伤（PvE 组队）
  if (attacker && attacker.allies.has(target.id) && target.allies.has(attacker.id)) return;
  let real=dmg;
  if (target.helmet>0){ real*=0.85; target.helmet-=dmg*0.3; if(target.helmet<0)target.helmet=0; }
  if (target.armor>0){ real*=0.55; target.armor-=dmg*0.5; if(target.armor<0)target.armor=0; }
  target.health-=real;
  if (opts.causeBleed && Math.random()<(heavy?0.6:0.3)) target.bleed=Math.min(1,target.bleed+(heavy?0.6:0.35));
  if (heavy && Math.random()<0.4) target.fracture=true;
  if (fromZombie && Math.random()<0.45) target.infection=Math.min(1,target.infection+0.5);
  if (target.health<=12 && target.alive && target.unconsc<=0){ target.unconsc=6; }
  if (target.health<=0 && target.alive){
    target.alive=false;
    // 死亡掉落装备
    for (const wk of target.weapons){
      if (wk!=='fists') state.drops.push({id:state.nextDropId++, item:{type:'weapon',sub:wk,name:WEAPONS[wk].name,icon:'🔫'}, x:target.x+rand(-15,15), y:target.y+rand(-15,15)});
    }
    for (const it of target.inventory){
      if (Math.random()<0.6) state.drops.push({id:state.nextDropId++, item:it, x:target.x+rand(-20,20), y:target.y+rand(-20,20)});
    }
    if (attacker){ state.kills[attacker.id]=(state.kills[attacker.id]||0)+1; }
    broadcast({t:'death', victim:target.id, victimName:target.name, attacker: attacker?attacker.id:null, attackerName: attacker?attacker.name:'环境'});
  }
}

function damageZombie(z, dmg){
  z.health-=dmg; z.aware=true;
  if (z.health<=0){
    z.alive=false;
    if (Math.random()<0.35){
      state.drops.push({id:state.nextDropId++, item: pick([
        {type:'ammo',sub:'9mm',name:'9mm弹',icon:'🧨',amount:randi(2,6),ammoType:'9mm'},
        {type:'food',sub:'can',name:'罐头',icon:'🥫',heal:25,food:35},
        {type:'med',sub:'bandage',name:'绷带',icon:'🩹',heal:12,stopBleed:true},
      ]), x:z.x, y:z.y});
    }
  }
}

/* ---------- 服务器 tick：模拟 ---------- */
function tick(dt){
  // 玩家
  for (const p of state.players.values()){
    if (!p.alive){
      // 死亡玩家：5 秒后自动复活（清空装备重新开始）
      p._deadT = (p._deadT||0) + dt;
      if (p._deadT > 5){ respawnPlayer(p); }
      continue;
    }
    // 昏迷
    if (p.unconsc>0){
      p.unconsc-=dt;
      p.health=clamp(p.health+dt*1.5,0,p.maxHealth);
    }
    // 移动（基于客户端上报的输入方向）
    if (p.unconsc<=0){
      const inp=p.input;
      const stanceMul = inp.stance==='stand'?1: inp.stance==='crouch'?0.55:0.28;
      const load = (p.inventory?.length||0) + p.weapons.length;
      const loadMul = clamp(1-Math.max(0,load-20)*0.012,0.55,1);
      const fracMul = p.fracture?0.55:1;
      const sprint = inp.sprinting && inp.stance!=='prone' && p.stamina>5;
      let spd = 150 * stanceMul * loadMul * fracMul * (sprint?1.7:1);
      if (p.reloadT>0) spd*=0.75;
      if (p.food<1||p.water<1) spd*=0.6;
      if (inp.mx||inp.my){
        const l=Math.hypot(inp.mx,inp.my)||1;
        const nx=p.x+inp.mx/l*spd*dt, ny=p.y+inp.my/l*spd*dt;
        const c=collide(nx,ny,p.r); p.x=c.x; p.y=c.y;
      }
      p.angle=inp.angle;
      p.stance=inp.stance;
      if (sprint) p.stamina=clamp(p.stamina-dt*18,0,100);
      else p.stamina=clamp(p.stamina+dt*10,0,100);
      // 射击由 shoot 消息处理（事件式），这里只处理 cd
    }
    // 换弹
    if (p.reloadT>0){
      p.reloadT-=dt;
      if (p.reloadT<=0){
        const w=WEAPONS[p.current];
        if (!w.melee){
          const need=w.mag-(p.mags[p.current]||0), have=p.ammo[w.ammoType]||0;
          const take=Math.min(need,have);
          p.mags[p.current]=(p.mags[p.current]||0)+take;
          p.ammo[w.ammoType]-=take;
        }
      }
    }
    p.shootCd-=dt;
    // 生存衰减
    p.food=clamp(p.food-dt*0.55,0,100);
    p.water=clamp(p.water-dt*0.75,0,100);
    if (p.food<1||p.water<1) p.health=clamp(p.health-dt*1.5,0,p.maxHealth);
    if (p.bleed>0){ p.health-=dt*p.bleed*5; p.bleed=clamp(p.bleed-dt*0.03,0,1); }
    if (p.infection>0){
      p.maxHealth=clamp(100-p.infection*40,50,100);
      p.health-=dt*p.infection*1.2;
      p.infection=clamp(p.infection-dt*0.008,0,1);
    } else p.maxHealth=100;
    if (p.health<=0 && p.alive){ p.alive=false; broadcast({t:'death',victim:p.id,victimName:p.name,attacker:null,attackerName:'衰竭'}); }
  }

  // 丧尸 AI（围绕最近的活人玩家）
  const humans = [...state.players.values()].filter(p=>p.alive);
  for (const z of state.zombies){
    if (!z.alive) continue;
    // 找最近玩家
    let target=null, bd=1e9;
    for (const p of humans){
      const d=dist2(z.x,z.y,p.x,p.y);
      if (d<bd){ bd=d; target=p; }
    }
    if (!target){ continue; }
    const dp=Math.sqrt(bd);
    const stealth = (target.stance==='crouch'?0.4: target.stance==='prone'?0.65:0);
    let senseR=(z.type==='runner'?420:300)*(1-stealth);
    if (!z.aware && dp<senseR && lineOfSight(z.x,z.y,target.x,target.y)) z.aware=true;
    if (!z.aware && target.input.sprinting && dp<600) z.aware=true;
    z.attackCd-=dt;
    if (z.aware){
      z.angle=Math.atan2(target.y-z.y, target.x-z.x);
      // 分离
      let sx=0,sy=0;
      for (const o of state.zombies){ if(o===z||!o.alive)continue; const d2=dist2(z.x,z.y,o.x,o.y); if(d2<36*36&&d2>0.1){const d=Math.sqrt(d2);sx+=(z.x-o.x)/d;sy+=(z.y-o.y)/d;} }
      const ax=Math.cos(z.angle)+sx*0.5, ay=Math.sin(z.angle)+sy*0.5;
      const l=Math.hypot(ax,ay)||1;
      const c=collide(z.x+ax/l*z.speed*dt, z.y+ay/l*z.speed*dt, z.r);
      z.x=c.x; z.y=c.y;
      if (dp<z.r+target.r+8 && z.attackCd<=0){
        damagePlayer(target, z.dmg, {fromZombie:true, heavy:z.type==='brute'});
        z.attackCd=0.9;
      }
    } else {
      z.wanderT-=dt;
      if (z.wanderT<=0){ z.wanderA=rand(0,TAU); z.wanderT=rand(2,5); }
      const c=collide(z.x+Math.cos(z.wanderA)*12*dt, z.y+Math.sin(z.wanderA)*12*dt, z.r);
      z.x=c.x; z.y=c.y; z.angle=z.wanderA;
    }
  }
  // 清死尸 + 补充
  state.zombies = state.zombies.filter(z=>z.alive);
  if (state.zombies.length < 70) spawnZombies(10);

  // 子弹
  for (const b of state.bullets){
    const stepX=b.vx*dt, stepY=b.vy*dt;
    b.x+=stepX; b.y+=stepY; b.life-=Math.hypot(stepX,stepY);
    // 撞墙
    let hit=false;
    for (const o of state.world.solids){
      if (dist2(b.x,b.y,o.x,o.y)<(o.r*0.8)**2){ hit=true; break; }
    }
    if (hit){ b.dead=true; continue; }
    // 命中玩家
    if (b.ownerType==='player' || b.ownerType==='zombie'){
      for (const p of state.players.values()){
        if (!p.alive || p.id===b.owner) continue;
        if (dist2(b.x,b.y,p.x,p.y)<p.r*p.r){
          const attacker=state.players.get(b.owner);
          damagePlayer(p, b.dmg, {causeBleed:true, attacker});
          b.dead=true; break;
        }
      }
    }
    if (b.dead) continue;
    // 命中丧尸
    if (b.ownerType==='player'){
      for (const z of state.zombies){
        if (!z.alive) continue;
        if (dist2(b.x,b.y,z.x,z.y)<z.r*z.r){
          damageZombie(z, b.dmg);
          b.dead=true; break;
        }
      }
    }
    if (b.life<=0) b.dead=true;
  }
  state.bullets = state.bullets.filter(b=>!b.dead);

  // 时间 & 天气
  state.time += dt*30;
  if (state.time>=86400) state.time-=86400;
}

function respawnPlayer(p){
  // 重新出生，重置状态
  const side=randi(0,3);
  let x,y;
  if (side===0){x=rand(200,WORLD.w-200);y=200;}
  else if (side===1){x=WORLD.w-200;y=rand(200,WORLD.h-200);}
  else if (side===2){x=rand(200,WORLD.w-200);y=WORLD.h-200;}
  else {x=200;y=rand(200,WORLD.h-200);}
  p.x=x; p.y=y; p.health=100; p.maxHealth=100; p.food=100; p.water=100; p.stamina=100;
  p.bleed=0; p.infection=0; p.fracture=false; p.temp=36.6; p.armor=0; p.helmet=0;
  p.weapons=['fists','pistol']; p.current='pistol'; p.mags={pistol:6}; p.ammo={'9mm':24,'buck':0,'rifle':0};
  p.inventory=[{type:'food',sub:'can',name:'罐头',icon:'🥫',heal:25,food:35},{type:'med',sub:'bandage',name:'绷带',icon:'🩹',heal:12,stopBleed:true}];
  p.alive=true; p.unconsc=0; p._deadT=0; p.reloadT=0;
  send(p.id, {t:'respawn', x, y});
}

/* ---------- 广播状态快照 ---------- */
function snapshot(){
  const players=[];
  for (const p of state.players.values()){
    players.push({
      id:p.id, name:p.name, x:p.x, y:p.y, angle:p.angle, stance:p.stance,
      health:Math.ceil(p.health), maxHealth:p.maxHealth,
      food:Math.ceil(p.food), water:Math.ceil(p.water), stamina:Math.ceil(p.stamina),
      bleed:p.bleed>0, infection:p.infection>0.2, fracture:p.fracture,
      armor:p.armor, helmet:p.helmet, weapon:p.current, alive:p.alive, unconsc:p.unconsc>0,
      reloading:p.reloadT>0, reloadProg: p.reloadT>0 ? 1-p.reloadT/WEAPONS[p.current].reload : 0,
    });
  }
  const zombies = state.zombies.map(z=>({x:z.x,y:z.y,type:z.type,angle:z.angle,hp:z.health,zm:z.maxHealth,alive:z.alive}));
  const bullets = state.bullets.map(b=>({x:b.x,y:b.y,vx:b.vx,vy:b.vy,ownerType:b.ownerType,owner:b.owner}));
  const drops = state.drops.map(d=>({id:d.id,x:d.x,y:d.y,icon:d.item.icon,name:d.item.name}));
  return { t:'state', time:state.time, players, zombies, bullets, drops };
}

/* ---------- 网络 ---------- */
const clients = new Map();   // id -> ws
let nextId = 1;

function broadcast(msg){
  const data = JSON.stringify(msg);
  for (const ws of clients.values()){
    if (ws.readyState === ws.OPEN) ws.send(data);
  }
}
function send(id, msg){
  const ws = clients.get(id);
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

/* ---------- 处理客户端消息 ---------- */
function handleMessage(id, msg){
  const p = state.players.get(id);
  if (!p) return;
  switch (msg.t){
    case 'input': {
      if (!p.alive) return;
      p.input.mx = msg.mx||0; p.input.my = msg.my||0;
      p.input.angle = msg.angle||0; p.input.stance = msg.stance||'stand';
      p.input.sprinting = !!msg.sprinting;
      // 射击：客户端报 firing，服务器按武器 cd 判定（权威）
      if (msg.firing && p.shootCd<=0 && p.reloadT<=0){
        tryShoot(p);
      }
      break;
    }
    case 'reload': {
      const w=WEAPONS[p.current];
      if (!w.melee && p.reloadT<=0 && (p.mags[p.current]||0)<w.mag && (p.ammo[w.ammoType]||0)>0){
        p.reloadT=w.reload;
      }
      break;
    }
    case 'melee': {
      const w=WEAPONS[p.current];
      if (!w.melee || p.shootCd>0 || !p.alive) return;
      p.shootCd=w.cd;
      const ax=p.x+Math.cos(p.angle)*w.range*0.6, ay=p.y+Math.sin(p.angle)*w.range*0.6;
      for (const z of state.zombies){
        if (!z.alive) continue;
        if (dist2(ax,ay,z.x,z.y)<(w.range+z.r)**2*0.5) damageZombie(z,w.dmg);
      }
      for (const op of state.players.values()){
        if (!op.alive||op.id===p.id) continue;
        if (dist2(ax,ay,op.x,op.y)<(w.range+op.r)**2*0.5) damagePlayer(op,w.dmg,{attacker:p});
      }
      break;
    }
    case 'use': {  // 使用物品
      const it = p.inventory[msg.idx];
      if (!it) return;
      useItemServer(p, it, msg.idx);
      sendPlayerSelf(p);
      break;
    }
    case 'loot': { // 搜刮/拾取
      handleLoot(p, msg);
      sendPlayerSelf(p);
      break;
    }
    case 'switch': { // 切武器
      if (p.weapons.includes(msg.w)){ p.current=msg.w; p.reloadT=0; }
      sendPlayerSelf(p);
      break;
    }
    case 'team': {  // 标记/取消友军
      const tid=msg.target;
      if (p.allies.has(tid)) p.allies.delete(tid); else p.allies.add(tid);
      send(p.id, {t:'allies', list:[...p.allies]});
      break;
    }
    case 'chat': {
      const text=(msg.msg||'').slice(0,80);
      broadcast({t:'chat', from:p.name, text, sys:false});
      break;
    }
  }
}

function tryShoot(p){
  const w=WEAPONS[p.current];
  if (w.melee) return;
  const mag=p.mags[p.current]||0;
  if (mag<=0){ p.reloadT = w.reload; return; } // 空仓自动换弹
  p.mags[p.current]=mag-1;
  p.shootCd=w.cd;
  const mx=p.x+Math.cos(p.angle)*22, my=p.y+Math.sin(p.angle)*22;
  const pellets=w.pellets||1;
  for (let i=0;i<pellets;i++){
    const a=p.angle+rand(-w.spread,w.spread);
    state.bullets.push({x:mx,y:my, vx:Math.cos(a)*w.speed*60, vy:Math.sin(a)*w.speed*60, dmg:w.dmg, life:w.range, owner:p.id, ownerType:'player'});
  }
}

function useItemServer(p, it, idx){
  let used=false;
  if (it.type==='food'){ p.food=clamp(p.food+(it.food||0),0,100); if(it.heal)p.health=clamp(p.health+it.heal*0.3,0,p.maxHealth); used=true; }
  else if (it.type==='drink'){ p.water=clamp(p.water+(it.water||0),0,100); used=true; }
  else if (it.type==='med'){
    if (it.heal){ p.health=clamp(p.health+it.heal,0,p.maxHealth); used=true; }
    if (it.stopBleed && p.bleed>0){ p.bleed=0; used=true; }
    if (it.cureInfect && p.infection>0){ p.infection=0; p.maxHealth=100; used=true; }
    if (it.cureFracture && p.fracture){ p.fracture=false; used=true; }
  }
  else if (it.type==='armor'){ p.armor=35; used=true; }
  if (used) p.inventory.splice(idx,1);
}

function handleLoot(p, msg){
  if (msg.kind==='spot'){
    const sp = state.world.lootSpots.find(s=>s.id===msg.id);
    if (!sp || sp.looted) return;
    if (dist(p.x,p.y,sp.x,sp.y)>80) return;
    if (!sp.items) sp.items=rollLoot(sp.kind);
    // 一次性把整个箱子的物品发给客户端，客户端选择后逐个确认
    send(p.id, {t:'loot_open', id:sp.id, items:sp.items, title:lootTitle(sp.kind)});
  } else if (msg.kind==='take'){
    const sp = state.world.lootSpots.find(s=>s.id===msg.id);
    if (!sp || sp.looted) return;
    if (dist(p.x,p.y,sp.x,sp.y)>80) return;
    const it = sp.items[msg.idx];
    if (!it) return;
    // 武器
    if (it.type==='weapon'){
      if (!p.weapons.includes(it.sub)){ p.weapons.push(it.sub); p.mags[it.sub]=WEAPONS[it.sub].mag; }
    } else if (it.type==='ammo'){
      p.ammo[it.ammoType]=(p.ammo[it.ammoType]||0)+it.amount;
    } else {
      p.inventory.push(it);
    }
    sp.items.splice(msg.idx,1);
    if (sp.items.length===0){ sp.looted=true; }
    send(p.id, {t:'loot_update', id:sp.id, items:sp.items, looted:sp.looted});
  } else if (msg.kind==='drop'){
    const d = state.drops.find(d=>d.id===msg.id);
    if (!d) return;
    if (dist(p.x,p.y,d.x,d.y)<50){
      const it=d.item;
      if (it.type==='weapon'){ if(!p.weapons.includes(it.sub)){p.weapons.push(it.sub);p.mags[it.sub]=WEAPONS[it.sub].mag;} }
      else if (it.type==='ammo'){ p.ammo[it.ammoType]=(p.ammo[it.ammoType]||0)+it.amount; }
      else { p.inventory.push(it); }
      state.drops = state.drops.filter(x=>x.id!==msg.id);
    }
  }
}
function lootTitle(kind){
  return {house:'房屋',bighouse:'房屋',military:'军营',hospital:'医院',car:'车辆残骸',crate:'空投箱',water_source:'水源'}[kind]||'物资';
}

function sendPlayerSelf(p){
  send(p.id, {t:'self', p:{
    x:p.x,y:p.y,health:p.health,maxHealth:p.maxHealth,food:p.food,water:p.water,stamina:p.stamina,
    bleed:p.bleed,infection:p.infection,fracture:p.fracture,temp:p.temp,armor:p.armor,helmet:p.helmet,
    weapons:p.weapons,current:p.current,mags:p.mags,ammo:p.ammo,inventory:p.inventory,alive:p.alive,unconsc:p.unconsc,reloadT:p.reloadT,
  }});
}

/* ---------- HTTP 静态托管 ---------- */
const MIME = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.png':'image/png', '.ico':'image/x-icon' };
const server = http.createServer((req, res)=>{
  let urlPath = req.url.split('?')[0];
  if (urlPath==='/') urlPath='/mp.html';
  const filePath = path.join(__dirname, urlPath);
  if (!filePath.startsWith(__dirname)){ res.writeHead(403); res.end(); return; }
  fs.readFile(filePath, (err, data)=>{
    if (err){ res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, {'Content-Type': MIME[path.extname(filePath)]||'application/octet-stream'});
    res.end(data);
  });
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req)=>{
  const id = nextId++;
  clients.set(id, ws);
  // 生成玩家（名字从 URL query 读）
  let name='Survivor';
  try { const u=new URL(req.url, 'http://x'); name=u.searchParams.get('name')||'Survivor'; } catch(e){}
  const p = makePlayer(id, name);
  state.players.set(id, p);
  state.kills[id]=0;

  // 发送初始化
  send(id, {t:'init', id, world:{
    roads:state.world.roads, staticObjs:state.world.staticObjs,
    lootSpots: state.world.lootSpots.map(s=>({id:s.id,x:s.y? s.x:s.x,y:s.y,kind:s.kind,looted:s.looted}))
  }});
  sendPlayerSelf(p);
  broadcast({t:'chat', from:'SERVER', text:`${p.name} 加入了游戏`, sys:true});

  ws.on('message', raw=>{
    let msg; try { msg=JSON.parse(raw); } catch(e){ return; }
    handleMessage(id, msg);
  });
  ws.on('close', ()=>{
    clients.delete(id);
    state.players.delete(id);
    broadcast({t:'chat', from:'SERVER', text:`${p.name} 离开了游戏`, sys:true});
    broadcast({t:'leave', id});
  });
});

/* ---------- 启动 ---------- */
state.world = genWorld();
spawnZombies(70);
setInterval(()=>tick(TICK_DT/1000), TICK_DT);
setInterval(()=>broadcast(snapshot()), 100);  // 10 Hz 状态广播
server.listen(PORT, ()=>console.log(`2D DayZ 多人服务器运行中: http://localhost:${PORT}  (PORT=${PORT})`));
