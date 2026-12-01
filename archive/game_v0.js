(() => {
  'use strict';

  /* ---------- 설정 ---------- */
  const COLS = 48;
  const ROWS = 14;
  const FLOOR = ROWS - 1;        // 모래 줄 (고정)
  const REST_Y = FLOOR - 1;      // 물건이 안착하는 줄
  const TICK_MS = 100;
  const SAVE_KEY = 'little-aquarium-v1';
  const THEME_KEY = 'little-aquarium-theme';

  const EYES = ['o', '°', '@', '•', '*', 'ó', 'ô', 'ő', 'ø'];
  const BODY_CHARS = [')', '}', ']', '\\', '|'];
  const TAILS = ['彡', '><'];
  const NAMES = ['MINT', 'DOT', 'NEMO', 'BUBBLE', 'PIP', 'KOI', 'MOCHI', 'RIO', 'SUNNY', 'TOFU'];
  const POOP_CHARS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '#', '%', '?', '!', '&', '¥', '$', '₩', '+'];
  const PERSONALITY_MULT = { ACTIVE: 1.9, LAZY: 0.45, SHY: 1.0, CURIOUS: 1.25 };
  const FEED_REQ = [1, 3, 5, 7, 7, 7, 7];   // index = level - 1
  const MAX_LEVEL = 7;
  const START_FISH = 3;
  const HUNGER_DECAY_PER_SEC = 1 / 20;      // 20초마다 1 감소 (설계 외 임의 값)
  const FEED_GAIN = 30;
  const POOP_DAMAGE = 10;
  const CORPSE_DAMAGE = 20;
  const CORPSE_HIT_COOLDOWN = 2000;
  const EGG_HATCH_MS = 20000;
  const EGG_WARN_MS = 16000;
  const EGG_CHANCE = 0.5;
  const SEAWEED_FRAMES = {
    A: [')', ' (', ')'],
    B: [' (', ')', ' ('],
    C: ['(', ' )', '('],
  };
  const SEAWEED_ORDER = ['B', 'C', 'A'];
  const SEAWEED_STEP_MS = 500;

  /* ---------- 유틸 ---------- */
  const $ = id => document.getElementById(id);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const ri = (a, b) => Math.floor(rnd(a, b + 1));
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // 전각 문자(彡 등)는 격자에서 2칸을 차지하도록 뒤에 빈 칸을 넣는다
  const isWide = ch => /[　-鿿＀-￯]/.test(ch);
  const cellsOf = str => {
    const out = [];
    for (const ch of str) { out.push(ch); if (isWide(ch)) out.push(''); }
    return out;
  };
  const cellWidth = str => cellsOf(str).length;
  const hit = (a, b) => a.y === b.y && a.x < b.x + b.w && b.x < a.x + a.w;

  /* ---------- 상태 ---------- */
  let state = newState();
  let tool = null;
  let animStep = 0;
  let animClock = 0;

  function newState() {
    return { fish: [], items: [], decor: [], seaweeds: [], nextId: 1 };
  }

  /* ---------- 물고기 ---------- */
  function fishText(f, dead = false) {
    return '<' + (dead ? 'x' : f.eye) + f.body.repeat(f.len) + f.tail;
  }
  const fishW = f => cellWidth(fishText(f));

  // 외형 조합이 살아 있는 물고기와 겹치지 않도록 생성
  function makeFish(x, y) {
    const used = new Set(state.fish.map(f => f.sig));
    let a = null;
    for (let i = 0; i < 500 && !a; i++) {
      const eye = pick(EYES);
      const body = pick(BODY_CHARS);
      const tail = pick(TAILS);
      const len = ri(1, 7);
      const sig = eye + body + tail + len;
      if (!used.has(sig)) a = { eye, body, tail, len, sig };
    }
    if (!a) return null;
    const w = cellWidth('<' + a.eye + a.body.repeat(a.len) + a.tail);
    return {
      id: state.nextId++,
      name: pick(NAMES),
      ...a,
      x: clamp(x, 0, COLS - w),
      y: clamp(y, 1, REST_Y),
      dir: Math.random() < 0.5 ? -1 : 1,
      speed: rnd(1, 2.5),
      personality: pick(Object.keys(PERSONALITY_MULT)),
      level: 1,
      exp: 0,
      hp: 100,
      hunger: 100,
      hurtCd: 0,
      poopTimer: rnd(8000, 20000),
    };
  }

  function moveFish(f, s) {
    const w = fishW(f);
    const cx = f.x + w / 2;
    let targetX = null;
    let targetY = null;

    if (f.hunger < 70) {
      const food = nearestFood(cx, f.y);
      if (food) { targetX = food.x; targetY = food.y; }
    }
    if (targetX === null && f.personality === 'SHY' && state.seaweeds.length) {
      let best = null;
      for (const sw of state.seaweeds) {
        if (!best || Math.abs(sw.x - cx) < Math.abs(best.x - cx)) best = sw;
      }
      targetX = best.x + 1;
    }

    if (targetX !== null) {
      if (Math.abs(targetX - cx) > 1) f.dir = targetX > cx ? 1 : -1;
    } else {
      const flip = f.personality === 'CURIOUS' ? 0.02 : 0.006;
      if (Math.random() < flip) f.dir = -f.dir;
    }

    f.x += f.dir * f.speed * PERSONALITY_MULT[f.personality] * s;
    if (f.x < 0) { f.x = 0; f.dir = 1; }
    if (f.x > COLS - w) { f.x = COLS - w; f.dir = -1; }

    if (targetY !== null && f.y !== targetY) {
      if (Math.random() < 0.3) f.y += Math.sign(targetY - f.y);
    } else if (Math.random() < (f.personality === 'CURIOUS' ? 0.05 : 0.01)) {
      f.y += Math.random() < 0.5 ? -1 : 1;
    }
    f.y = clamp(f.y, 1, REST_Y);
  }

  function nearestFood(cx, y) {
    let best = null;
    let bestD = Infinity;
    for (const it of state.items) {
      if (it.kind !== 'food') continue;
      const dx = Math.abs(it.x - cx);
      if (dx > 25) continue;
      const d = dx + Math.abs(it.y - y) * 2;
      if (d < bestD) { bestD = d; best = it; }
    }
    return best;
  }

  function tryEat(f) {
    const w = fishW(f);
    const cx = f.x + w / 2;
    for (const it of state.items) {
      if (it.kind !== 'food' || it.gone) continue;
      if (Math.abs(it.y - f.y) <= 1 && Math.abs(it.x - cx) <= 2) {
        it.gone = true;
        f.hunger = Math.min(100, f.hunger + FEED_GAIN);
        gainExp(f);
        return;
      }
    }
  }

  function gainExp(f) {
    f.exp++;
    if (f.level < MAX_LEVEL && f.exp >= FEED_REQ[f.level - 1]) {
      f.exp = 0;
      f.level++;
      f.len++;
      if (f.level >= 5 && Math.random() < EGG_CHANCE) layEgg(f);
    }
  }

  function killFish(f) {
    state.fish = state.fish.filter(x => x !== f);
    const corpse = makeItem('corpse', f.x, f.y, fishText(f, true), 1.5);
    state.items.push(corpse);
  }

  /* ---------- 떨어지는 물건 (배설물, 먹이, 알, 시체) ---------- */
  function makeItem(kind, x, y, text, fall) {
    return { id: state.nextId++, kind, x: Math.round(x), y: Math.round(y), text, fall, acc: 0, age: 0 };
  }

  function layEgg(f) {
    state.items.push(makeItem('egg', f.x + fishW(f) / 2, f.y, '(EGG)', 2));
  }

  function spawnPoop(f) {
    const p = makeItem('poop', f.x + fishW(f) / 2, f.y, pick(POOP_CHARS), 3);
    p.src = f.id; // 자기 자신에게는 데미지를 주지 않음
    state.items.push(p);
  }

  // 아래로 떨어뜨리고, 바닥이나 장식물 · 쌓인 물건 위에 안착시킨다
  function settleItems(s) {
    const occ = new Set();
    for (const d of state.decor) for (let i = 0; i < d.w; i++) occ.add(`${d.x + i},${REST_Y}`);
    const blockedAt = (x, y, w) => {
      for (let i = 0; i < w; i++) if (occ.has(`${x + i},${y}`)) return true;
      return false;
    };
    const sorted = [...state.items].sort((a, b) => b.y - a.y);
    for (const it of sorted) {
      const w = cellWidth(it.text);
      if (it.y >= REST_Y || blockedAt(it.x, it.y + 1, w)) {
        it.acc = 0;
        for (let i = 0; i < w; i++) occ.add(`${it.x + i},${it.y}`);
        continue;
      }
      it.acc += s * it.fall;
      while (it.acc >= 1 && it.y < REST_Y && !blockedAt(it.x, it.y + 1, w)) {
        it.y++;
        it.acc -= 1;
      }
    }
  }

  // 배설물 · 시체 · 알 충돌과 알 부화/시체 소멸
  function hazards(dt) {
    const fishRects = state.fish.map(f => ({ f, x: Math.round(f.x), y: f.y, w: fishW(f) }));

    for (const it of state.items) {
      if (it.gone) continue;
      const rect = { x: it.x, y: it.y, w: cellWidth(it.text) };

      if (it.kind === 'poop') {
        for (const fr of fishRects) {
          if (fr.f.id === it.src) continue;
          if (hit(rect, fr)) {
            fr.f.hp -= POOP_DAMAGE;
            it.gone = true;
            break;
          }
        }
        if (it.gone) continue;
        // 배설물이 알에 맞으면 (XXX)로 변해 일반 배설물처럼 취급
        for (const e of state.items) {
          if (e.kind === 'egg' && !e.gone && hit(rect, { x: e.x, y: e.y, w: cellWidth(e.text) })) {
            e.kind = 'poop';
            e.text = '(XXX)';
            e.fall = 3;
            e.acc = 0;
            it.gone = true;
            break;
          }
        }
      } else if (it.kind === 'corpse') {
        for (const fr of fishRects) {
          if (fr.f.hurtCd <= 0 && hit(rect, fr)) {
            fr.f.hp -= CORPSE_DAMAGE;
            fr.f.hurtCd = CORPSE_HIT_COOLDOWN;
          }
        }
      }
    }

    for (const it of state.items) {
      if (it.gone) continue;
      if (it.kind === 'egg') {
        it.age += dt;
        if (it.age >= EGG_HATCH_MS) {
          it.gone = true;
          const nf = makeFish(it.x, it.y);
          if (nf) state.fish.push(nf);
        } else if (it.age >= EGG_WARN_MS) {
          it.text = '<O>';
        }
      }
    }
  }

  /* ---------- 장식 ---------- */
  function placeSeaweed(col) {
    const x = clamp(col, 0, COLS - 2);
    if (state.seaweeds.some(s => s.x === x)) return;
    state.seaweeds.push({ x });
  }

  function placeDecor(kind, col) {
    const text = kind === 'rock' ? '[==]' : '*Y*';
    const w = cellWidth(text);
    const x = clamp(col - Math.floor(w / 2), 0, COLS - w);
    for (const d of state.decor) {
      if (x < d.x + d.w && d.x < x + w) return;
    }
    state.decor.push({ kind, x, y: REST_Y, text, w });
  }

  function removeAt(col, row) {
    const swIdx = state.seaweeds.findIndex(s =>
      row >= REST_Y - 2 && row <= REST_Y && col >= s.x && col <= s.x + 1);
    if (swIdx >= 0) { state.seaweeds.splice(swIdx, 1); return; }
    const dIdx = state.decor.findIndex(d =>
      row === REST_Y && col >= d.x && col < d.x + d.w);
    if (dIdx >= 0) state.decor.splice(dIdx, 1);
  }

  /* ---------- 시뮬레이션 ---------- */
  function tick() {
    const dt = TICK_MS;
    const s = dt / 1000;

    for (const f of state.fish) {
      f.hurtCd = Math.max(0, f.hurtCd - dt);
      moveFish(f, s);
    }
    for (const f of state.fish) tryEat(f);

    settleItems(s);
    hazards(dt);

    for (const f of state.fish) {
      f.hunger = Math.max(0, f.hunger - HUNGER_DECAY_PER_SEC * s);
      f.poopTimer -= dt;
      if (f.poopTimer <= 0) {
        f.poopTimer = rnd(8000, 20000);
        spawnPoop(f);
      }
    }

    for (const f of [...state.fish]) {
      if (f.hp <= 0 || f.hunger <= 0) killFish(f);
    }

    state.items = state.items.filter(i => !i.gone);

    animClock += dt;
    if (animClock >= SEAWEED_STEP_MS) {
      animClock -= SEAWEED_STEP_MS;
      animStep++;
    }
  }

  /* ---------- 렌더링 ---------- */
  function put(grid, x, y, text) {
    if (y < 0 || y >= ROWS) return;
    const cells = cellsOf(text);
    for (let i = 0; i < cells.length; i++) {
      const cx = x + i;
      if (cx >= 0 && cx < COLS) grid[y][cx] = cells[i];
    }
  }

  function render() {
    const grid = [];
    for (let y = 0; y < ROWS; y++) grid.push(Array(COLS).fill(' '));
    for (let x = 0; x < COLS; x++) {
      grid[0][x] = '~';
      grid[FLOOR][x] = x % 2 === 0 ? '.' : ' ';
    }

    const frame = SEAWEED_FRAMES[SEAWEED_ORDER[animStep % SEAWEED_ORDER.length]];
    for (const sw of state.seaweeds) {
      frame.forEach((txt, i) => put(grid, sw.x, REST_Y - 2 + i, txt));
    }
    for (const d of state.decor) put(grid, d.x, d.y, d.text);
    for (const it of state.items) put(grid, it.x, it.y, it.text);
    for (const f of state.fish) {
      const x = clamp(Math.round(f.x), 0, COLS - fishW(f));
      put(grid, x, f.y, fishText(f));
    }

    $('tank').textContent = grid.map(r => r.join('')).join('\n');
  }

  /* ---------- 물고기 정보 패널 ---------- */
  const infoCards = new Map();

  function buildCard(f) {
    const el = document.createElement('div');
    el.className = 'card';
    el.innerHTML = `
      <div class="cardTop"><input class="nameInput" maxlength="12"><span class="sprite"></span></div>
      <div class="stats"><span class="lv"></span><span class="hp"></span><span class="hunger"></span></div>
      <div class="stats"><span class="speed"></span><span class="pers"></span></div>`;
    const input = el.querySelector('.nameInput');
    input.addEventListener('change', () => {
      f.name = input.value.trim() || f.name;
      input.value = f.name;
      save();
    });
    return el;
  }

  function updateCard(el, f) {
    el.querySelector('.sprite').textContent = fishText(f);
    el.querySelector('.lv').textContent = `LV.${f.level}${f.level === MAX_LEVEL ? ' (MAX)' : ''}`;
    el.querySelector('.hp').textContent = `HP ${Math.max(0, Math.round(f.hp))}`;
    el.querySelector('.hunger').textContent = `HUNGER ${Math.round(f.hunger)}`;
    el.querySelector('.speed').textContent = `SPEED: ${f.speed.toFixed(1)}`;
    el.querySelector('.pers').textContent = `PERSONALITY: ${f.personality}`;
    const input = el.querySelector('.nameInput');
    if (document.activeElement !== input && input.value !== f.name) input.value = f.name;
  }

  function renderInfo() {
    const list = $('fishList');
    const alive = new Set(state.fish.map(f => f.id));
    for (const [id, el] of infoCards) {
      if (!alive.has(id)) { el.remove(); infoCards.delete(id); }
    }
    const empty = list.querySelector('.empty');
    if (!state.fish.length) {
      if (!empty) list.insertAdjacentHTML('beforeend', '<p class="empty">살아 있는 물고기가 없습니다.</p>');
      return;
    }
    if (empty) empty.remove();
    for (const f of state.fish) {
      let el = infoCards.get(f.id);
      if (!el) {
        el = buildCard(f);
        infoCards.set(f.id, el);
        list.appendChild(el);
      }
      updateCard(el, f);
    }
  }

  /* ---------- 저장 / 불러오기 ---------- */
  function save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state));
    } catch (e) { /* 저장 공간 문제는 무시 */ }
  }

  function load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!d || !Array.isArray(d.fish)) return false;
      state = { ...newState(), ...d };
      return true;
    } catch (e) {
      return false;
    }
  }

  // 시간은 접속 중에만 진행하므로 오프라인 동안의 변화는 계산하지 않는다
  function spawnStart() {
    for (let i = 0; i < START_FISH; i++) {
      const f = makeFish(ri(0, COLS - 8), ri(3, REST_Y));
      if (f) state.fish.push(f);
    }
  }

  function resetAll() {
    state = newState();
    spawnStart();
    infoCards.clear();
    $('fishList').innerHTML = '';
    save();
    render();
    renderInfo();
  }

  /* ---------- 이벤트 ---------- */
  function setTool(name) {
    tool = tool === name ? null : name;
    document.querySelectorAll('.tool').forEach(b => {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    const hints = {
      plant: '미역을 심을 위치를 클릭하세요.',
      rock: '바위를 놓을 위치를 클릭하세요.',
      coral: '산호를 놓을 위치를 클릭하세요.',
      remove: '제거할 장식을 클릭하세요.',
    };
    $('hint').textContent = tool ? hints[tool] : '장식을 고른 뒤 어항을 클릭하세요.';
  }

  function bindEvents() {
    document.querySelectorAll('.tool').forEach(b => {
      b.addEventListener('click', () => setTool(b.dataset.tool));
    });

    $('tank').addEventListener('click', e => {
      if (!tool) return;
      const r = $('tank').getBoundingClientRect();
      const col = Math.floor((e.clientX - r.left) / (r.width / COLS));
      const row = Math.floor((e.clientY - r.top) / (r.height / ROWS));
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return;
      if (tool === 'plant') placeSeaweed(col);
      else if (tool === 'rock') placeDecor('rock', col);
      else if (tool === 'coral') placeDecor('coral', col);
      else if (tool === 'remove') removeAt(col, row);
      save();
      render();
    });

    $('addFishBtn').addEventListener('click', () => {
      // 버튼을 누르면 위에서 알이 떨어지고, 부화하면 새 물고기가 된다
      state.items.push(makeItem('egg', ri(0, COLS - 5), 1, '(EGG)', 2));
      save();
      render();
    });

    $('cleanBtn').addEventListener('click', () => {
      // 배설물과 시체를 모두 제거
      state.items = state.items.filter(i => i.kind !== 'poop' && i.kind !== 'corpse');
      save();
      render();
    });

    $('feedBtn').addEventListener('click', () => {
      state.items.push(makeItem('food', ri(0, COLS - 1), 1, '.', 2.5));
      render();
    });

    $('resetBtn').addEventListener('click', () => {
      if (window.confirm('어항을 초기화할까요? 모든 물고기와 장식이 사라집니다.')) resetAll();
    });

    $('themeBtn').addEventListener('click', () => {
      document.body.classList.toggle('dark');
      try {
        localStorage.setItem(THEME_KEY, document.body.classList.contains('dark') ? 'dark' : 'light');
      } catch (e) { /* 무시 */ }
    });

    window.addEventListener('pagehide', save);
  }

  function init() {
    try {
      if (localStorage.getItem(THEME_KEY) === 'dark') document.body.classList.add('dark');
    } catch (e) { /* 무시 */ }

    if (!load()) spawnStart();
    bindEvents();
    render();
    renderInfo();

    setInterval(() => { tick(); render(); }, TICK_MS);
    setInterval(renderInfo, 500);
    setInterval(save, 3000);
  }

  init();
})();
