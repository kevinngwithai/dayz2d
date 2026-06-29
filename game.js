/* =========================================================
   2D DayZ —— 单文件 JS 核心逻辑
   ========================================================= */
"use strict";

/* ---------- 音效（WebAudio 合成，无外部文件） ---------- */
let audioCtx = null;
function ensureAudio(){
  if (!audioCtx){ try { audioCtx = new (window.AudioContext||window.webkitAudioContext)(); } catch(e){} }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}
function tone(freq, dur, type='sine', vol=0.15, slideTo=null){
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0+dur);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0+dur);
  osc.connect(gain); gain.connect(audioCtx.destination);
  osc.start(t0); osc.stop(t0+dur);
}
function noise(dur, vol=0.2, filterFreq=800){
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  const buf = audioCtx.createBuffer(1, audioCtx.sampleRate*dur, audioCtx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i=0;i<d.length;i++) d[i] = (Math.random()*2-1) * (1 - i/d.length);
  const src = audioCtx.createBufferSource(); src.buffer = buf;
  const filt = audioCtx.createBiquadFilter(); filt.type='lowpass'; filt.frequency.value=filterFreq;
  const gain = audioCtx.createGain(); gain.gain.value = vol;
  src.connect(filt); filt.connect(gain); gain.connect(audioCtx.destination);
  src.start(t0);
}
function sfx(kind){
  if (!audioCtx) return;
  switch(kind){
    case 'shoot_pistol': noise(0.12, 0.18, 1200); tone(220, 0.08, 'square', 0.1, 90); break;
    case 'shoot_rifle':  noise(0.16, 0.22, 1500); tone(180, 0.1, 'sawtooth', 0.12, 70); break;
    case 'shoot_shotgun':noise(0.22, 0.28, 900);  tone(120, 0.14, 'square', 0.14, 50); break;
    case 'shoot_smg':    noise(0.07, 0.14, 1300); tone(260, 0.05, 'square', 0.08, 120); break;
    case 'shoot_sniper': noise(0.25, 0.3, 1800); tone(150, 0.18, 'sawtooth', 0.16, 60); break;
    case 'hit':    tone(140, 0.08, 'square', 0.12, 70); break;
    case 'hurt':   tone(200, 0.18, 'sawtooth', 0.18, 120); break;
    case 'reload': tone(400, 0.06, 'square', 0.08); setTimeout(()=>tone(300,0.05,'square',0.08),120); break;
    case 'pickup': tone(660, 0.06, 'sine', 0.12); setTimeout(()=>tone(880,0.08,'sine',0.12),70); break;
    case 'melee':  noise(0.08, 0.12, 600); break;
    case 'zombie': tone(rand(80,140), 0.3, 'sawtooth', 0.1, 50); break;
    case 'click':  tone(800, 0.03, 'square', 0.06); break;
  }
}

/* ---------- 工具函数 ---------- */
const TAU = Math.PI * 2;
const rand  = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const pick  = arr => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
const dist2 = (ax, ay, bx, by) => { const dx = ax - bx, dy = ay - by; return dx*dx + dy*dy; };
const dist  = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const lerp  = (a, b, t) => a + (b - a) * t;
const angTo = (ax, ay, bx, by) => Math.atan2(by - ay, bx - ax);
function angDiff(a, b){ let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }

/* ---------- Canvas & 输入 ---------- */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const miniC = document.getElementById('miniCanvas');
const mctx = miniC.getContext('2d');

let VW = 0, VH = 0, DPR = Math.min(window.devicePixelRatio || 1, 2);
function resize(){
  VW = window.innerWidth; VH = window.innerHeight;
  canvas.width = VW * DPR; canvas.height = VH * DPR;
  canvas.style.width = VW + 'px'; canvas.style.height = VH + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize); resize();

const keys = {};
const mouse = { x: 0, y: 0, wx: 0, wy: 0, down: false };
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['KeyW','KeyA','KeyS','KeyD','Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
canvas.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('mousedown', e => { if (e.button === 0) mouse.down = true; });
addEventListener('mouseup', e => { if (e.button === 0) mouse.down = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());

/* ---------- 世界 ---------- */
const WORLD = { w: 6000, h: 6000, grid: 60 };
const TYPES = { TREE:'tree', BUSH:'bush', ROCK:'rock', HOUSE:'house', BIGHOUSE:'bighouse',
                MILITARY:'military', HOSPITAL:'hospital', CAR:'car', BARREL:'barrel',
                TENT:'tent', WATER:'water', FIELD:'field', CRATE:'crate', FENCE:'fence',
                ROAD:'road', CAMPFIRE:'campfire', CORPSE:'corpse' };

let world = [];        // 静态物体
let lootSpots = [];    // 可搜刮点
let roads = [];        // 道路网（绘制用）
let buildings = [];    // 用于碰撞的墙体

/* 简易噪声（用 hash + 插值近似） */
function hash2(x, y){ let h = x*374761393 + y*668265263; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function valueNoise(x, y){
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf*xf*(3-2*xf), v = yf*yf*(3-2*yf);
  const a = hash2(xi, yi), b = hash2(xi+1, yi), c = hash2(xi, yi+1), d = hash2(xi+1, yi+1);
  return lerp(lerp(a,b,u), lerp(c,d,u), v);
}

/* 生成世界 */
function genWorld(){
  world.length = 0; lootSpots.length = 0; roads.length = 0; buildings.length = 0;

  // 道路：横竖主干
  roads.push({x1:0, y1:WORLD.h/2, x2:WORLD.w, y2:WORLD.h/2, w:48});
  roads.push({x1:WORLD.w/2, y1:0, x2:WORLD.w/2, y2:WORLD.h, w:48});
  roads.push({x1:0, y1:WORLD.h/2, x2:WORLD.w/2, y2:WORLD.h/2, w:48});

  // 区域中心
  const zones = [];
  const cols = 3, rows = 3, cw = WORLD.w/cols, ch = WORLD.h/rows;
  for (let i=0;i<cols;i++) for (let j=0;j<rows;j++){
    zones.push({ cx: cw*(i+0.5), cy: ch*(j+0.5), r: Math.min(cw,ch)*0.4,
                 type: 'town', military:false, hospital:false });
  }
  // 标记特殊区域
  zones[0].type = 'military'; zones[0].military = true;
  zones[4].type = 'city';     zones[4].hospital = true; // 中心大城市
  zones[8].type = 'town';
  zones[2].type = 'forest';

  // 在每个区域内放建筑
  zones.forEach(z => {
    if (z.type === 'forest'){
      // 大量树木
      const n = 320;
      for (let i=0;i<n;i++){
        const a = rand(0, TAU), r = Math.sqrt(Math.random()) * z.r * 1.3;
        const x = z.cx + Math.cos(a)*r, y = z.cy + Math.sin(a)*r;
        world.push({ type:TYPES.TREE, x, y, r: rand(14,22), seed: Math.random(), solid:true });
      }
      for (let i=0;i<60;i++){
        const x = z.cx + rand(-z.r,z.r), y = z.cy + rand(-z.r,z.r);
        world.push({ type:TYPES.BUSH, x, y, r: rand(10,16), solid:false });
      }
      return;
    }

    // 城镇/城市/军事基地
    const isCity = z.type === 'city';
    const isMil  = z.military;
    const houses = isMil ? 8 : isCity ? 26 : 14;
    let placed = 0, tries = 0;
    while (placed < houses && tries < houses * 30){
      tries++;
      const x = z.cx + rand(-z.r, z.r), y = z.cy + rand(-z.r, z.r);
      if (dist(x,y, z.cx, z.cy) > z.r) continue;
      // 避免重叠
      let ok = true;
      for (const b of buildings){ if (dist2(x,y,b.x,b.y) < (b.r+50)**2){ ok=false; break; } }
      if (!ok) continue;

      const w = isMil ? rand(140,220) : rand(70,120);
      const h = isMil ? rand(140,220) : rand(60,95);
      const rot = isCity || isMil ? pick([0, Math.PI/2]) : pick([0, Math.PI/2]);
      let type = TYPES.HOUSE;
      if (isMil) type = TYPES.MILITARY;
      if (z.hospital && placed === 0){ type = TYPES.HOSPITAL; }
      const b = { type, x, y, w: isMil ? 160 : (type===TYPES.HOSPITAL?180:w), h: isMil ? 160 : (type===TYPES.HOSPITAL?140:h), rot, r: Math.max(w,h)*0.55, solid:true };
      buildings.push(b); world.push(b); placed++;

      // 给建筑加物资点（数量取决于类型）
      let lootCount = type===TYPES.HOSPITAL ? 5 : type===TYPES.MILITARY ? 4 : isCity ? 3 : 2;
      if (Math.random()<0.3) lootCount++;
      for (let i=0;i<lootCount;i++){
        lootSpots.push({
          x: x + rand(-w/2+10, w/2-10),
          y: y + rand(-h/2+10, h/2-10),
          looted:false, kind: type, items:null
        });
      }
    }
  });

  // 全图散布：树、岩石、灌木、车辆、桶、帐篷
  for (let i=0;i<900;i++){
    const x = rand(0,WORLD.w), y = rand(0,WORLD.h);
    const n = valueNoise(x*0.004, y*0.004);
    // 避开建筑
    let near = false;
    for (const b of buildings){ if (dist2(x,y,b.x,b.y) < (b.r+60)**2){ near=true; break; } }
    if (near) continue;
    if (n > 0.55) world.push({ type:TYPES.TREE, x, y, r: rand(13,20), seed:Math.random(), solid:true });
    else if (n > 0.5 && Math.random()<0.4) world.push({ type:TYPES.BUSH, x, y, r: rand(8,14), solid:false });
    else if (Math.random()<0.06) world.push({ type:TYPES.ROCK, x, y, r: rand(14,26), solid:true });
  }

  // 损毁车辆（部分可搜刮）
  for (let i=0;i<70;i++){
    const x = rand(200,WORLD.w-200), y = rand(200,WORLD.h-200);
    let near=false;
    for (const b of buildings){ if (dist2(x,y,b.x,b.y) < (b.r+40)**2){ near=true; break; } }
    if (near) continue;
    const car = { type:TYPES.CAR, x, y, rot:rand(0,TAU), w:46, h:24, r:26, solid:true, loot:Math.random()<0.55 };
    world.push(car);
    if (car.loot) lootSpots.push({ x, y, looted:false, kind:TYPES.CAR, items:null, _car:car });
  }

  // 物资箱（地面散落，多为空投补给）
  for (let i=0;i<35;i++){
    const x = rand(300,WORLD.w-300), y = rand(300,WORLD.h-300);
    lootSpots.push({ x, y, looted:false, kind:TYPES.CRATE, items:null });
    world.push({ type:TYPES.CRATE, x, y, r:14, solid:true });
  }

  // 水源（湖）—— 单独一片
  const lake = { x: WORLD.w*0.78, y: WORLD.h*0.22, r: 380 };
  world.push({ type:TYPES.WATER, x:lake.x, y:lake.y, r:lake.r, solid:false });
  lootSpots.push({ x:lake.x, y:lake.y + lake.r*0.7, looted:false, kind:'water_source', items:null });

  // 农田点缀
  for (let i=0;i<6;i++){
    const x = rand(400,WORLD.w-400), y = rand(400,WORLD.h-400);
    let near=false;
    for (const b of buildings){ if (dist2(x,y,b.x,b.y) < 300*300){ near=true; break; } }
    if (near) continue;
    lootSpots.push({ x, y, looted:false, kind:'farm', items:null });
    world.push({ type:TYPES.FIELD, x, y, r:90, solid:false });
  }

  // 篝火/营地
  for (let i=0;i<14;i++){
    const x = rand(200,WORLD.w-200), y = rand(200,WORLD.h-200);
    world.push({ type:TYPES.CAMPFIRE, x, y, r:10, solid:false });
  }
}

/* ---------- 物品定义 ---------- */
const WEAPONS = {
  fists:   { name:'拳头',     dmg:8,  range:42,  cd:0.42, melee:true,  auto:true,  ammoType:null, spread:0, dur:Infinity, durPer:0 },
  knife:   { name:'小刀',     dmg:22, range:48,  cd:0.32, melee:true,  auto:true,  ammoType:null, spread:0, dur:60, durPer:1 },
  bat:     { name:'球棒',     dmg:30, range:54,  cd:0.55, melee:true,  auto:false, ammoType:null, spread:0, dur:45, durPer:1 },
  pistol:  { name:'手枪',     dmg:26, cd:0.28, auto:false, range:520, spread:0.045, mag:12, ammoType:'9mm', reload:1.1, speed:14, recoil:0.045, dur:240, durPer:1 },
  smg:     { name:'冲锋枪',   dmg:18, cd:0.075, auto:true,  range:480, spread:0.07, mag:30, ammoType:'9mm', reload:1.7, speed:15, recoil:0.05, dur:300, durPer:1 },
  shotgun: { name:'霰弹枪',   dmg:14, cd:0.85, auto:false, range:340, spread:0.16, mag:6, ammoType:'buck', reload:2.0, speed:13, pellets:7, recoil:0.09, dur:180, durPer:1 },
  rifle:   { name:'步枪',     dmg:48, cd:0.16, auto:false, range:780, spread:0.012,mag:10, ammoType:'rifle', reload:2.2, speed:22, recoil:0.07, dur:320, durPer:1 },
  sniper:  { name:'狙击枪',   dmg:115,cd:1.25, auto:false, range:1200,spread:0.002,mag:5, ammoType:'rifle', reload:2.8, speed:30, recoil:0.12, scope:true, dur:200, durPer:1 },
};
const AMMO_TYPES = { '9mm':'9mm 子弹', 'buck':'霰弹', 'rifle':'步枪弹' };

// 衣物/护甲（影响负重与防护）
const ARMORS = {
  tshirt: { name:'T恤',   icon:'👕', armor:0,  load:1, warm:0 },
  jacket: { name:'夹克',  icon:'🧥', armor:8,  load:2, warm:15 },
  vest:   { name:'战术背心', icon:'🦺', armor:35, load:4, warm:8 },
  helmet: { name:'头盔',  icon:'⛑️', armor:18, load:2, warm:5, head:true },
};

// 异常状态定义（红色警告图标）
const STATUS_DEFS = {
  bleeding: { icon:'🩸', name:'出血', tip:'持续掉血·需绷带' },
  fracture: { icon:'🦴', name:'骨折', tip:'移动减速·需夹板/吗啡' },
  infection:{ icon:'☣️', name:'感染', tip:'掉血上限+视线模糊·需抗生素' },
  sickness: { icon:'🤢', name:'疾病', tip:'呕吐掉水·需吃药休息' },
  cold:     { icon:'❄️', name:'失温', tip:'体温过低·靠近火堆' },
  hot:      { icon:'🥵', name:'中暑', tip:'体温过高·找阴凉' },
  hungry:   { icon:'🍖', name:'饥饿', tip:'需要进食' },
  thirsty:  { icon:'👄', name:'脱水', tip:'需要饮水' },
  unconsc:  { icon:'😵', name:'昏迷', tip:'失去意识·自动恢复中' },
};

// 物品池：按建筑类型生成
function rollLoot(kind){
  const pool = [];
  const add = (item, w) => { for (let i=0;i<w;i++) pool.push(item); };

  // 通用基础
  add({type:'food',  sub:'can',     name:'罐头',     icon:'🥫', heal:25, food:35}, 5);
  add({type:'food',  sub:'choco',   name:'巧克力',   icon:'🍫', heal:8,  food:18}, 4);
  add({type:'food',  sub:'rice',    name:'大米',     icon:'🍚', food:50}, 3);
  add({type:'drink', sub:'soda',    name:'汽水',     icon:'🥤', water:28, food:6}, 5);
  add({type:'drink', sub:'water',   name:'瓶装水',   icon:'💧', water:45}, 4);
  add({type:'med',   sub:'bandage', name:'绷带',     icon:'🩹', heal:12, stopBleed:true}, 4);
  add({type:'med',   sub:'pill',    name:'止痛药',   icon:'💊', heal:30}, 2);
  add({type:'med',   sub:'kit',     name:'医疗包',   icon:'🧰', heal:65, stopBleed:true}, 1);
  add({type:'med',   sub:'antibio', name:'抗生素',   icon:'💊', cureInfect:true}, 1);
  add({type:'med',   sub:'splint',  name:'夹板',     icon:'🩼', cureFracture:true}, 1);
  add({type:'med',   sub:'morphine',name:'吗啡针',   icon:'💉', cureFracture:true, heal:15}, 1);
  add({type:'med',   sub:'bloodbag',name:'血袋',     icon:'🩸', heal:80}, 1);
  add({type:'armor', sub:'tshirt',  name:'T恤',      icon:'👕'}, 2);

  switch (kind){
    case TYPES.MILITARY:
      add({type:'weapon', sub:'rifle',  name:'步枪',   icon:'🔫'}, 4);
      add({type:'weapon', sub:'sniper', name:'狙击枪', icon:'🎯'}, 1);
      add({type:'weapon', sub:'smg',    name:'冲锋枪', icon:'🔫'}, 3);
      add({type:'ammo',   sub:'rifle',  name:'步枪弹', icon:'🧨', amount:()=>randi(8,20), ammoType:'rifle'}, 5);
      add({type:'ammo',   sub:'9mm',    name:'9mm弹',  icon:'🧨', amount:()=>randi(12,30), ammoType:'9mm'}, 4);
      add({type:'armor',  sub:'vest',   name:'战术背心', icon:'🦺'}, 3);
      add({type:'armor',  sub:'helmet', name:'头盔',  icon:'⛑️'}, 2);
      add({type:'weapon', sub:'knife',  name:'小刀',   icon:'🔪'}, 3);
      add({type:'med',    sub:'morphine',name:'吗啡针',icon:'💉', cureFracture:true, heal:15}, 2);
      add({type:'med',    sub:'bloodbag',name:'血袋', icon:'🩸', heal:80}, 1);
      break;
    case TYPES.HOSPITAL:
      add({type:'med', sub:'bandage', name:'绷带', icon:'🩹', heal:12, stopBleed:true}, 8);
      add({type:'med', sub:'kit',     name:'医疗包',icon:'🧰', heal:65, stopBleed:true}, 6);
      add({type:'med', sub:'pill',    name:'止痛药',icon:'💊', heal:30}, 5);
      add({type:'med', sub:'antibio', name:'抗生素',icon:'💊', cureInfect:true}, 6);
      add({type:'med', sub:'splint',  name:'夹板',  icon:'🩼', cureFracture:true}, 4);
      add({type:'med', sub:'morphine',name:'吗啡针',icon:'💉', cureFracture:true, heal:15}, 3);
      add({type:'med', sub:'bloodbag',name:'血袋', icon:'🩸', heal:80}, 2);
      break;
    case TYPES.HOUSE:
    case TYPES.BIGHOUSE:
      add({type:'weapon', sub:'bat',    name:'球棒',  icon:'🏏'}, 3);
      add({type:'weapon', sub:'pistol', name:'手枪',  icon:'🔫'}, 2);
      add({type:'ammo',   sub:'9mm',    name:'9mm弹', icon:'🧨', amount:()=>randi(6,16), ammoType:'9mm'}, 3);
      add({type:'drink', sub:'water',   name:'瓶装水',icon:'💧', water:45}, 3);
      add({type:'armor', sub:'jacket',  name:'夹克',  icon:'🧥'}, 2);
      break;
    case TYPES.CAR:
      // 车里大多是垃圾，少量弹药/工具
      add({type:'ammo',  sub:'9mm',  name:'9mm弹', icon:'🧨', amount:()=>randi(3,8), ammoType:'9mm'}, 2);
      add({type:'food',  sub:'can',  name:'罐头',  icon:'🥫', heal:25, food:35}, 2);
      add({type:'med',   sub:'bandage', name:'绷带',icon:'🩹', heal:12, stopBleed:true}, 1);
      // 空的
      add(null, 3);
      break;
    case 'farm':
      add({type:'food',  sub:'can',  name:'罐头',  icon:'🥫', heal:25, food:35}, 4);
      add({type:'food',  sub:'rice', name:'大米',  icon:'🍚', food:50}, 3);
      add({type:'weapon',sub:'bat',  name:'球棒',  icon:'🏏'}, 2);
      break;
    case TYPES.CRATE:
      // 空投箱：高级
      add({type:'weapon', sub:'rifle',  name:'步枪',  icon:'🔫'}, 3);
      add({type:'weapon', sub:'sniper', name:'狙击枪',icon:'🎯'}, 2);
      add({type:'weapon', sub:'shotgun',name:'霰弹枪',icon:'🔫'}, 2);
      add({type:'ammo',   sub:'rifle',  name:'步枪弹',icon:'🧨', amount:()=>randi(10,25), ammoType:'rifle'}, 4);
      add({type:'ammo',   sub:'buck',   name:'霰弹', icon:'🧨', amount:()=>randi(6,14), ammoType:'buck'}, 3);
      add({type:'armor',  sub:'vest',   name:'战术背心',icon:'🦺'}, 2);
      add({type:'armor',  sub:'helmet', name:'头盔', icon:'⛑️'}, 2);
      add({type:'med',    sub:'kit',    name:'医疗包',icon:'🧰', heal:65, stopBleed:true}, 3);
      add({type:'med',    sub:'antibio',name:'抗生素',icon:'💊', cureInfect:true}, 3);
      add({type:'med',    sub:'bloodbag',name:'血袋',icon:'🩸', heal:80}, 2);
      break;
    case 'water_source':
      return [{type:'drink', sub:'water', name:'瓶装水', icon:'💧', water:60}];
  }
  // 抽 2~4 件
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

/* ---------- 游戏状态 ---------- */
const game = {
  state: 'menu',   // menu | playing | dead
  time: 6 * 3600,  // 秒，从 06:00 开始
  kills: 0,
  survived: 0,
  cam: { x: WORLD.w/2, y: WORLD.h/2 },
  bullets: [],
  particles: [],
  damageNums: [],
  drops: [],         // 地面掉落物
  corpses: [],       // 玩家尸体（死亡地点）
  shotsFired: 0,
  bloodScreen: 0,
  rainDrops: [],     // 雨粒子
};

/* ---------- 天气系统 ---------- */
const weather = {
  type: 'clear',     // clear | cloudy | rain | fog
  timer: 0,
  nextChange: 120,   // 每隔约 2 分钟切换
  intensity: 0,      // 雨/雾强度 0~1
  fog: 0,            // 雾强度
};
function updateWeather(dt){
  weather.timer += dt;
  if (weather.timer >= weather.nextChange){
    weather.timer = 0;
    weather.nextChange = rand(90, 180);
    // 随机切换天气：晴偏多
    const r = Math.random();
    const old = weather.type;
    if (r < 0.45) weather.type = 'clear';
    else if (r < 0.7) weather.type = 'cloudy';
    else if (r < 0.9) weather.type = 'rain';
    else weather.type = 'fog';
    if (weather.type !== old) notify('天气变化：' + weatherName());
  }
  // 强度平滑
  const target = (weather.type==='rain') ? 1 : (weather.type==='fog' ? 0.7 : (weather.type==='cloudy'?0.3:0));
  if (weather.type === 'fog') { weather.fog = lerp(weather.fog, target, dt*0.3); weather.intensity = lerp(weather.intensity, 0, dt); }
  else { weather.intensity = lerp(weather.intensity, target, dt*0.3); weather.fog = lerp(weather.fog, 0, dt*0.5); }
  // 雨粒子
  if (weather.intensity > 0.1){
    const need = Math.floor(weather.intensity * 120);
    while (game.rainDrops.length < need){
      game.rainDrops.push({ x: rand(-100, VW+100), y: rand(-100, VH), v: rand(700, 1000), len: rand(10,18) });
    }
  }
  for (const d of game.rainDrops){
    d.y += d.v * dt; d.x += d.v * 0.15 * dt;
    if (d.y > VH+20){ d.y = -20; d.x = rand(-100, VW+100); }
  }
  if (weather.intensity < 0.1) game.rainDrops.length = 0;
}
function weatherName(){
  return { clear:'晴', cloudy:'多云', rain:'下雨 🌧', fog:'大雾 🌫' }[weather.type] || '晴';
}
function isRaining(){ return weather.type === 'rain' && weather.intensity > 0.3; }

/* ---------- 玩家 ---------- */
const player = {
  x: WORLD.w/2, y: WORLD.h/2 + 80,
  r: 14, speed: 150,
  health: 100, maxHealth: 100,
  food: 100, water: 100, stamina: 100,
  blood: 5000, maxBlood: 5000,   // 血量(原版用血量而非百分比) —— 这里 health 仍为主显示
  // 异常状态
  bleed: 0,        // 出血强度 0~1
  infection: 0,    // 感染度 0~1
  fracture: false, // 骨折
  sickness: 0,     // 疾病 0~1
  unconsc: 0,      // 昏迷时间
  // 体温
  temp: 36.6,      // 摄氏度
  // 姿态
  stance: 'stand', // stand | crouch | prone
  // 装备
  armor: 0,        // 当前护甲值(身上)
  armorItem: null, // 穿着的护甲物品
  helmet: 0,
  // 背包
  inventory: [],   // 物品
  maxSlots: 64,
  ammo: { '9mm':0, 'buck':0, 'rifle':0 },
  weapons: ['fists'],       // 拥有的武器 keys
  current: 'fists',
  mags: {},                 // 每把枪当前弹匣
  weaponDur: {},            // 每把武器当前耐久
  reloadT: 0,
  shootCd: 0,
  alive: true,
  sprinting: false,
  // 视觉/反馈
  shakeT: 0, shakeMag: 0,
  bloodScreen: 0,
  // 时机
  lastDmgT: 0,
};

function resetPlayer(){
  player.x = WORLD.w/2; player.y = WORLD.h/2 + 80;
  player.health = 100; player.maxHealth = 100;
  player.food = 100; player.water = 100; player.stamina = 100;
  player.bleed = 0; player.infection = 0; player.fracture = false; player.sickness = 0; player.unconsc = 0;
  player.temp = 36.6; player.stance = 'stand';
  player.armor = 0; player.armorItem = null; player.helmet = 0;
  player.inventory = []; player.ammo = {'9mm':0,'buck':0,'rifle':0};
  player.weapons = ['fists']; player.current = 'fists'; player.mags = {}; player.weaponDur = {};
  player.reloadT = 0; player.shootCd = 0; player.alive = true; player.sprinting = false;
  player.shakeT = 0; player.shakeMag = 0; player.bloodScreen = 0; player.lastDmgT = 0;
  player.angle = 0;
}

/* 状态：返回当前激活的异常状态列表（用于 HUD 图标 + 医疗对症） */
function activeStatuses(){
  const out = [];
  if (player.bleed > 0)      out.push('bleeding');
  if (player.fracture)       out.push('fracture');
  if (player.infection > 0.1)out.push('infection');
  if (player.sickness > 0.1) out.push('sickness');
  if (player.temp < 35)      out.push('cold');
  if (player.temp > 38.5)    out.push('hot');
  if (player.food < 20)      out.push('hungry');
  if (player.water < 20)     out.push('thirsty');
  if (player.unconsc > 0)    out.push('unconsc');
  return out;
}

function giveStarter(){
  player.weapons = ['fists','pistol'];
  player.current = 'pistol';
  player.mags.pistol = 6;
  player.weaponDur.pistol = WEAPONS.pistol.dur;
  player.ammo['9mm'] = 24;
  player.inventory.push({type:'food', sub:'can', name:'罐头', icon:'🥫', heal:25, food:35});
  player.inventory.push({type:'med', sub:'bandage', name:'绷带', icon:'🩹', heal:12, stopBleed:true});
  player.inventory.push({type:'med', sub:'antibio', name:'抗生素', icon:'💊', cureInfect:true});
}

/* ---------- 敌人 ---------- */
let zombies = [];
let bandits = [];

function spawnZombies(){
  zombies = [];
  const total = 90;
  for (let i=0;i<total;i++){
    // 在玩家附近 400~1400 半径生成
    const a = rand(0, TAU);
    const r = rand(500, 1800);
    let x = player.x + Math.cos(a)*r;
    let y = player.y + Math.sin(a)*r;
    x = clamp(x, 80, WORLD.w-80); y = clamp(y, 80, WORLD.h-80);
    const type = Math.random();
    let z = {
      x, y, r:13, vx:0, vy:0,
      type: type<0.7?'walker':(type<0.9?'runner':'brute'),
      health: type<0.7?55:(type<0.9?35:140),
      maxHealth: type<0.7?55:(type<0.9?35:140),
      speed: type<0.7?rand(38,55):(type<0.9?rand(80,108):rand(28,40)),
      dmg: type<0.7?9:(type<0.9?6:22),
      angle:0, attackCd:0, alive:true, anim:rand(0,TAU),
      aware:false, wanderA:rand(0,TAU), wanderT:0,
    };
    zombies.push(z);
  }
}

function spawnBandits(){
  bandits = [];
  const total = 6;
  for (let i=0;i<total;i++){
    const a = rand(0, TAU), r = rand(700, 2000);
    let x = clamp(player.x + Math.cos(a)*r, 100, WORLD.w-100);
    let y = clamp(player.y + Math.sin(a)*r, 100, WORLD.h-100);
    const wKey = pick(['pistol','smg','rifle','shotgun']);
    bandits.push({
      x, y, r:13, vx:0, vy:0, health:90, maxHealth:90, armor: rand(0,1)<0.4?25:0,
      angle:0, weapon: wKey, mag: WEAPONS[wKey].mag, reloadT:0, shootCd:rand(0,1),
      state:'wander', target:null, tx:x, ty:y, repathT:0, alive:true, anim:rand(0,TAU),
      speed: rand(85,105), aggression:rand(0.6,1), awareOf:null, awareT:0, strafe:rand(0,TAU),
      name: pick(['Survivor','Hunter','Bandit','Raider','Scavenger','Marauder']),
    });
  }
}

/* ---------- 消息提示 ---------- */
const notifyEl = document.getElementById('notify');
let notifyQueue = [];
function notify(msg, dur=2.2){
  const line = document.createElement('div');
  line.className = 'line'; line.textContent = msg;
  notifyEl.appendChild(line);
  setTimeout(()=>{ line.style.transition='opacity .4s'; line.style.opacity='0';
    setTimeout(()=>line.remove(), 400); }, dur*1000);
}

/* ---------- 碰撞 ---------- */
function collideCircle(x, y, r){
  // 返回修正后的位置（基于墙体 & 树木）
  // 简化：检查附近固体
  const near = getNearbySolids(x, y, r+40);
  let nx = x, ny = y;
  for (const o of near){
    const d = dist(nx, ny, o.x, o.y);
    const min = r + o.r;
    if (d < min && d > 0.001){
      const ang = angTo(o.x, o.y, nx, ny);
      nx = o.x + Math.cos(ang)*min;
      ny = o.y + Math.sin(ang)*min;
    }
  }
  return { x:nx, y:ny };
}
const solidCache = []; // 不预生成，每帧用空间查询
function getNearbySolids(x, y, range){
  const out = [];
  const r2 = range*range;
  for (const o of world){
    if (!o.solid) continue;
    if ((o.x-x)**2 + (o.y-y)**2 < r2 + (o.r||0)**2) out.push(o);
  }
  return out;
}

/* 视线检测：A 与 B 之间是否有固体墙阻挡（不含小树） */
function lineOfSight(ax, ay, bx, by){
  for (const o of buildings){
    if (segCircle(ax,ay,bx,by, o.x,o.y, o.r*0.7)) return false;
  }
  return true;
}
function segCircle(x1,y1,x2,y2,cx,cy,r){
  const dx = x2-x1, dy = y2-y1;
  const fx = x1-cx, fy = y1-cy;
  const a = dx*dx+dy*dy;
  const b = 2*(fx*dx+fy*dy);
  const c = fx*fx+fy*fy - r*r;
  let disc = b*b - 4*a*c;
  if (disc < 0 || a < 1e-6) return false;
  disc = Math.sqrt(disc);
  const t1 = (-b-disc)/(2*a), t2 = (-b+disc)/(2*a);
  return (t1>=0&&t1<=1)||(t2>=0&&t2<=1);
}

/* ---------- 子弹 ---------- */
function fireBullet(x, y, ang, weapon, owner){
  const w = weapon;
  if (w.pellets){
    for (let i=0;i<w.pellets;i++){
      const a = ang + rand(-w.spread, w.spread);
      game.bullets.push({ x, y, vx:Math.cos(a)*w.speed*60, vy:Math.sin(a)*w.speed*60, dmg:w.dmg, life:w.range, owner, t:0 });
    }
  } else {
    const a = ang + rand(-w.spread, w.spread);
    game.bullets.push({ x, y, vx:Math.cos(a)*w.speed*60, vy:Math.sin(a)*w.speed*60, dmg:w.dmg, life:w.range, owner, t:0 });
  }
}

/* ---------- 粒子 ---------- */
function spawnBlood(x, y, ang, amount=8){
  for (let i=0;i<amount;i++){
    const a = ang + rand(-0.6,0.6);
    game.particles.push({ x, y, vx:Math.cos(a)*rand(40,180), vy:Math.sin(a)*rand(40,180), life:rand(0.3,0.7), max:0.7, c:'#9a1414', r:rand(1.5,3.5) });
  }
}
function spawnSpark(x, y, ang){
  for (let i=0;i<5;i++){
    const a = ang + Math.PI + rand(-0.7,0.7);
    game.particles.push({ x, y, vx:Math.cos(a)*rand(60,200), vy:Math.sin(a)*rand(60,200), life:rand(0.15,0.35), max:0.35, c:'#ffb74a', r:rand(1,2.5) });
  }
}
function spawnMuzzle(x, y, ang){
  for (let i=0;i<3;i++){
    const a = ang + rand(-0.25,0.25);
    game.particles.push({ x, y, vx:Math.cos(a)*rand(120,260), vy:Math.sin(a)*rand(120,260), life:rand(0.06,0.12), max:0.12, c:'#ffd86a', r:rand(2,4) });
  }
}
function addDmgNum(x, y, val, col='#fff'){
  game.damageNums.push({ x:x+rand(-6,6), y, val, col, life:0.8, t:0 });
}

/* ---------- 掉落物 ---------- */
function dropItem(item, x, y){
  game.drops.push({ item, x:x+rand(-8,8), y:y+rand(-8,8), r:10, bob:rand(0,TAU) });
}

/* ---------- 武器栏 UI ---------- */
const weaponBarEl = document.getElementById('weaponBar');
function refreshWeaponBar(){
  weaponBarEl.innerHTML = '';
  player.weapons.forEach((wk, i) => {
    const w = WEAPONS[wk];
    const slot = document.createElement('div');
    slot.className = 'slot' + (player.current===wk?' active':'');
    let ammoTxt = '∞';
    let durTxt = '';
    if (!w.melee){
      const mag = player.mags[wk] ?? 0;
      const total = player.ammo[w.ammoType] ?? 0;
      ammoTxt = `${mag}/${total}`;
      const dur = player.weaponDur[wk];
      if (dur !== undefined && isFinite(w.dur)){
        const pct = Math.round(dur/w.dur*100);
        durTxt = pct < 25 ? '🔴' : (pct < 50 ? '🟡' : '');
      }
    }
    slot.innerHTML = `<span class="num">${i+1}</span><span class="ico">${w.melee?'✊':'🔫'}</span><span class="ammo">${ammoTxt}${durTxt}</span>`;
    slot.title = w.name + (durTxt? ' (耐久低)':'');
    slot.onclick = () => switchWeapon(wk);
    weaponBarEl.appendChild(slot);
  });
}
function switchWeapon(wk){
  if (!player.weapons.includes(wk)) return;
  if (player.current === wk) return;
  player.current = wk;
  player.reloadT = 0;
  refreshWeaponBar();
}

/* ---------- 进食/医疗 ---------- */
function useItem(item){
  if (item.type === 'food'){
    player.food = clamp(player.food + (item.food||0), 0, 100);
    if (item.heal) player.health = clamp(player.health + item.heal*0.3, 0, player.maxHealth);
    notify(`吃了 ${item.name}  +${item.food||0} 能量`);
    sfx('pickup');
    return true;
  }
  if (item.type === 'drink'){
    player.water = clamp(player.water + (item.water||0), 0, 100);
    if (item.food) player.food = clamp(player.food + item.food, 0, 100);
    notify(`喝了 ${item.name}  +${item.water} 水分`);
    sfx('pickup');
    return true;
  }
  if (item.type === 'med'){
    let used = false;
    // 止痛/回血
    if (item.heal){ player.health = clamp(player.health + item.heal, 0, player.maxHealth); used = true; }
    // 止血
    if (item.stopBleed && player.bleed > 0){ player.bleed = 0; used = true; notify(`止血成功`); }
    // 治感染
    if (item.cureInfect && player.infection > 0){ player.infection = 0; player.maxHealth = 100; used = true; notify(`感染已治愈`); }
    // 治骨折
    if (item.cureFracture && player.fracture){ player.fracture = false; used = true; notify(`骨折已处理`); }
    if (used){ notify(`使用了 ${item.name}`); sfx('pickup'); }
    else { notify(`${item.name} 暂时不需要，已取消`); return false; }
    return true;
  }
  if (item.type === 'armor'){
    const a = ARMORS[item.sub];
    if (!a){ return false; }
    if (a.head){
      // 头盔
      if (player.helmet > 0){ notify('已装备头盔'); return false; }
      player.helmet = a.armor;
      notify(`装备了 ${a.name}  +${a.armor} 头部防护`);
    } else {
      // 身体护甲：把旧的丢回背包
      if (player.armorItem){
        player.inventory.push(player.armorItem);
        notify(`卸下 ${ARMORS[player.armorItem.sub].name}`);
      }
      player.armorItem = item;
      player.armor = a.armor;
      notify(`装备了 ${a.name}  +${a.armor} 护甲`);
    }
    sfx('pickup');
    return true;
  }
  return false;
}

/* ---------- 拾取面板 ---------- */
const lootPanel = document.getElementById('lootPanel');
const lootListEl = document.getElementById('lootList');
const lootTitleEl = document.getElementById('lootTitle');
let currentLoot = null;
function openLoot(spot){
  currentLoot = spot;
  if (!spot.items) spot.items = rollLoot(spot.kind);
  const titleMap = { house:'房屋', bighouse:'房屋', military:'军营', hospital:'医院', car:'车辆残骸', crate:'空投箱', farm:'农场', water_source:'水源' };
  lootTitleEl.textContent = `📦 ${titleMap[spot.kind]||'物资'} （剩余 ${spot.items.length}）`;
  lootListEl.innerHTML = '';
  if (spot.items.length === 0){
    lootListEl.innerHTML = '<div style="padding:30px;text-align:center;color:#777;">空空如也…</div>';
  }
  spot.items.forEach((it, idx) => {
    if (!it){ spot.items.splice(idx,1); return; }
    const row = document.createElement('div');
    row.className = 'loot-item';
    let extra = '';
    if (it.type==='weapon') extra = `${WEAPONS[it.sub].name}`;
    else if (it.type==='ammo') extra = `×${it.amount} ${AMMO_TYPES[it.ammoType]||''}`;
    else if (it.type==='med') extra = `+${it.heal} HP`;
    else if (it.type==='food') extra = `+${it.food||0} 食物`;
    else if (it.type==='drink') extra = `+${it.water} 饮水`;
    row.innerHTML = `<div class="li-ico">${it.icon||'❓'}</div>
      <div class="li-name">${it.name}<small>${extra}</small></div>
      <div class="li-btn">拾取</div>`;
    row.onclick = () => {
      takeLoot(spot, idx);
    };
    lootListEl.appendChild(row);
  });
  lootPanel.style.display = 'block';
}
function closeLoot(){
  lootPanel.style.display = 'none';
  currentLoot = null;
}
document.getElementById('lootClose').onclick = closeLoot;

function takeLoot(spot, idx){
  const it = spot.items[idx];
  if (!it) return;
  // 武器：加入武器栏
  if (it.type === 'weapon'){
    if (player.weapons.includes(it.sub)){
      notify(`${WEAPONS[it.sub].name} 已拥有`);
      return;
    }
    player.weapons.push(it.sub);
    player.mags[it.sub] = WEAPONS[it.sub].mag;
    // 初始化耐久（拾取时随机磨损）
    player.weaponDur[it.sub] = isFinite(WEAPONS[it.sub].dur) ? Math.round(WEAPONS[it.sub].dur * rand(0.5, 1)) : Infinity;
    notify(`拾取了 ${WEAPONS[it.sub].name}`);
    spot.items.splice(idx,1);
    sfx('pickup');
    refreshWeaponBar();
  }
  else if (it.type === 'ammo'){
    player.ammo[it.ammoType] = (player.ammo[it.ammoType]||0) + it.amount;
    notify(`+${it.amount} ${AMMO_TYPES[it.ammoType]||''}`);
    spot.items.splice(idx,1);
    sfx('pickup');
    refreshWeaponBar();
  }
  else {
    player.inventory.push(it);
    notify(`拾取了 ${it.name}`);
    spot.items.splice(idx,1);
    sfx('pickup');
  }
  // 拿空了就关闭并标记
  if (spot.items.length === 0){
    spot.looted = true;
    // 车辆/箱子外观变化
    if (spot._car) spot._car.loot = false;
    closeLoot();
  } else {
    openLoot(spot);
  }
}

/* ---------- 按键处理 ---------- */
addEventListener('keydown', e => {
  if (game.state !== 'playing') return;
  if (e.code === 'KeyE'){
    // 搜刮附近
    const sp = nearestLootSpot();
    if (sp){ openLoot(sp); }
    else { // 拾取地面掉落
      const d = nearestDrop();
      if (d){ pickupDrop(d); }
    }
  }
  else if (e.code === 'Escape'){ closeLoot(); closeInv(); }
  else if (e.code === 'KeyF'){ consumeFirst(); }
  else if (e.code === 'KeyH'){ toggleInv(); }
  else if (e.code === 'KeyR'){ startReload(); }
  else if (e.code === 'KeyV'){ meleeSwing(); }
  else if (e.code === 'KeyC'){ toggleStance('crouch'); }
  else if (e.code === 'KeyZ'){ toggleStance('prone'); }
  else if (e.code === 'KeyX'){ toggleStance('stand'); }
  else if (e.code === 'Digit1' && player.weapons[0]) switchWeapon(player.weapons[0]);
  else if (e.code === 'Digit2' && player.weapons[1]) switchWeapon(player.weapons[1]);
  else if (e.code === 'Digit3' && player.weapons[2]) switchWeapon(player.weapons[2]);
  else if (e.code === 'Digit4' && player.weapons[3]) switchWeapon(player.weapons[3]);
  else if (e.code === 'Digit5' && player.weapons[4]) switchWeapon(player.weapons[4]);
});

/* 姿态切换 */
function toggleStance(s){
  if (player.unconsc > 0) return;
  player.stance = (player.stance === s) ? 'stand' : s;
  const name = { stand:'站立', crouch:'蹲伏', prone:'匍匐' }[player.stance];
  notify('姿态：' + name);
}

/* ---------- 背包面板 ---------- */
const invPanel = document.getElementById('invPanel');
const invGrid = document.getElementById('invGrid');
const invSlots = document.getElementById('invSlots');
function toggleInv(){
  if (invPanel.style.display === 'block') closeInv();
  else openInv();
}
function openInv(){
  refreshInv();
  invPanel.style.display = 'block';
}
function closeInv(){ invPanel.style.display = 'none'; }
document.getElementById('invClose').onclick = closeInv;

function refreshInv(){
  invSlots.textContent = `${player.inventory.length}/${player.maxSlots}`;
  invGrid.innerHTML = '';
  player.inventory.forEach((it, idx) => {
    const cell = document.createElement('div');
    cell.className = 'inv-cell';
    cell.title = it.name;
    let extra = '';
    if (it.type === 'ammo') extra = `<span class="cnt">${it.amount}</span>`;
    cell.innerHTML = `${it.icon||'❓'}${extra}`;
    cell.onclick = () => {
      if (useItem(it)){ player.inventory.splice(idx,1); refreshInv(); }
    };
    invGrid.appendChild(cell);
  });
  // 空格
  for (let i = player.inventory.length; i < 16; i++){
    const cell = document.createElement('div');
    cell.className = 'inv-cell';
    cell.style.opacity = '0.3';
    invGrid.appendChild(cell);
  }
}

function nearestLootSpot(){
  let best = null, bd = 70*70;
  for (const s of lootSpots){
    if (s.looted) continue;
    const d = dist2(player.x, player.y, s.x, s.y);
    if (d < bd){ bd = d; best = s; }
  }
  return best;
}
function nearestDrop(){
  let best = null, bd = 45*45;
  for (const d of game.drops){
    const dd = dist2(player.x, player.y, d.x, d.y);
    if (dd < bd){ bd = dd; best = d; }
  }
  return best;
}
function pickupDrop(d){
  const it = d.item;
  if (it.type === 'weapon'){
    if (!player.weapons.includes(it.sub)){
      player.weapons.push(it.sub);
      player.mags[it.sub] = WEAPONS[it.sub].mag;
      player.weaponDur[it.sub] = isFinite(WEAPONS[it.sub].dur) ? Math.round(WEAPONS[it.sub].dur * rand(0.4, 0.9)) : Infinity;
      notify(`拾取了 ${WEAPONS[it.sub].name}`);
      refreshWeaponBar();
    } else notify(`${WEAPONS[it.sub].name} 已拥有`);
  } else if (it.type === 'ammo'){
    player.ammo[it.ammoType] += it.amount;
    notify(`+${it.amount} ${AMMO_TYPES[it.ammoType]||''}`);
    refreshWeaponBar();
  } else {
    player.inventory.push(it);
    notify(`拾取了 ${it.name}`);
  }
  game.drops.splice(game.drops.indexOf(d), 1);
}
function consumeFirst(){
  // 智能对症下药：按当前最严重状态找对应医疗品
  const find = pred => player.inventory.findIndex(pred);
  let idx = -1;
  // 1. 出血 → 绷带/医疗包
  if (player.bleed > 0){
    idx = find(i => i.type==='med' && i.stopBleed);
    if (idx>=0){ if (useItem(player.inventory[idx])) player.inventory.splice(idx,1); refreshInv(); return; }
  }
  // 2. 感染 → 抗生素
  if (player.infection > 0.1){
    idx = find(i => i.type==='med' && i.cureInfect);
    if (idx>=0){ if (useItem(player.inventory[idx])) player.inventory.splice(idx,1); refreshInv(); return; }
  }
  // 3. 骨折 → 夹板/吗啡
  if (player.fracture){
    idx = find(i => i.type==='med' && i.cureFracture);
    if (idx>=0){ if (useItem(player.inventory[idx])) player.inventory.splice(idx,1); refreshInv(); return; }
  }
  // 4. 血量低 → 止痛药/医疗包/血袋
  if (player.health < 60){
    idx = find(i => i.type==='med' && i.heal);
    if (idx>=0){ if (useItem(player.inventory[idx])) player.inventory.splice(idx,1); refreshInv(); return; }
  }
  // 5. 饥饿
  if (player.food < 50){
    idx = find(i => i.type==='food');
    if (idx>=0){ if (useItem(player.inventory[idx])) player.inventory.splice(idx,1); refreshInv(); return; }
  }
  // 6. 脱水
  if (player.water < 50){
    idx = find(i => i.type==='drink');
    if (idx>=0){ if (useItem(player.inventory[idx])) player.inventory.splice(idx,1); refreshInv(); return; }
  }
  notify('暂无急需处理的状况');
}

function startReload(){
  const w = WEAPONS[player.current];
  if (w.melee) return;
  if (player.reloadT > 0) return;
  const mag = player.mags[player.current] ?? 0;
  if (mag >= w.mag) return;
  if ((player.ammo[w.ammoType]||0) <= 0){ notify('没有弹药！'); sfx('click'); return; }
  player.reloadT = w.reload;
  sfx('reload');
  notify('装填中…');
}
function meleeSwing(){
  const w = WEAPONS[player.current];
  if (!w.melee){
    // 强制切拳头近战
    return;
  }
  if (player.shootCd > 0) return;
  player.shootCd = w.cd;
  sfx('melee');
  // 范围伤害
  const ax = player.x + Math.cos(player.angle)*w.range*0.6;
  const ay = player.y + Math.sin(player.angle)*w.range*0.6;
  // 粒子挥击
  for (let i=0;i<4;i++){
    const a = player.angle + rand(-0.5,0.5);
    game.particles.push({ x:ax, y:ay, vx:Math.cos(a)*60, vy:Math.sin(a)*60, life:0.2, max:0.2, c:'#ddd', r:2 });
  }
  // 命中检测
  let hitAny = false;
  for (const z of zombies){
    if (!z.alive) continue;
    if (dist2(ax,ay,z.x,z.y) < (w.range+z.r)**2 * 0.5){
      damageZombie(z, w.dmg, player.angle);
      hitAny = true;
      // 近战丧尸有血液飞溅感染风险
      if (Math.random() < 0.15 && player.infection < 1){
        player.infection = Math.min(1, player.infection + 0.15);
        if (player.infection > 0.3) notify('⚠ 近战血液飞溅，有感染风险');
      }
    }
  }
  for (const b of bandits){
    if (!b.alive) continue;
    if (dist2(ax,ay,b.x,b.y) < (w.range+b.r)**2 * 0.5){
      damageBandit(b, w.dmg, player.angle);
      hitAny = true;
    }
  }
  // 消耗耐久（命中时）
  if (hitAny && isFinite(w.dur)){
    const d = player.weaponDur[player.current];
    if (d !== undefined) player.weaponDur[player.current] = Math.max(0, d - w.durPer);
  }
  // 破坏箱子
  for (const o of world){
    if (o.type===TYPES.CRATE && dist2(ax,ay,o.x,o.y) < (w.range+o.r)**2 * 0.4){
      // 掉落
      for (const it of rollLoot(TYPES.CRATE).slice(0,2)) dropItem(it, o.x, o.y);
      o._dead = true;
    }
  }
}

/* ---------- 伤害结算 ---------- */
function damageZombie(z, dmg, ang){
  z.health -= dmg;
  z.aware = true;
  spawnBlood(z.x, z.y, ang, 6);
  addDmgNum(z.x, z.y-15, Math.round(dmg));
  sfx('hit');
  if (z.health <= 0){
    z.alive = false;
    game.kills++;
    // 尸体可搜刮（小概率掉落）
    if (Math.random()<0.35){
      dropItem(pick([
        {type:'ammo', sub:'9mm', name:'9mm弹', icon:'🧨', amount:randi(2,6), ammoType:'9mm'},
        {type:'food', sub:'can', name:'罐头', icon:'🥫', heal:25, food:35},
        {type:'med', sub:'bandage', name:'绷带', icon:'🩹', heal:22, stopBleed:true},
      ]), z.x, z.y);
    }
  }
}
function damageBandit(b, dmg, ang){
  let real = dmg;
  if (b.armor>0){ real *= 0.6; b.armor -= dmg*0.3; }
  b.health -= real;
  b.awareOf = player; b.awareT = 8;
  spawnBlood(b.x, b.y, ang, 6);
  addDmgNum(b.x, b.y-15, Math.round(real));
  sfx('hit');
  if (b.health <= 0){
    b.alive = false;
    game.kills++;
    // 掉落武器与弹药
    dropItem({type:'weapon', sub:b.weapon, name:WEAPONS[b.weapon].name, icon:'🔫'}, b.x, b.y);
    dropItem({type:'ammo', sub:WEAPONS[b.weapon].ammoType, name:AMMO_TYPES[WEAPONS[b.weapon].ammoType], icon:'🧨', amount:randi(6,16), ammoType:WEAPONS[b.weapon].ammoType}, b.x+12, b.y);
    if (Math.random()<0.6) dropItem({type:'med', sub:'bandage', name:'绷带', icon:'🩹', heal:22, stopBleed:true}, b.x-10, b.y+6);
    if (Math.random()<0.5) dropItem({type:'food', sub:'can', name:'罐头', icon:'🥫', heal:25, food:35}, b.x+8, b.y-8);
  }
}

function damagePlayer(dmg, src, opts={}){
  if (!player.alive) return;
  const causeBleed = opts.causeBleed !== false;
  const fromZombie = opts.fromZombie === true;
  const heavy = opts.heavy === true;
  let real = dmg;
  // 护甲减伤（头盔单独）
  if (player.helmet > 0){ real *= 0.85; player.helmet -= dmg*0.3; if (player.helmet<0) player.helmet=0; }
  if (player.armor > 0){
    real *= 0.55;
    player.armor -= dmg*0.5;
    if (player.armor < 0) player.armor = 0;
  }
  player.health -= real;
  player.lastDmgT = 0;
  game.bloodScreen = Math.min(1, game.bloodScreen + real/40);
  // 屏幕震动
  player.shakeT = 0.25; player.shakeMag = Math.min(12, real*0.4);
  // 出血
  if (causeBleed && Math.random() < (heavy?0.6:0.3) && player.bleed < 1){
    player.bleed = Math.min(1, player.bleed + (heavy?0.6:0.35));
    notify('⚠ 你在出血！需要绷带');
  }
  // 骨折（重击/brute）
  if (heavy && Math.random() < 0.4 && !player.fracture){
    player.fracture = true;
    notify('⚠ 骨折了！移动减速，需要夹板/吗啡');
  }
  // 感染（丧尸抓伤高概率）
  if (fromZombie && Math.random() < 0.45 && player.infection < 1){
    player.infection = Math.min(1, player.infection + 0.5);
    notify('⚠ 被感染了！需要抗生素');
  }
  addDmgNum(player.x, player.y-20, '-'+Math.round(real), '#ff5050');
  sfx('hurt');
  // 昏迷
  if (player.health <= 12 && player.alive && player.unconsc <= 0){
    player.unconsc = 6;
    notify('😵 失血过多，陷入昏迷…');
  }
  if (player.health <= 0 && player.alive){
    player.alive = false;
    gameOver(src);
  }
}

/* ---------- 游戏结束 ---------- */
function gameOver(reason){
  game.state = 'dead';
  // 死亡惩罚：在原地留下尸体（散落部分装备作为掉落物，体现 DayZ 的 KOS 风险）
  for (const wk of player.weapons){
    if (wk !== 'fists'){
      dropItem({type:'weapon', sub:wk, name:WEAPONS[wk].name, icon:'🔫'}, player.x + rand(-15,15), player.y + rand(-15,15));
    }
  }
  for (const it of player.inventory){
    if (Math.random() < 0.6) dropItem(it, player.x + rand(-20,20), player.y + rand(-20,20));
  }
  const mins = Math.floor(game.survived/60);
  document.getElementById('deadReason').textContent = reason || '你在切尔诺的废墟中倒下了。';
  document.getElementById('deadStats').innerHTML = `击杀：<b style="color:#ffd24a">${game.kills}</b> &nbsp; 存活：<b style="color:#ffd24a">${mins} 分 ${Math.floor(game.survived%60)} 秒</b>`;
  document.getElementById('dead').style.display = 'flex';
}

/* ---------- 玩家更新 ---------- */
function updatePlayer(dt){
  if (!player.alive) return;

  // 鼠标世界坐标
  mouse.wx = mouse.x - VW/2 + game.cam.x;
  mouse.wy = mouse.y - VH/2 + game.cam.y;
  player.angle = angTo(player.x, player.y, mouse.wx, mouse.wy);

  // ===== 昏迷：无法行动，缓慢自动恢复 =====
  if (player.unconsc > 0){
    player.unconsc -= dt;
    player.health = clamp(player.health + dt*1.5, 0, player.maxHealth); // 昏迷中缓慢回血
    if (player.unconsc <= 0){ notify('你苏醒了'); }
    // 仍受出血/感染影响
    applySurvivalDrain(dt);
    updateCameraAndMeta(dt);
    return;
  }

  // ===== 移动 =====
  let mx = 0, my = 0;
  if (keys.KeyW || keys.ArrowUp) my -= 1;
  if (keys.KeyS || keys.ArrowDown) my += 1;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1;
  const moving = mx || my;
  // 姿态速度倍率
  const stanceMul = player.stance==='stand' ? 1 : player.stance==='crouch' ? 0.55 : 0.28;
  // 负重：物品越多越慢
  const load = player.inventory.length + player.weapons.length;
  const loadMul = clamp(1 - Math.max(0, load-20)*0.012, 0.55, 1);
  // 骨折减速
  const fracMul = player.fracture ? 0.55 : 1;
  // 感染减速（严重时）
  const infectMul = player.infection > 0.5 ? 0.8 : 1;
  // 奔跑（仅站立/蹲伏可跑，匍匐不能）
  player.sprinting = (keys.ShiftLeft || keys.ShiftRight) && moving && player.stamina > 5 && player.stance !== 'prone';
  let spd = player.speed * stanceMul * loadMul * fracMul * infectMul * (player.sprinting?1.7:1);
  if (player.reloadT > 0) spd *= 0.75;
  if (player.food < 1 || player.water < 1) spd *= 0.6;
  if (player.temp < 34) spd *= 0.7; // 失温颤抖

  if (moving){
    const l = Math.hypot(mx, my); mx/=l; my/=l;
    const nx = player.x + mx * spd * dt;
    const ny = player.y + my * spd * dt;
    const c = collideCircle(nx, ny, player.r);
    player.x = clamp(c.x, 20, WORLD.w-20);
    player.y = clamp(c.y, 20, WORLD.h-20);
  }
  // 体力
  if (player.sprinting) player.stamina = clamp(player.stamina - dt*18, 0, 100);
  else player.stamina = clamp(player.stamina + dt*(moving?6:14), 0, 100);
  // 失温时体力消耗加快
  if (player.temp < 35) player.stamina = clamp(player.stamina - dt*3, 0, 100);

  // ===== 生存数值 & 状态衰减 =====
  applySurvivalDrain(dt);

  // ===== 换弹 =====
  if (player.reloadT > 0){
    player.reloadT -= dt;
    if (player.reloadT <= 0){
      const w = WEAPONS[player.current];
      if (!w.melee){
        const need = w.mag - (player.mags[player.current]||0);
        const have = player.ammo[w.ammoType]||0;
        const take = Math.min(need, have);
        player.mags[player.current] = (player.mags[player.current]||0) + take;
        player.ammo[w.ammoType] -= take;
        refreshWeaponBar();
      }
    }
  }

  // ===== 射击（含耐久/卡壳） =====
  player.shootCd -= dt;
  const w = WEAPONS[player.current];
  const uiOpen = lootPanel.style.display==='block' || invPanel.style.display==='block';
  if (mouse.down && player.shootCd <= 0 && player.reloadT <= 0 && !uiOpen){
    if (w.melee){
      meleeSwing();
    } else {
      const mag = player.mags[player.current] ?? 0;
      if (mag > 0){
        // 耐久检查：低耐久概率卡壳
        const dur = player.weaponDur[player.current] ?? Infinity;
        const misfireChance = dur < w.dur*0.25 ? 0.12 : (dur < w.dur*0.5 ? 0.03 : 0);
        if (Math.random() < misfireChance){
          notify('🔫 卡壳了！(武器耐久过低)');
          sfx('click');
          player.shootCd = w.cd * 2;
        } else {
          player.mags[player.current] = mag - 1;
          const mx2 = player.x + Math.cos(player.angle)*22;
          const my2 = player.y + Math.sin(player.angle)*22;
          // 耐久低时散布变大
          const effW = dur < w.dur*0.3 ? {...w, spread: w.spread*2} : w;
          fireBullet(mx2, my2, player.angle, effW, 'player');
          spawnMuzzle(mx2, my2, player.angle);
          player.shootCd = w.cd;
          if (!w.auto) mouse.down = false; // 半自动：点射
          game.shotsFired++;
          // 消耗耐久
          if (isFinite(dur)){ player.weaponDur[player.current] = Math.max(0, dur - w.durPer); }
          // 音效
          if (player.current==='pistol') sfx('shoot_pistol');
          else if (player.current==='rifle') sfx('shoot_rifle');
          else if (player.current==='shotgun') sfx('shoot_shotgun');
          else if (player.current==='smg') sfx('shoot_smg');
          else if (player.current==='sniper') sfx('shoot_sniper');
          refreshWeaponBar();
        }
      } else {
        // 空仓，自动尝试换弹
        startReload();
        player.shootCd = 0.2;
      }
    }
  }

  updateCameraAndMeta(dt);
}

/* 生存状态统一衰减（出血/感染/体温/饥渴） */
function applySurvivalDrain(dt){
  // 饥渴衰减
  player.food  = clamp(player.food  - dt*0.55, 0, 100);
  player.water = clamp(player.water - dt*0.75, 0, 100);
  if (player.food < 1 || player.water < 1){
    player.health = clamp(player.health - dt*1.5, 0, player.maxHealth);
  }
  // 出血
  if (player.bleed > 0){
    player.health -= dt * player.bleed * 5;
    player.bleed = clamp(player.bleed - dt*0.03, 0, 1); // 极慢自然止血
    if (Math.random()<dt*8) spawnBlood(player.x, player.y, rand(0,TAU), 1);
  }
  // 感染：降低血量上限 + 缓慢掉血 + 视觉模糊
  if (player.infection > 0){
    player.maxHealth = clamp(100 - player.infection*40, 50, 100);
    player.health -= dt * player.infection * 1.2;
    player.infection = clamp(player.infection - dt*0.008, 0, 1); // 极缓慢自愈
  } else {
    player.maxHealth = 100;
  }
  // 疾病（感染恶化触发）
  if (player.infection > 0.7 && player.sickness < 1 && Math.random() < dt*0.05){
    player.sickness = 1; notify('🤢 感染恶化成疾病，呕吐脱水');
  }
  if (player.sickness > 0){
    player.water = clamp(player.water - dt*2, 0, 100);
    player.sickness = clamp(player.sickness - dt*0.02, 0, 1);
  }

  // ===== 体温系统 =====
  const night = isNight();
  let tempDelta = 0;
  // 基础：夜晚/雨/水降温
  if (night) tempDelta -= 0.04;
  if (isRaining()) tempDelta -= 0.12;
  // 在水里
  for (const o of world){
    if (o.type===TYPES.WATER && dist2(player.x,player.y,o.x,o.y) < o.r*o.r){ tempDelta -= 0.25; break; }
  }
  // 靠近篝火回温
  for (const o of world){
    if (o.type===TYPES.CAMPFIRE && dist2(player.x,player.y,o.x,o.y) < 110*110){ tempDelta += 0.3; break; }
  }
  // 衣物保暖
  if (player.armorItem && ARMORS[player.armorItem.sub].warm) tempDelta += ARMORS[player.armorItem.sub].warm * 0.003;
  // 白天阳光
  if (!night && !isRaining() && weather.type !== 'cloudy') tempDelta += 0.02;
  player.temp = clamp(player.temp + tempDelta * dt, 30, 42);
  // 失温掉血
  if (player.temp < 33) player.health -= dt * (33 - player.temp) * 0.5;
  // 中暑掉血
  if (player.temp > 40) player.health -= dt * (player.temp - 40) * 0.8;

  if (player.health <= 0 && player.alive){
    const reason = player.bleed>0.3 ? '失血过多' : (player.infection>0.5?'感染发作':(player.temp<33?'失温':(player.temp>40?'中暑':'衰竭')));
    player.alive=false; gameOver('你死于' + reason + '。');
  }
}

/* 相机、时间、震动、敌人刷新 */
function updateCameraAndMeta(dt){
  game.cam.x = lerp(game.cam.x, player.x, 0.12);
  game.cam.y = lerp(game.cam.y, player.y, 0.12);
  // 屏幕震动衰减
  if (player.shakeT > 0) player.shakeT -= dt;
  // 血屏淡出
  game.bloodScreen = Math.max(0, game.bloodScreen - dt*0.7);
  document.getElementById('bloodOverlay').style.opacity = game.bloodScreen.toFixed(2);
  // 时间推进
  game.time += dt * 30;
  if (game.time >= 86400) game.time -= 86400;
  game.survived += dt;
  // 天气
  updateWeather(dt);
  // 敌人刷新
  if (zombies.filter(z=>z.alive).length < 50) respawnZombies();
  if (bandits.filter(b=>b.alive).length < 4) respawnBandit();
}

function respawnZombies(){
  // 在玩家视野外刷新
  for (let i=0;i<10;i++){
    const a = rand(0,TAU), r = rand(700, 1500);
    let x = clamp(player.x + Math.cos(a)*r, 80, WORLD.w-80);
    let y = clamp(player.y + Math.sin(a)*r, 80, WORLD.h-80);
    const type = Math.random();
    zombies.push({
      x, y, r:13, vx:0, vy:0,
      type: type<0.7?'walker':(type<0.9?'runner':'brute'),
      health: type<0.7?55:(type<0.9?35:140),
      maxHealth: type<0.7?55:(type<0.9?35:140),
      speed: type<0.7?rand(38,55):(type<0.9?rand(80,108):rand(28,40)),
      dmg: type<0.7?9:(type<0.9?6:22),
      angle:0, attackCd:0, alive:true, anim:rand(0,TAU),
      aware:false, wanderA:rand(0,TAU), wanderT:0,
    });
  }
}
function respawnBandit(){
  const a = rand(0,TAU), r = rand(900, 2200);
  let x = clamp(player.x + Math.cos(a)*r, 100, WORLD.w-100);
  let y = clamp(player.y + Math.sin(a)*r, 100, WORLD.h-100);
  const wKey = pick(['pistol','smg','rifle','shotgun']);
  bandits.push({
    x, y, r:13, vx:0, vy:0, health:90, maxHealth:90, armor: rand(0,1)<0.4?25:0,
    angle:0, weapon: wKey, mag: WEAPONS[wKey].mag, reloadT:0, shootCd:rand(0,1),
    state:'wander', target:null, tx:x, ty:y, repathT:0, alive:true, anim:rand(0,TAU),
    speed: rand(85,105), aggression:rand(0.6,1), awareOf:null, awareT:0, strafe:rand(0,TAU),
    name: pick(['Survivor','Hunter','Bandit','Raider','Scavenger','Marauder']),
  });
}

/* ---------- 丧尸 AI ---------- */
// 玩家隐蔽度：影响敌人感知半径（0=完全暴露，1=极隐蔽）
function playerStealth(){
  let s = 0;
  if (player.stance === 'crouch') s += 0.4;
  if (player.stance === 'prone') s += 0.65;
  // 在灌木/草丛中
  for (const o of world){
    if ((o.type===TYPES.BUSH || o.type===TYPES.FIELD) && dist2(player.x,player.y,o.x,o.y) < o.r*o.r){ s += 0.25; break; }
  }
  if (player.sprinting) s -= 0.5; // 奔跑暴露
  return clamp(s, 0, 0.85);
}

function updateZombies(dt){
  for (const z of zombies){
    if (!z.alive){ continue; }
    const dp = dist(z.x, z.y, player.x, player.y);
    // 感知：视线或近距离或玩家奔跑（受隐蔽度影响）
    const stealth = playerStealth();
    let senseR = (z.type==='runner'?420 : 300) * (1 - stealth);
    // 下雨时丧尸听觉增强（掩盖脚步）—— 反而更难听见，削弱视觉
    if (isRaining()) senseR *= 0.8;
    if (!z.aware){
      if (dp < senseR && lineOfSight(z.x,z.y,player.x,player.y)) z.aware = true;
      if (player.sprinting && dp < 600) z.aware = true;
      if (game.shotsFired !== z._lastShot && dp < 500){ z.aware = true; z._lastShot = game.shotsFired; }
    }
    z.anim += dt * (z.type==='runner'?14:8);

    if (z.aware){
      // 嘶吼
      if (Math.random() < dt*0.3 && dp < 700 && dist2(player.x,player.y,z.x,z.y) < 700*700) sfx('zombie');
      z.angle = angTo(z.x, z.y, player.x, player.y);
      // 与同类避让（简单分离）
      let sx=0, sy=0;
      for (const o of zombies){
        if (o===z || !o.alive) continue;
        const d2 = dist2(z.x,z.y,o.x,o.y);
        if (d2 < 36*36 && d2 > 0.1){
          const d = Math.sqrt(d2);
          sx += (z.x-o.x)/d; sy += (z.y-o.y)/d;
        }
      }
      const ax = Math.cos(z.angle) + sx*0.5;
      const ay = Math.sin(z.angle) + sy*0.5;
      const l = Math.hypot(ax,ay)||1;
      const nx = z.x + (ax/l) * z.speed * dt;
      const ny = z.y + (ay/l) * z.speed * dt;
      const c = collideCircle(nx, ny, z.r);
      z.x = c.x; z.y = c.y;

      // 攻击
      z.attackCd -= dt;
      if (dp < z.r + player.r + 8 && z.attackCd <= 0){
        damagePlayer(z.dmg, '被感染者袭击', { fromZombie:true, heavy: z.type==='brute' });
        z.attackCd = 0.9;
        // 推一下玩家
        player.x += Math.cos(z.angle)*4;
        player.y += Math.sin(z.angle)*4;
      }
    } else {
      // 游荡
      z.wanderT -= dt;
      if (z.wanderT <= 0){ z.wanderA = rand(0,TAU); z.wanderT = rand(2,5); }
      const nx = z.x + Math.cos(z.wanderA) * 12 * dt;
      const ny = z.y + Math.sin(z.wanderA) * 12 * dt;
      const c = collideCircle(nx, ny, z.r);
      z.x = c.x; z.y = c.y;
      z.angle = z.wanderA;
    }

    // 阳光下缓慢失血（夜晚加强）—— 模拟"感染者畏光"
    const dark = isNight();
    if (!dark && Math.random() < dt*0.05){ /* 不主动死亡，仅降低速度感 */ }
  }
  // 清理死亡
  zombies = zombies.filter(z => z.alive || dist2(z.x,z.y,player.x,player.y) < 800*800);
  // 死亡的留几秒尸体
}

/* ---------- Bandit AI ---------- */
function updateBandits(dt){
  for (const b of bandits){
    if (!b.alive) continue;
    const dp = dist(b.x, b.y, player.x, player.y);
    const w = WEAPONS[b.weapon];

    // 感知玩家
    if (b.awareT > 0) b.awareT -= dt;
    const seePlayer = dp < 600 && lineOfSight(b.x,b.y,player.x,player.y);
    if (seePlayer){ b.awareOf = player; b.awareT = 6; }

    b.anim += dt * 10;

    if (b.awareOf && b.awareT > 0){
      // 战斗
      b.angle = angTo(b.x, b.y, player.x, player.y);
      // 理想距离：靠近武器射程的 60%
      const ideal = w.range * 0.45;
      const strafeDir = Math.sin(b.strafe) > 0 ? 1 : -1;
      b.strafe += dt * 1.5;
      const toP = b.angle;
      const moveAng = toP + Math.PI/2 * strafeDir;
      let mvx = Math.cos(moveAng), mvy = Math.sin(moveAng);
      if (dp > ideal + 60) { mvx = Math.cos(toP); mvy = Math.sin(toP); }
      else if (dp < ideal - 60){ mvx = -Math.cos(toP); mvy = -Math.sin(toP); }
      const nx = b.x + mvx * b.speed * dt;
      const ny = b.y + mvy * b.speed * dt;
      const c = collideCircle(nx, ny, b.r);
      b.x = c.x; b.y = c.y;

      // 射击
      b.shootCd -= dt;
      if (b.reloadT > 0){ b.reloadT -= dt; if (b.reloadT<=0) b.mag = w.mag; }
      else if (b.mag > 0 && seePlayer && b.shootCd <= 0 && dp < w.range){
        const mx2 = b.x + Math.cos(b.angle)*22;
        const my2 = b.y + Math.sin(b.angle)*22;
        const inacc = clamp(dp/ w.range, 0, 1) * 0.12 + 0.04;
        fireBullet(mx2, my2, b.angle + rand(-inacc,inacc), {...w, spread:0, pellets:w.pellets?w.pellets:undefined}, 'bandit');
        spawnMuzzle(mx2, my2, b.angle);
        b.mag--;
        b.shootCd = w.cd * rand(1.1, 1.6);
        if (!w.auto){ /* 半自动 AI 间隔由 cd 控制 */ }
        if (b.mag <= 0) b.reloadT = w.reload;
      } else if (b.mag <= 0 && b.reloadT <= 0){
        b.reloadT = w.reload;
      }
    } else {
      // 搜刮/游荡：走向最近物资点
      b.repathT -= dt;
      if (b.repathT <= 0){
        // 找一个未搜刮点
        let best=null, bd=1e9;
        for (const s of lootSpots){
          if (s.looted) continue;
          const d = dist2(b.x,b.y,s.x,s.y);
          if (d < bd && d < 1500*1500){ bd=d; best=s; }
        }
        if (best){ b.tx = best.x + rand(-30,30); b.ty = best.y + rand(-30,30); }
        else { b.tx = b.x + rand(-200,200); b.ty = b.y + rand(-200,200); }
        b.repathT = rand(4,8);
      }
      const a = angTo(b.x, b.y, b.tx, b.ty);
      const d = dist(b.x,b.y,b.tx,b.ty);
      if (d > 30){
        const nx = b.x + Math.cos(a)*b.speed*0.6*dt;
        const ny = b.y + Math.sin(a)*b.speed*0.6*dt;
        const c = collideCircle(nx, ny, b.r);
        b.x = c.x; b.y = c.y;
        b.angle = a;
      }
    }

    // bandit 也怕丧尸
    for (const z of zombies){
      if (!z.alive) continue;
      const d = dist(b.x,b.y,z.x,z.y);
      if (d < 26){
        b.health -= z.dmg * dt * 2;
        if (b.health<=0){ b.alive=false; game.kills++; }
      }
    }
  }
  bandits = bandits.filter(b => b.alive || dist2(b.x,b.y,player.x,player.y) < 900*900);
}

/* ---------- 子弹更新 ---------- */
function updateBullets(dt){
  for (const bl of game.bullets){
    bl.t += dt;
    const stepX = bl.vx * dt, stepY = bl.vy * dt;
    bl.x += stepX; bl.y += stepY;
    bl.life -= Math.hypot(stepX, stepY);
    // 碰墙
    let hit = false;
    for (const o of world){
      if (!o.solid) continue;
      if (o.type === TYPES.TREE && Math.random() < 0.5) continue; // 树有时挡不住
      if (dist2(bl.x, bl.y, o.x, o.y) < (o.r*0.8)**2){
        spawnSpark(bl.x, bl.y, Math.atan2(bl.vy, bl.vx));
        hit = true; break;
      }
    }
    if (hit){ bl.dead = true; continue; }
    // 命中玩家
    if (bl.owner !== 'player' && player.alive){
      if (dist2(bl.x, bl.y, player.x, player.y) < (player.r)**2){
        damagePlayer(bl.dmg, '被Bandit击杀', { causeBleed:true });
        bl.dead = true; continue;
      }
    }
    // 命中丧尸
    if (bl.owner === 'player'){
      for (const z of zombies){
        if (!z.alive) continue;
        if (dist2(bl.x, bl.y, z.x, z.y) < (z.r)**2){
          damageZombie(z, bl.dmg, Math.atan2(bl.vy, bl.vx));
          bl.dead = true; break;
        }
      }
      if (bl.dead) continue;
      // 命中 bandit
      for (const b of bandits){
        if (!b.alive) continue;
        if (dist2(bl.x, bl.y, b.x, b.y) < (b.r)**2){
          damageBandit(b, bl.dmg, Math.atan2(bl.vy, bl.vx));
          bl.dead = true; break;
        }
      }
    }
    if (bl.life <= 0) bl.dead = true;
  }
  game.bullets = game.bullets.filter(b => !b.dead);
}

/* ---------- 粒子 & 掉落 ---------- */
function updateParticles(dt){
  for (const p of game.particles){
    p.x += p.vx*dt; p.y += p.vy*dt;
    p.vx *= 0.92; p.vy *= 0.92;
    p.life -= dt;
  }
  game.particles = game.particles.filter(p => p.life > 0);
  for (const d of game.damageNums){ d.t += dt; d.y -= dt*22; }
  game.damageNums = game.damageNums.filter(d => d.t < d.life);
  for (const d of game.drops){ d.bob += dt*3; }
}

/* ---------- 昼夜 ---------- */
function isNight(){
  const h = (game.time/3600);
  return h < 6 || h >= 19;
}
function dayPhase(){
  const h = game.time/3600;
  if (h < 5) return '深夜';
  if (h < 7) return '黎明';
  if (h < 12) return '清晨';
  if (h < 14) return '正午';
  if (h < 17) return '午后';
  if (h < 19) return '黄昏';
  if (h < 22) return '入夜';
  return '深夜';
}
function nightAlpha(){
  const h = game.time/3600;
  // 0-5 最黑，5-7 渐亮，7-19 白天，19-22 渐暗，22-24 黑
  let a = 0;
  if (h < 5) a = 0.78;
  else if (h < 7) a = lerp(0.78, 0.05, (h-5)/2);
  else if (h < 18) a = 0.0;
  else if (h < 20) a = lerp(0.0, 0.55, (h-18)/2);
  else if (h < 22) a = lerp(0.55, 0.78, (h-20)/2);
  else a = 0.78;
  return a;
}

/* ---------- 渲染 ---------- */
function visible(o){
  const m = 80;
  const sx = o.x - game.cam.x + VW/2;
  const sy = o.y - game.cam.y + VH/2;
  return sx > -m && sx < VW+m && sy > -m && sy < VH+m;
}
function w2s(x, y){ return { x: x - game.cam.x + VW/2, y: y - game.cam.y + VH/2 }; }

function drawGround(){
  // 草地基色
  ctx.fillStyle = nightAlpha() > 0.4 ? '#1a2014' : '#2c3a1f';
  ctx.fillRect(0,0,VW,VH);
  // 网格细节（伪 tile）
  const tile = 80;
  const ox = -((game.cam.x - VW/2) % tile);
  const oy = -((game.cam.y - VH/2) % tile);
  ctx.strokeStyle = 'rgba(0,0,0,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = ox; x < VW; x += tile){ ctx.moveTo(x,0); ctx.lineTo(x,VH); }
  for (let y = oy; y < VH; y += tile){ ctx.moveTo(0,y); ctx.lineTo(VW,y); }
  ctx.stroke();
}

function drawRoads(){
  ctx.strokeStyle = '#3a3530';
  ctx.lineWidth = 48;
  ctx.lineCap = 'round';
  for (const r of roads){
    const a = w2s(r.x1, r.y1), b = w2s(r.x2, r.y2);
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
  }
  // 中线
  ctx.strokeStyle = 'rgba(200,180,80,0.35)';
  ctx.lineWidth = 2;
  ctx.setLineDash([14, 14]);
  for (const r of roads){
    const a = w2s(r.x1, r.y1), b = w2s(r.x2, r.y2);
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
  }
  ctx.setLineDash([]);
}

function drawWater(){
  for (const o of world){
    if (o.type !== TYPES.WATER) continue;
    if (!visible(o)) continue;
    const s = w2s(o.x, o.y);
    ctx.fillStyle = '#1c3a52';
    ctx.beginPath(); ctx.arc(s.x, s.y, o.r, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(120,180,220,0.18)';
    ctx.beginPath(); ctx.arc(s.x - o.r*0.2, s.y - o.r*0.2, o.r*0.7, 0, TAU); ctx.fill();
  }
}

function drawTree(o, s){
  // 阴影
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath(); ctx.ellipse(s.x+4, s.y+6, o.r*0.9, o.r*0.5, 0, 0, TAU); ctx.fill();
  // 树冠
  const g = ctx.createRadialGradient(s.x-o.r*0.3, s.y-o.r*0.3, o.r*0.2, s.x, s.y, o.r);
  g.addColorStop(0, '#3e6b2a'); g.addColorStop(1, '#1f3a16');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(s.x, s.y, o.r, 0, TAU); ctx.fill();
  // 高光
  ctx.fillStyle = 'rgba(150,200,90,0.25)';
  ctx.beginPath(); ctx.arc(s.x-o.r*0.35, s.y-o.r*0.35, o.r*0.35, 0, TAU); ctx.fill();
}

function drawBush(o, s){
  ctx.fillStyle = '#2c4a1c';
  ctx.beginPath(); ctx.arc(s.x, s.y, o.r, 0, TAU); ctx.fill();
}

function drawRock(o, s){
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(s.x+3, s.y+4, o.r*0.95, o.r*0.55, 0, 0, TAU); ctx.fill();
  const g = ctx.createRadialGradient(s.x-o.r*0.3, s.y-o.r*0.3, 2, s.x, s.y, o.r);
  g.addColorStop(0,'#8a8478'); g.addColorStop(1,'#4a463e');
  ctx.fillStyle = g;
  ctx.beginPath();
  // 不规则
  ctx.moveTo(s.x+o.r, s.y);
  for (let i=1;i<7;i++){
    const a = i/7*TAU;
    const rr = o.r*(0.8+0.2*((o.seed||0.5)*Math.sin(i*3)));
    ctx.lineTo(s.x+Math.cos(a)*rr, s.y+Math.sin(a)*rr);
  }
  ctx.closePath(); ctx.fill();
}

function drawBuilding(o){
  const s = w2s(o.x, o.y);
  // 视野裁剪
  const half = Math.max(o.w,o.h);
  if (s.x < -half || s.x > VW+half || s.y < -half || s.y > VH+half) return;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(o.rot || 0);
  const w = o.w, h = o.h;
  // 阴影
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(-w/2+5, -h/2+7, w, h);
  // 墙体
  let wallCol = '#6a5a48', roofCol = '#4a3826';
  if (o.type===TYPES.MILITARY){ wallCol='#5a5f4a'; roofCol='#3a3f2a'; }
  if (o.type===TYPES.HOSPITAL){ wallCol='#cdd6cf'; roofCol='#9aa8a0'; }
  ctx.fillStyle = wallCol;
  ctx.fillRect(-w/2, -h/2, w, h);
  // 屋顶斜线纹理
  ctx.fillStyle = roofCol;
  ctx.fillRect(-w/2+6, -h/2+6, w-12, h-12);
  // 门
  ctx.fillStyle = '#2a1f14';
  ctx.fillRect(-10, h/2-14, 20, 14);
  // 窗
  ctx.fillStyle = 'rgba(120,160,180,0.5)';
  for (let i=-1;i<=1;i+=2){
    ctx.fillRect(i* w*0.25 -8, -h*0.25-6, 16, 12);
    ctx.fillRect(i* w*0.25 -8,  h*0.1 -6, 16, 12);
  }
  // 边框
  ctx.strokeStyle = '#1a140d';
  ctx.lineWidth = 2;
  ctx.strokeRect(-w/2, -h/2, w, h);
  ctx.restore();
}

function drawCar(o){
  const s = w2s(o.x, o.y);
  if (!visible({x:o.x,y:o.y})) return;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(o.rot);
  // 阴影
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(-o.w/2+3, -o.h/2+4, o.w, o.h);
  // 车身
  ctx.fillStyle = o.loot ? '#5a4a3a' : '#3a3530';
  ctx.fillRect(-o.w/2, -o.h/2, o.w, o.h);
  // 车窗
  ctx.fillStyle = 'rgba(40,60,70,0.8)';
  ctx.fillRect(-o.w/2+10, -o.h/2+4, o.w-20, o.h-8);
  // 轮
  ctx.fillStyle = '#111';
  ctx.fillRect(-o.w/2+4, -o.h/2-3, 8, 4);
  ctx.fillRect(o.w/2-12, -o.h/2-3, 8, 4);
  ctx.fillRect(-o.w/2+4, o.h/2-1, 8, 4);
  ctx.fillRect(o.w/2-12, o.h/2-1, 8, 4);
  ctx.restore();
}

function drawCrate(o, s){
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(s.x+2, s.y+3, 14,8,0,0,TAU); ctx.fill();
  ctx.fillStyle = '#7a5a2a';
  ctx.fillRect(s.x-12, s.y-12, 24, 24);
  ctx.strokeStyle = '#3a2a14';
  ctx.lineWidth = 2;
  ctx.strokeRect(s.x-12, s.y-12, 24, 24);
  ctx.beginPath(); ctx.moveTo(s.x-12,s.y); ctx.lineTo(s.x+12,s.y); ctx.moveTo(s.x,s.y-12); ctx.lineTo(s.x,s.y+12); ctx.stroke();
  // 降落伞痕迹
  ctx.fillStyle = 'rgba(240,230,180,0.5)';
  ctx.fillRect(s.x-2, s.y-30, 4, 18);
}

function drawCampfire(o, s){
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(s.x+2, s.y+2, 10,6,0,0,TAU); ctx.fill();
  ctx.fillStyle = '#2a1a10';
  ctx.beginPath(); ctx.arc(s.x, s.y, 8, 0, TAU); ctx.fill();
  // 火焰（带闪烁）
  const fl = 0.7 + 0.3*Math.sin(performance.now()*0.01 + o.x);
  ctx.fillStyle = '#ff8a2a';
  ctx.beginPath(); ctx.moveTo(s.x-5, s.y); ctx.lineTo(s.x, s.y-14*fl); ctx.lineTo(s.x+5, s.y); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd24a';
  ctx.beginPath(); ctx.moveTo(s.x-3, s.y-1); ctx.lineTo(s.x, s.y-9*fl); ctx.lineTo(s.x+3, s.y-1); ctx.closePath(); ctx.fill();
  // 光晕（夜晚）
  if (nightAlpha() > 0.2){
    const g = ctx.createRadialGradient(s.x, s.y, 4, s.x, s.y, 90);
    g.addColorStop(0,'rgba(255,160,60,0.35)'); g.addColorStop(1,'rgba(255,160,60,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, 90, 0, TAU); ctx.fill();
  }
}

function drawField(o, s){
  ctx.fillStyle = 'rgba(180,160,70,0.18)';
  ctx.beginPath(); ctx.arc(s.x, s.y, o.r, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(140,120,50,0.3)';
  for (let i=-3;i<=3;i++){
    ctx.beginPath(); ctx.moveTo(s.x-o.r, s.y+i*20); ctx.lineTo(s.x+o.r, s.y+i*20); ctx.stroke();
  }
}

function drawWorld(){
  // 先水面、农田、地面装饰
  drawWater();
  // 排序：地面层 → 物体
  // 收集可见物体并按 y 排序（伪3D）
  const list = [];
  for (const o of world){
    if (o._dead) continue;
    if (!visible(o)) continue;
    list.push(o);
  }
  list.sort((a,b)=>(a.y)-(b.y));
  for (const o of list){
    const s = w2s(o.x, o.y);
    switch(o.type){
      case TYPES.TREE: drawTree(o, s); break;
      case TYPES.BUSH: drawBush(o, s); break;
      case TYPES.ROCK: drawRock(o, s); break;
      case TYPES.HOUSE: case TYPES.BIGHOUSE: case TYPES.MILITARY: case TYPES.HOSPITAL: drawBuilding(o); break;
      case TYPES.CAR: drawCar(o); break;
      case TYPES.CRATE: drawCrate(o, s); break;
      case TYPES.CAMPFIRE: drawCampfire(o, s); break;
      case TYPES.FIELD: drawField(o, s); break;
      case TYPES.WATER: break;
    }
  }
}

function drawLootSpots(){
  // 在玩家附近显示物资点高亮
  for (const s of lootSpots){
    if (s.looted) continue;
    const d2 = dist2(player.x,player.y,s.x,s.y);
    if (d2 > 130*130) continue;
    const p = w2s(s.x, s.y);
    const pulse = 0.5 + 0.5*Math.sin(performance.now()*0.005);
    ctx.strokeStyle = `rgba(255,210,74,${0.4+0.4*pulse})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x, p.y, 14 + pulse*4, 0, TAU); ctx.stroke();
  }
}

function drawDrops(){
  for (const d of game.drops){
    if (!visible(d)) continue;
    const p = w2s(d.x, d.y);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath(); ctx.ellipse(p.x+2, p.y+4, 9, 5, 0, 0, TAU); ctx.fill();
    const yo = Math.sin(d.bob)*2;
    ctx.font = '18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(d.item.icon||'❓', p.x, p.y - 2 + yo);
  }
}

function drawCharacter(x, y, ang, opts){
  // 通用人物绘制
  const body = opts.body || '#3a6a9a';
  const skin = opts.skin || '#d8a878';
  const isMoving = opts.moving;
  const t = opts.animT || 0;
  // 阴影
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath(); ctx.ellipse(x+2, y+5, 13, 6, 0, 0, TAU); ctx.fill();

  // 腿（走动摆动）
  ctx.strokeStyle = '#2a2418';
  ctx.lineWidth = 4;
  const swing = isMoving ? Math.sin(t)*4 : 0;
  ctx.beginPath();
  ctx.moveTo(x-3, y+2); ctx.lineTo(x-3, y+10+swing);
  ctx.moveTo(x+3, y+2); ctx.lineTo(x+3, y+10-swing);
  ctx.stroke();

  // 身体
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  // 躯干
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(0, 0, 9, 0, TAU); ctx.fill();
  // 背包
  ctx.fillStyle = '#3a2c1a';
  ctx.beginPath(); ctx.arc(-3, 0, 6, 0, TAU); ctx.fill();
  // 手持武器
  if (opts.weapon){
    ctx.fillStyle = '#222';
    ctx.fillRect(4, -2, 16, 4);
    if (opts.weapon !== 'pistol' && opts.weapon !== 'smg'){
      ctx.fillRect(8, -3, 14, 6);
    }
  } else {
    // 拳头
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(12, 0, 3, 0, TAU); ctx.fill();
  }
  ctx.restore();

  // 头
  ctx.fillStyle = skin;
  ctx.beginPath(); ctx.arc(x + Math.cos(ang)*3, y + Math.sin(ang)*3, 6, 0, TAU); ctx.fill();
  // 朝向标记（眼睛/帽子）
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(x + Math.cos(ang)*6, y + Math.sin(ang)*6, 2, 0, TAU); ctx.fill();

  // 血条（敌人）
  if (opts.hp !== undefined && opts.hp < opts.hpMax){
    const w = 26;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x-w/2, y-20, w, 4);
    ctx.fillStyle = opts.enemy ? '#c83030' : '#5ac860';
    ctx.fillRect(x-w/2, y-20, w*(opts.hp/opts.hpMax), 4);
  }
  // 名字（bandit）
  if (opts.name){
    ctx.fillStyle = '#ff8080';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(opts.name, x, y-26);
  }
}

function drawPlayer(){
  const p = w2s(player.x, player.y);
  const w = WEAPONS[player.current];
  // 姿态影响外观：蹲伏/匍匐时缩小压扁
  const stanceScale = player.stance==='stand' ? 1 : player.stance==='crouch' ? 0.8 : 0.55;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(stanceScale, player.stance==='prone' ? stanceScale*0.7 : stanceScale);
  ctx.translate(-p.x, -p.y);
  drawCharacter(p.x, p.y, player.angle, {
    body: player.armorItem ? '#3a4a5a' : '#2c5a8a', skin:'#e0b888',
    moving: keys.KeyW||keys.KeyA||keys.KeyS||keys.KeyD||keys.ArrowUp||keys.ArrowDown||keys.ArrowLeft||keys.ArrowRight,
    animT: performance.now()*0.012,
    weapon: w.melee ? null : player.current,
  });
  ctx.restore();
  // 头盔标记
  if (player.helmet > 0){
    ctx.strokeStyle = '#888'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(p.x + Math.cos(player.angle)*3, p.y + Math.sin(player.angle)*3, 7, 0, TAU); ctx.stroke();
  }
  // 昏迷指示
  if (player.unconsc > 0){
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.font = '14px sans-serif'; ctx.textAlign='center';
    ctx.fillText('😵', p.x, p.y - 24);
  }
  // 换弹指示
  if (player.reloadT > 0){
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(p.x-18, p.y-26, 36, 5);
    ctx.fillStyle = '#ffd24a';
    const w0 = WEAPONS[player.current];
    ctx.fillRect(p.x-18, p.y-26, 36*(1 - player.reloadT/w0.reload), 5);
  }
}

function drawZombie(z){
  if (!z.alive) {
    // 尸体
    const p = w2s(z.x, z.y);
    if (p.x<-40||p.x>VW+40||p.y<-40||p.y>VH+40) return;
    ctx.fillStyle = 'rgba(80,20,20,0.5)';
    ctx.beginPath(); ctx.ellipse(p.x, p.y, 14, 8, z.angle, 0, TAU); ctx.fill();
    ctx.fillStyle = '#5a6a3a';
    ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, TAU); ctx.fill();
    return;
  }
  if (!visible(z)) return;
  const p = w2s(z.x, z.y);
  const col = z.type==='runner' ? '#7a3a2a' : z.type==='brute' ? '#3a4a2a' : '#5a6a3a';
  drawCharacter(p.x, p.y, z.angle, {
    body: col, skin: z.type==='brute'?'#8a9a6a':'#9aa070',
    moving: z.aware, animT: z.anim*2, enemy:true,
    hp: z.health, hpMax: z.maxHealth,
  });
  if (z.type === 'brute'){
    // 大体型覆盖
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, TAU); ctx.fill();
  }
}

function drawBandit(b){
  if (!b.alive) return;
  if (!visible(b)) return;
  const p = w2s(b.x, b.y);
  drawCharacter(p.x, p.y, b.angle, {
    body: b.armor>0?'#4a3a2a':'#6a3a2a', skin:'#caa080',
    moving: b.awareOf, animT: b.anim, enemy:true,
    weapon: b.weapon, hp:b.health, hpMax:b.maxHealth, name:b.name,
  });
}

function drawBullets(){
  ctx.lineCap = 'round';
  for (const bl of game.bullets){
    const p = w2s(bl.x, bl.y);
    const p2 = w2s(bl.x - bl.vx*0.02, bl.y - bl.vy*0.02);
    const col = bl.owner === 'player' ? '#fff0a0' : '#ff7a5a';
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineTo(p2.x,p2.y); ctx.stroke();
    // 发光点
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(p.x, p.y, 1.6, 0, TAU); ctx.fill();
  }
}

function drawParticles(){
  for (const p of game.particles){
    const s = w2s(p.x, p.y);
    ctx.globalAlpha = clamp(p.life/p.max, 0, 1);
    ctx.fillStyle = p.c;
    ctx.beginPath(); ctx.arc(s.x, s.y, p.r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // 伤害数字
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px sans-serif';
  for (const d of game.damageNums){
    const s = w2s(d.x, d.y);
    ctx.globalAlpha = clamp(1 - d.t/d.life, 0, 1);
    ctx.fillStyle = '#000';
    ctx.fillText(d.val, s.x+1, s.y+1);
    ctx.fillStyle = d.col;
    ctx.fillText(d.val, s.x, s.y);
  }
  ctx.globalAlpha = 1;
}

function drawNightOverlay(){
  const a = nightAlpha();
  if (a <= 0.01) return;
  // 黑暗
  ctx.fillStyle = `rgba(5,8,20,${a})`;
  ctx.fillRect(0,0,VW,VH);
  // 玩家周围的视野光圈（手电效果）
  const p = w2s(player.x, player.y);
  const radius = 230;
  const g = ctx.createRadialGradient(p.x, p.y, 30, p.x, p.y, radius);
  g.addColorStop(0, 'rgba(255,240,200,0.0)');
  g.addColorStop(0.7, `rgba(255,240,200,${a*0.15})`);
  g.addColorStop(1, `rgba(255,240,200,0)`);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(p.x, p.y, radius, 0, TAU); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';

  // "挖洞"：让玩家附近更亮 —— 用 destination-out
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const g2 = ctx.createRadialGradient(p.x, p.y, 10, p.x, p.y, 180);
  g2.addColorStop(0,'rgba(0,0,0,0.85)');
  g2.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle = g2;
  ctx.beginPath(); ctx.arc(p.x, p.y, 180, 0, TAU); ctx.fill();
  ctx.restore();
}

function drawAimLine(){
  // 武器射程指示线（淡）
  const w = WEAPONS[player.current];
  if (w.melee) return;
  const p = w2s(player.x, player.y);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(p.x + Math.cos(player.angle)*w.range, p.y + Math.sin(player.angle)*w.range);
  ctx.stroke();
}

/* ---------- 小地图 ---------- */
function drawMinimap(){
  const W = 190, H = 190;
  mctx.clearRect(0,0,W,H);
  const scale = W / 700; // 显示玩家周围 700 单位
  const cx = W/2, cy = H/2;
  // 背景
  mctx.fillStyle = '#20281a';
  mctx.fillRect(0,0,W,H);
  // 道路
  mctx.strokeStyle = '#5a4a38';
  mctx.lineWidth = 3;
  for (const r of roads){
    const dx = r.x1 - player.x, dy = r.y1 - player.y;
    const dx2 = r.x2 - player.x, dy2 = r.y2 - player.y;
    mctx.beginPath();
    mctx.moveTo(cx + dx*scale, cy + dy*scale);
    mctx.lineTo(cx + dx2*scale, cy + dy2*scale);
    mctx.stroke();
  }
  // 建筑
  for (const b of buildings){
    const dx = b.x - player.x, dy = b.y - player.y;
    if (Math.abs(dx)>350||Math.abs(dy)>350) continue;
    mctx.fillStyle = b.type===TYPES.MILITARY ? '#7a7a4a' : b.type===TYPES.HOSPITAL ? '#cfd' : '#6a5a48';
    mctx.fillRect(cx + dx*scale -2, cy + dy*scale -2, 4, 4);
  }
  // 物资点
  for (const s of lootSpots){
    if (s.looted) continue;
    const dx = s.x - player.x, dy = s.y - player.y;
    if (Math.abs(dx)>350||Math.abs(dy)>350) continue;
    mctx.fillStyle = s.kind===TYPES.CRATE ? '#ff8a2a' : '#ffd24a';
    mctx.fillRect(cx + dx*scale -1, cy + dy*scale -1, 2, 2);
  }
  // 敌人（仅显示附近感知到的）
  for (const z of zombies){
    if (!z.alive) continue;
    const dx = z.x - player.x, dy = z.y - player.y;
    if (Math.abs(dx)>350||Math.abs(dy)>350) continue;
    mctx.fillStyle = z.type==='brute'?'#6a8a3a': z.type==='runner'?'#c84a2a':'#8a9a3a';
    mctx.fillRect(cx + dx*scale -1, cy + dy*scale -1, 2, 2);
  }
  for (const b of bandits){
    if (!b.alive) continue;
    const dx = b.x - player.x, dy = b.y - player.y;
    if (Math.abs(dx)>350||Math.abs(dy)>350) continue;
    mctx.fillStyle = '#ff3030';
    mctx.fillRect(cx + dx*scale -1.5, cy + dy*scale -1.5, 3, 3);
  }
  // 玩家（中心 + 朝向）
  mctx.fillStyle = '#5ac8ff';
  mctx.beginPath(); mctx.arc(cx, cy, 3, 0, TAU); mctx.fill();
  mctx.strokeStyle = '#5ac8ff';
  mctx.beginPath();
  mctx.moveTo(cx, cy);
  mctx.lineTo(cx + Math.cos(player.angle)*8, cy + Math.sin(player.angle)*8);
  mctx.stroke();
}

/* ---------- HUD 更新 ---------- */
/* HUD 颜色：值越低越红 */
function statColor(v, max=100){
  const r = v/max;
  if (r > 0.5) return '#3a7a3a';      // 绿
  if (r > 0.25) return '#9a8a2a';     // 黄
  return '#9a2a2a';                    // 红
}
function tempColor(t){
  if (t < 35) return '#3a6a9a';   // 冷-蓝
  if (t > 38.5) return '#9a3a3a'; // 热-红
  return '#3a7a3a';               // 正常-绿
}

const statMatrix = document.getElementById('statMatrix');
const statusWarn = document.getElementById('statusWarn');
function updateHUD(){
  // ===== 状态图标矩阵 =====
  const stats = [
    { ico:'❤️', name:'血量', val:player.health, max:player.maxHealth, col:statColor(player.health, player.maxHealth) },
    { ico:'🍔', name:'能量', val:player.food, max:100, col:statColor(player.food) },
    { ico:'💧', name:'水分', val:player.water, max:100, col:statColor(player.water) },
    { ico:'⚡', name:'体力', val:player.stamina, max:100, col:statColor(player.stamina) },
    { ico:'🌡️', name:'体温', val:Math.round((player.temp-33)*40), max:100, raw:player.temp.toFixed(1)+'°', col:tempColor(player.temp) },
  ];
  let html = '';
  for (const s of stats){
    const pct = clamp(s.val/s.max*100, 0, 100);
    const disp = s.raw || Math.ceil(s.val);
    html += `<div class="stat-row"><div class="stat-ico">${s.ico}</div>
      <div class="stat-bar"><div class="fill" style="width:${pct}%;background:${s.col}"></div>
      <span class="name">${s.name}</span><span class="val">${disp}</span></div></div>`;
  }
  statMatrix.innerHTML = html;

  // ===== 异常状态警告图标 =====
  const statuses = activeStatuses();
  let whtml = '';
  for (const sk of statuses){
    const d = STATUS_DEFS[sk];
    whtml += `<div class="warn-ico" title="${d.name}: ${d.tip}">${d.icon}</div>`;
  }
  statusWarn.innerHTML = whtml;

  // ===== 时钟 =====
  const h = Math.floor(game.time/3600), m = Math.floor((game.time%3600)/60);
  document.getElementById('clockTime').textContent = String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
  document.getElementById('clockPhase').textContent = dayPhase();

  // ===== 环境信息 =====
  document.getElementById('envTemp').textContent = player.temp.toFixed(1)+'°';
  document.getElementById('envWeather').textContent = weatherName();
  const load = player.inventory.length + player.weapons.length;
  const loadTxt = load < 15 ? '轻' : load < 30 ? '中' : load < 45 ? '重' : '超重';
  document.getElementById('envLoad').textContent = loadTxt;

  // ===== 姿态指示 =====
  document.getElementById('stanceInd').textContent = { stand:'🧍 站立', crouch:'🧎 蹲伏', prone:'🧎‍♂️ 匍匐' }[player.stance];

  // ===== 交互提示 =====
  const hint = document.getElementById('interactHint');
  const sp = nearestLootSpot();
  const dr = nearestDrop();
  if (lootPanel.style.display==='block' || invPanel.style.display==='block'){
    hint.style.display='none';
  } else if (sp){
    hint.style.display='block';
    const map = {house:'房屋',bighouse:'房屋',military:'军营',hospital:'医院',car:'车辆',crate:'空投箱',farm:'农场',water_source:'水源'};
    hint.innerHTML = `<b>[E]</b> 搜刮 ${map[sp.kind]||'物资'}`;
  } else if (dr){
    hint.style.display='block';
    hint.innerHTML = `<b>[E]</b> 拾取 ${dr.item.name}`;
  } else {
    hint.style.display='none';
  }
}

/* ---------- 主循环 ---------- */
let lastT = performance.now();
function loop(now){
  const dt = Math.min(0.05, (now - lastT)/1000);
  lastT = now;

  if (game.state === 'playing'){
    updatePlayer(dt);
    updateZombies(dt);
    updateBandits(dt);
    updateBullets(dt);
    updateParticles(dt);
    // 清理已标记死亡的物体
    world = world.filter(o => !o._dead);
  }

  // 屏幕震动偏移
  let shakeX = 0, shakeY = 0;
  if (player.shakeT > 0){
    const m = player.shakeMag * (player.shakeT/0.25);
    shakeX = rand(-m, m); shakeY = rand(-m, m);
  }
  ctx.save();
  ctx.translate(shakeX, shakeY);

  // 渲染
  drawGround();
  drawRoads();
  drawWorld();
  drawLootSpots();
  drawDrops();
  for (const z of zombies) drawZombie(z);
  for (const b of bandits) drawBandit(b);
  if (game.state === 'playing' || game.state === 'dead') drawPlayer();
  drawBullets();
  drawParticles();
  drawAimLine();
  drawNightOverlay();
  drawWeather();
  drawStatusFilters();

  ctx.restore();

  if (game.state === 'playing'){
    drawMinimap();
    updateHUD();
  }

  requestAnimationFrame(loop);
}

/* ---------- 天气渲染（雨/雾） ---------- */
function drawWeather(){
  // 雾
  if (weather.fog > 0.05){
    ctx.fillStyle = `rgba(200,200,200,${weather.fog*0.35})`;
    ctx.fillRect(-20, -20, VW+40, VH+40);
  }
  // 雨
  if (game.rainDrops.length){
    ctx.strokeStyle = 'rgba(170,200,230,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const d of game.rainDrops){
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - d.len*0.15, d.y - d.len);
    }
    ctx.stroke();
  }
}

/* ---------- 状态滤镜（感染绿/失血红/昏迷黑） ---------- */
function drawStatusFilters(){
  // 感染：绿色滤镜
  if (player.infection > 0.2){
    ctx.fillStyle = `rgba(80,140,40,${player.infection*0.18})`;
    ctx.fillRect(-30, -30, VW+60, VH+60);
  }
  // 低血量：红色暗角
  if (player.health < 35){
    const a = (35 - player.health)/35 * 0.5;
    const g = ctx.createRadialGradient(VW/2, VH/2, VH*0.25, VW/2, VH/2, VH*0.7);
    g.addColorStop(0, 'rgba(120,0,0,0)');
    g.addColorStop(1, `rgba(120,0,0,${a})`);
    ctx.fillStyle = g;
    ctx.fillRect(-30, -30, VW+60, VH+60);
  }
  // 昏迷：渐黑
  if (player.unconsc > 0){
    const a = clamp(player.unconsc/6, 0, 1) * 0.8;
    ctx.fillStyle = `rgba(0,0,0,${a})`;
    ctx.fillRect(-30, -30, VW+60, VH+60);
  }
}

/* ---------- 启动 ---------- */
function startGame(){
  ensureAudio();
  genWorld();              // 每次新游戏重新生成地图
  resetPlayer();           // 重置所有玩家状态（含新字段）
  giveStarter();
  game.cam.x = player.x; game.cam.y = player.y;
  game.bullets=[]; game.particles=[]; game.drops=[]; game.damageNums=[]; game.corpses=[];
  game.rainDrops = [];
  game.time = 6*3600; game.kills=0; game.survived=0;
  // 重置天气
  weather.type='clear'; weather.timer=0; weather.intensity=0; weather.fog=0;
  spawnZombies(); spawnBandits();
  game.state = 'playing';
  document.getElementById('menu').classList.add('hide');
  document.getElementById('dead').style.display='none';
  document.getElementById('hud').classList.remove('hide');
  refreshWeaponBar();
  notify('幸存者，欢迎来到 Chernarus。硬核生存，活下去。', 4);
  notify('提示：被丧尸抓伤会感染，需要抗生素。受伤会出血，需要绷带。', 5);
}

document.getElementById('btnStart').onclick = startGame;
document.getElementById('btnRespawn').onclick = startGame;

// 启动渲染循环（菜单时也跑，做背景）
genWorld();
requestAnimationFrame(loop);
