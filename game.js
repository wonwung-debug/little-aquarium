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
  const PERSONALITY_MULT = { ACTIVE: 1.9, LAZY: 0.45, SHY: 1.0, CURIOUS: 1.25 };
  const FEED_REQ = [1, 3, 5, 7, 7, 7, 7];   // index = level - 1
  const MAX_LEVEL = 7;
  const HUNGER_DECAY_PER_SEC = 1 / 20;      // 20초마다 1 감소 (설계 외 임의 값)
  const FEED_GAIN = 30;
  const POOP_DAMAGE = 10;
  const CORPSE_DAMAGE = 20;
  const CORPSE_HIT_COOLDOWN = 2000;
  const EGG_HATCH_MS = 20000;               // 설계 외 임의 값
  const EGG_WARN_MS = 16000;
  const EGG_CHANCE = 0.5;
  const DECOR_TEXT = { rock: '/__\\', coral: '\\|/' };
  // 미역: 두 가닥이 한 칸 간격을 두고 사인 곡선으로 천천히 흔들린다
  const SEAWEED_H = 4;                      // 줄기 높이 (줄 수)
  const SEAWEED_GAP = 3;                   // 두 가닥 사이 간격
  const SEAWEED_PERIOD_MS = 4000;           // 한 번 흔들리는 데 걸리는 시간

  // 좌우반전 매핑 (뒤로 갈 때 스프라이트를 뒤집는다)
  const MIRROR = { '<': '>', '>': '<', '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '/': '\\', '\\': '/' };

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
  const mirror = s => [...s].reverse().map(c => MIRROR[c] || c).join('');

  /* ---------- 상태 ---------- */
  let state = newState();
  let tool = null;
  let animClock = 0;

  function newState() {
    return { fish: [], items: [], decor: [], seaweeds: [], nextId: 1 };
  }

  /* ---------- 물고기 ---------- */
  // 왼쪽을 보는 기본 모양: <눈 + 몸통×레벨 + 꼬리
  // dir > 0 (오른쪽으로 이동) 이면 좌우반전
  function fishText(f, dead = false) {
    const base = '<' + (dead ? 'x' : f.eye) + f.body.repeat(f.level) + f.tail;
    return f.dir < 0 ? base : mirror(base);
  }
  const fishW = f => cellWidth(fishText(f));

  // 알에서 부화할 때만 호출된다
  function makeFish(x, y) {
    const used = new Set(state.fish.map(f => f.sig));
    let a = null;
    for (let i = 0; i < 500 && !a; i++) {
      const eye = pick(EYES);
      const body = pick(BODY_CHARS);
      const tail = pick(TAILS);
      const sig = eye + body + tail;
      if (!used.has(sig)) a = { eye, body, tail, sig };
    }
    if (!a) return null;
    const f = {
      id: state.nextId++,
      name: pick(NAMES),
      ...a,
      x: 0,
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
    f.x = clamp(x, 0, COLS - fishW(f));
    return f;
  }

  // 성격별로 머무는 높이. SHY는 어항 중간~바닥 위, 나머지는 어항 전체
  const MID_Y = Math.floor(ROWS / 2);
  function pickSwimY(f) {
    return f.personality === 'SHY' ? ri(MID_Y, REST_Y - 1) : ri(2, REST_Y - 1);
  }

  // 가로로 직진하고, 벽에 닿으면 방향을 바꾸고 스프라이트를 뒤집는다.
  // 세로로는 정해진 높이까지 천천히 올라가거나 내려간다.
  function moveFish(f, s) {
    if (f.swimY === undefined || Math.random() < 0.002) f.swimY = pickSwimY(f);
    if (f.y !== f.swimY && Math.random() < 0.08) f.y += Math.sign(f.swimY - f.y);
    const w = fishW(f);
    f.x += f.dir * f.speed * PERSONALITY_MULT[f.personality] * s;
    if (f.x <= 0) { f.x = 0; f.dir = 1; }
    if (f.x >= COLS - w) { f.x = COLS - w; f.dir = -1; }
  }

  // 먹이가 물고기의 줄을 지나면서 몸에 닿으면 먹는다
  function tryEat(f) {
    const rect = { x: Math.round(f.x), y: f.y, w: fishW(f) };
    for (const it of state.items) {
      if (it.kind !== 'food' || it.gone) continue;
      if (hit({ x: it.x, y: it.y, w: 1 }, rect)) {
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
      if (f.level >= 5 && Math.random() < EGG_CHANCE) layEgg(f);
    }
  }

  function killFish(f) {
    state.fish = state.fish.filter(x => x !== f);
    const corpse = makeItem('corpse', Math.round(f.x), f.y, fishText(f, true), 1.5);
    state.items.push(corpse);
  }

  /* ---------- 떨어지는 물건 (배설물, 먹이, 알, 시체) ---------- */
  function makeItem(kind, x, y, text, fall) {
    return { id: state.nextId++, kind, x: Math.round(x), y: Math.round(y), text, fall, acc: 0, age: 0 };
  }

  function layEgg(f) {
    const w = fishW(f);
    state.items.push(makeItem('egg', f.x + w / 2 - 2, f.y, '(EGG)', 2));
  }

  // 똥은 꼬리 쪽에서 생성되며 숫자 한 글자만 쓴다
  function spawnPoop(f) {
    const w = fishW(f);
    // 왼쪽을 보면 꼬리는 오른쪽, 오른쪽을 보면 꼬리는 왼쪽
    const tailX = f.dir < 0 ? Math.round(f.x) + w - 1 : Math.round(f.x);
    const p = makeItem('poop', tailX, f.y, String(ri(0, 9)), 3);
    p.src = f.id; // 자기 똥에는 맞지 않음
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

  // 배설물 · 시체 충돌과 알 부화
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
      if (it.gone || it.kind !== 'egg') continue;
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

  /* ---------- 장식 ---------- */
  function placeSeaweed(col) {
    const x = clamp(col, 1, COLS - SEAWEED_GAP - 2);
    if (state.seaweeds.some(s => Math.abs(s.x - x) <= SEAWEED_GAP)) return;
    state.seaweeds.push({ x });
  }

  function placeDecor(kind, col) {
    const text = DECOR_TEXT[kind];
    const w = cellWidth(text);
    const x = clamp(col - Math.floor(w / 2), 0, COLS - w);
    for (const d of state.decor) {
      if (x < d.x + d.w && d.x < x + w) return;
    }
    state.decor.push({ kind, x, y: REST_Y, text, w });
  }

  function removeAt(col, row) {
    const swIdx = state.seaweeds.findIndex(s =>
      row >= REST_Y - SEAWEED_H + 1 && row <= REST_Y && col >= s.x - 1 && col <= s.x + SEAWEED_GAP + 1);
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
  }

  // 미역 한 가닥: 뿌리는 고정, 위로 갈수록 크게 휘어진다.
  // 아래 칸 대비 오른쪽으로 꺾이면 '/', 왼쪽이면 '\', 그대로면 휜 방향에 따라 ( 또는 )
  function drawSeaweed(grid, baseX, phase) {
    const t = (animClock / SEAWEED_PERIOD_MS) * Math.PI * 2 + phase;
    let prev = 0;
    for (let r = 0; r < SEAWEED_H; r++) {
      const k = r / (SEAWEED_H - 1);
      const off = Math.round(k * 1.3 * Math.sin(t - r * 0.5));
      let ch;
      if (off > prev) ch = '/';
      else if (off < prev) ch = '\\';
      else ch = r % 2 ? ')' : '(';
      put(grid, baseX + off, REST_Y - r, ch);
      prev = off;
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

    for (const sw of state.seaweeds) {
      drawSeaweed(grid, sw.x, sw.x * 0.7);
      drawSeaweed(grid, sw.x + SEAWEED_GAP, sw.x * 0.7 + 0.6);
    }
    for (const d of state.decor) put(grid, d.x, d.y, d.text);
    for (const it of state.items) put(grid, it.x, it.y, it.text);
    for (const f of state.fish) {
      put(grid, Math.round(f.x), f.y, fishText(f));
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
    el.querySelector('.speed').textContent = `SPEED: ${(f.speed * PERSONALITY_MULT[f.personality]).toFixed(1)}`;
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
      if (!empty) list.insertAdjacentHTML('beforeend', '<p class="empty">살아 있는 물고기가 없습니다. ADD FISH를 눌러 알을 떨어뜨리세요.</p>');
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
      // 예전 저장 데이터의 장식 모양을 새 모양으로 바꾼다
      for (const dc of state.decor) {
        if (DECOR_TEXT[dc.kind] && dc.text !== DECOR_TEXT[dc.kind]) {
          dc.text = DECOR_TEXT[dc.kind];
          dc.w = cellWidth(dc.text);
          dc.x = clamp(dc.x, 0, COLS - dc.w);
        }
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function resetAll() {
    state = newState();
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
      // 알이 위에서 떨어지고, 바닥에 안착한 뒤 부화하면 물고기가 된다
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
      save();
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

    load(); // 처음에는 빈 어항으로 시작한다
    bindEvents();
    render();
    renderInfo();

    setInterval(() => { tick(); render(); }, TICK_MS);
    setInterval(renderInfo, 500);
    setInterval(save, 3000);
  }

  init();
})();
