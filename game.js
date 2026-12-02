(() => {
  'use strict';

  /* ---------- 설정 ---------- */
  const COLS = 48;
  const ROWS = 14;
  const FLOOR = ROWS - 1;        // 모래 줄 (고정, 화면에는 그리지 않음)
  const VIEW_ROWS = FLOOR;       // 화면에 보이는 줄 수 (0 ~ REST_Y)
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
  const BREED_LEVEL = 5;                    // 이 레벨 이상이면 번식 가능
  // 장식 모양 (위 줄부터). 공백 칸은 비어 있는 칸으로 취급한다
  const DECOR_LINES = {
    rock: [' __ ', '/__\\'],
    coral: ['\\|/'],
  };
  const DECOR_TOP_LIMIT = 3;                // 장식을 이 줄보다 높게 쌓지 않는다
  // 미역: ( 와 ) 를 반 줄씩 겹쳐 쌓은 한 가닥. 두 프레임을 번갈아 흔들린다
  const SEAWEED_PIECES = 9;                 // 겹쳐 쌓는 글자 수 (약 3.5줄 높이)
  const SEAWEED_H = 4;                      // 제거 판정용 높이 (격자 줄 수)
  const SEAWEED_STEP_MS = 700;              // 프레임 전환 간격
  const ROW_EM = 1.35;                      // #tank 의 line-height 와 같아야 한다

  // 성격별 주 활동층(줄 범위), 세로 속도(줄/초), 목표 높이를 바꾸는 빈도(회/초)
  const HABITAT = {
    ACTIVE:  { top: 1, bottom: REST_Y - 1, vSpeed: 4,   retarget: 0.6 },
    CURIOUS: { top: 2, bottom: REST_Y - 1, vSpeed: 2.5, retarget: 0.35 },
    LAZY:    { top: 5, bottom: REST_Y - 2, vSpeed: 1,   retarget: 0.1 },
    SHY:     { top: Math.ceil(ROWS * 0.65), bottom: REST_Y - 1, vSpeed: 1.5, retarget: 0.2 },
  };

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
  // 죽으면 눈은 x, 몸통은 - 로 바뀐다
  function fishText(f) {
    const base = f.dead
      ? '<x' + '-'.repeat(f.level) + f.tail
      : '<' + f.eye + f.body.repeat(f.level) + f.tail;
    return f.dir < 0 ? base : mirror(base);
  }
  const fishW = f => cellWidth(fishText(f));
  const living = () => state.fish.filter(f => !f.dead);

  // 알에서 부화할 때만 호출된다. genes 가 있으면(번식 알) 그 외형을 그대로 쓴다
  function makeFish(x, y, genes) {
    let a = null;
    if (genes) {
      a = { ...genes, sig: genes.eye + genes.body + genes.tail };
    } else {
      const used = new Set(living().map(f => f.sig));
      for (let i = 0; i < 500 && !a; i++) {
        const eye = pick(EYES);
        const body = pick(BODY_CHARS);
        const tail = pick(TAILS);
        const sig = eye + body + tail;
        if (!used.has(sig)) a = { eye, body, tail, sig };
      }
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

  function pickSwimY(f) {
    const h = HABITAT[f.personality];
    return ri(h.top, h.bottom);
  }

  // 가장 가까운 먹이 (가로 거리 + 세로 거리 가중)
  function nearestFood(f) {
    const cx = f.x + fishW(f) / 2;
    let best = null;
    let bestD = Infinity;
    for (const it of state.items) {
      if (it.kind !== 'food' || it.gone) continue;
      const d = Math.abs(it.x - cx) + Math.abs(it.y - f.y) * 2;
      if (d < bestD) { bestD = d; best = it; }
    }
    return best;
  }

  // 먹이가 있으면 먹이를 향해 헤엄친다.
  // 먹이가 없으면 성격별 주 활동층 안에서 목표 높이를 바꿔 가며 위아래로 오간다.
  function moveFish(f, s) {
    const h = HABITAT[f.personality];
    const w = fishW(f);
    const cx = f.x + w / 2;
    const food = state.viewMode ? null : nearestFood(f); // 관상 모드에서는 먹이를 쫓지 않는다
    let targetY;
    let moveX = true;

    if (food) {
      targetY = food.y;
      const dx = food.x + 0.5 - cx;
      if (Math.abs(dx) > 1) f.dir = dx > 0 ? 1 : -1;
      else moveX = false; // 먹이 바로 위·아래에 오면 세로로만 움직인다
    } else {
      if (f.swimY === undefined || f.swimY < h.top || f.swimY > h.bottom ||
          Math.random() < h.retarget * s) {
        f.swimY = pickSwimY(f);
      }
      targetY = f.swimY;
      if (Math.random() < 0.004) f.dir = -f.dir;
    }

    // 세로 이동: 먹이를 쫓을 때는 조금 더 빠르게
    const vSpeed = food ? Math.max(h.vSpeed, 2.5) : h.vSpeed;
    f.vAcc = (f.vAcc || 0) + vSpeed * s;
    if (f.y !== targetY && f.vAcc >= 1) {
      f.y += Math.sign(targetY - f.y);
      f.vAcc = 0;
    } else if (f.y === targetY) {
      f.vAcc = 0;
    }
    f.y = clamp(f.y, 1, REST_Y);

    if (moveX) f.x += f.dir * f.speed * PERSONALITY_MULT[f.personality] * s;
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
      f.hp = 100; // 레벨업할 때마다 체력 회복
    }
  }

  // 죽은 물고기는 목록에 남겨 상태창에 DEAD 로 표시하고, 시체는 떨어지는 물건이 된다.
  // CLEAN 으로 시체를 치우면 목록에서도 사라진다.
  function killFish(f) {
    f.dead = true;
    f.hp = 0;
    f.breedPick = false;
    const corpse = makeItem('corpse', Math.round(f.x), f.y, fishText(f), 1.5);
    corpse.fid = f.id;
    state.items.push(corpse);
  }

  /* ---------- 번식 ---------- */
  const canBreed = f => !f.dead && f.level >= BREED_LEVEL;

  // 두 부모에게서 눈·몸통·꼬리를 하나씩 물려받은 알을 두 부모 사이에 바로 낳는다
  function breed(a, b) {
    const from = () => (Math.random() < 0.5 ? a : b);
    const genes = { eye: from().eye, body: from().body, tail: from().tail };
    const x = (a.x + fishW(a) / 2 + b.x + fishW(b) / 2) / 2 - 2;
    const y = Math.min(a.y, b.y);
    const egg = makeItem('egg', clamp(x, 0, COLS - 5), y, '(EGG)', 2);
    egg.genes = genes;
    state.items.push(egg);
  }

  /* ---------- 떨어지는 물건 (배설물, 먹이, 알, 시체) ---------- */
  function makeItem(kind, x, y, text, fall) {
    return { id: state.nextId++, kind, x: Math.round(x), y: Math.round(y), text, fall, acc: 0, age: 0 };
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
    for (const d of state.decor) for (const c of decorCells(d)) occ.add(`${c.x},${c.y}`);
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
    const fishRects = living().map(f => ({ f, x: Math.round(f.x), y: f.y, w: fishW(f) }));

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
        const nf = makeFish(it.x, it.y, it.genes);
        if (nf) state.fish.push(nf);
      } else if (it.age >= EGG_WARN_MS) {
        it.text = '<O>';
      }
    }
  }

  /* ---------- 장식 ---------- */
  function placeSeaweed(col) {
    const x = clamp(col, 0, COLS - 2);
    if (state.seaweeds.some(s => Math.abs(s.x - x) < 2)) return;
    state.seaweeds.push({ x });
  }

  // 장식이 차지하는 칸 목록 (공백 제외). d.y 는 맨 아래 줄
  // soft: 맨 아래 줄이 아닌 '_' (돌 뚜껑). 글자 칸의 아래쪽에 그려지므로
  // 다른 장식이 이 칸에 겹쳐 올라가야 딱 붙어 보인다
  function decorCells(d) {
    const cells = [];
    const h = d.lines.length;
    d.lines.forEach((line, i) => {
      [...line].forEach((ch, j) => {
        if (ch !== ' ') cells.push({ x: d.x + j, y: d.y - h + 1 + i, soft: ch === '_' && i < h - 1 });
      });
    });
    return cells;
  }

  function makeDecor(kind, x) {
    const lines = DECOR_LINES[kind];
    const w = Math.max(...lines.map(cellWidth));
    return { kind, x: clamp(x, 0, COLS - w), y: REST_Y, lines, w };
  }

  // 아래쪽 장식부터 차례로 내려놓아, 바닥이나 다른 장식 위에 쌓이게 한다.
  // 장식을 지우면 위에 있던 장식도 다시 내려앉는다.
  function settleDecor() {
    const occ = new Set();
    const placed = [];
    const sorted = [...state.decor].sort((a, b) => b.y - a.y);
    for (const d of sorted) {
      let y = REST_Y;
      // 놓을 장식의 칸이 이미 놓인 장식의 단단한 칸과 겹치지 않는 가장 낮은 위치
      const fits = yy => decorCells({ ...d, y: yy }).every(c => c.soft || !occ.has(`${c.x},${c.y}`));
      while (y >= DECOR_TOP_LIMIT && !fits(y)) y--;
      if (y < DECOR_TOP_LIMIT) continue; // 너무 높으면 버린다
      d.y = y;
      for (const c of decorCells(d)) if (!c.soft) occ.add(`${c.x},${c.y}`);
      placed.push(d);
    }
    state.decor = placed;
  }

  function placeDecor(kind, col) {
    const lines = DECOR_LINES[kind];
    const w = Math.max(...lines.map(cellWidth));
    const d = makeDecor(kind, col - Math.floor(w / 2));
    d.y = -99; // 정렬상 맨 마지막(가장 위)으로 내려놓는다
    state.decor.push(d);
    settleDecor();
  }

  // 미역 뿌리가 놓이는 줄: 그 두 칸 아래에 있는 가장 높은 장식 위.
  // 돌 뚜껑('_')은 겹쳐 올라갈 수 있는 칸이라 뚜껑 줄에 뿌리를 둔다.
  // 장식이 바뀌면 자동으로 따라 내려간다.
  function seaweedBase(x) {
    let top = REST_Y + 1;
    for (const d of state.decor) {
      for (const c of decorCells(d)) {
        if (!c.soft && (c.x === x || c.x === x + 1)) top = Math.min(top, c.y);
      }
    }
    return top - 1;
  }

  function removeAt(col, row) {
    const swIdx = state.seaweeds.findIndex(s => {
      const base = seaweedBase(s.x);
      return row >= base - SEAWEED_H + 1 && row <= base && col >= s.x && col <= s.x + 1;
    });
    if (swIdx >= 0) { state.seaweeds.splice(swIdx, 1); return; }
    // 클릭한 칸이 장식의 범위(뚜껑 포함 사각형) 안이면 제거
    const dIdx = state.decor.findIndex(d =>
      col >= d.x && col < d.x + d.w && row <= d.y && row > d.y - d.lines.length);
    if (dIdx >= 0) {
      state.decor.splice(dIdx, 1);
      settleDecor();
    }
  }

  /* ---------- 시뮬레이션 ---------- */
  function tick() {
    const dt = TICK_MS;
    const s = dt / 1000;

    for (const f of living()) {
      f.hurtCd = Math.max(0, f.hurtCd - dt);
      moveFish(f, s);
    }
    settleItems(s);

    // 관상 모드: 이동과 미역·낙하만 진행하고, 먹기·충돌·배고픔·배설물·알 부화·사망은 멈춘다
    if (state.viewMode) {
      animClock += dt;
      return;
    }

    for (const f of living()) tryEat(f);
    hazards(dt);

    for (const f of living()) {
      f.hunger = Math.max(0, f.hunger - HUNGER_DECAY_PER_SEC * s);
      f.poopTimer -= dt;
      if (f.poopTimer <= 0) {
        f.poopTimer = rnd(8000, 20000);
        spawnPoop(f);
      }
    }

    for (const f of living()) {
      if (f.hp <= 0 || f.hunger <= 0) killFish(f);
    }

    state.items = state.items.filter(i => !i.gone);

    animClock += dt;
  }

  // 미역은 격자와 별도의 레이어에 그린다. 줄 간격을 좁혀 글자가 겹치므로 굽은 선처럼 보인다.
  //  프레임 0:  (     프레임 1: )
  //            )                (
  //             (               )  ...
  function seaweedText(frame) {
    const lines = [];
    for (let i = 0; i < SEAWEED_PIECES; i++) {
      lines.push((i + frame) % 2 === 0 ? ' (' : ')');
    }
    return lines.join('\n');
  }

  const weedEls = [];
  function renderWeeds() {
    const box = $('weeds');
    while (weedEls.length < state.seaweeds.length) {
      const el = document.createElement('pre');
      el.className = 'weed';
      box.appendChild(el);
      weedEls.push(el);
    }
    while (weedEls.length > state.seaweeds.length) weedEls.pop().remove();
    const step = Math.floor(animClock / SEAWEED_STEP_MS);
    state.seaweeds.forEach((sw, i) => {
      const el = weedEls[i];
      el.style.left = `${sw.x}ch`;
      el.style.bottom = `${(REST_Y - seaweedBase(sw.x)) * ROW_EM}em`;
      const txt = seaweedText((step + sw.x) % 2);
      if (el.textContent !== txt) el.textContent = txt;
    });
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
    for (let x = 0; x < COLS; x++) grid[0][x] = '~';

    for (const d of state.decor) {
      const h = d.lines.length;
      d.lines.forEach((line, i) => {
        [...line].forEach((ch, j) => {
          if (ch !== ' ') put(grid, d.x + j, d.y - h + 1 + i, ch);
        });
      });
    }
    for (const it of state.items) put(grid, it.x, it.y, it.text);
    for (const f of living()) {
      put(grid, Math.round(f.x), f.y, fishText(f));
    }

    // 바닥: '_' 는 칸 아래쪽에 그려지므로, 물건이 놓이는 줄(REST_Y)의 빈 칸에 그리면
    // 장식이 바닥 선 바로 위에 붙어 보인다. 그 아래 줄은 화면에 내보내지 않는다.
    for (let x = 0; x < COLS; x++) if (grid[REST_Y][x] === ' ') grid[REST_Y][x] = '_';
    $('tank').textContent = grid.slice(0, VIEW_ROWS).map(r => r.join('')).join('\n');
    renderWeeds();
  }

  /* ---------- 물고기 정보 패널 ---------- */
  const infoCards = new Map();

  function buildCard(f) {
    const el = document.createElement('div');
    el.className = 'card';
    el.innerHTML = `
      <div class="cardTop"><input class="nameInput" maxlength="12"><span class="sprite"></span></div>
      <div class="stats"><span class="lv"></span><span class="hp"></span><span class="hunger"></span></div>
      <div class="stats"><span class="speed"></span><span class="pers"></span></div>
      <button class="breedPick" type="button">번식 선택</button>
      <div class="lvCtl">레벨 설정 <button class="lvDown" type="button">−</button><button class="lvUp" type="button">+</button></div>`;
    // 관상 모드 전용 레벨 조절 (웹 베타는 코인 무한이라 해금·비용 없이 사용)
    const setLevel = d => {
      if (!state.viewMode || f.dead) return;
      f.level = clamp(f.level + d, 1, MAX_LEVEL);
      f.exp = 0;
      f.x = clamp(f.x, 0, COLS - fishW(f));
      if (!canBreed(f)) f.breedPick = false;
      save();
      render();
      renderInfo();
    };
    el.querySelector('.lvDown').addEventListener('click', () => setLevel(-1));
    el.querySelector('.lvUp').addEventListener('click', () => setLevel(1));
    el.querySelector('.breedPick').addEventListener('click', () => {
      if (!canBreed(f)) return;
      f.breedPick = !f.breedPick;
      updateBreedHint();
      renderInfo();
    });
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
    el.classList.toggle('dead', !!f.dead);
    el.querySelector('.hp').textContent = f.dead ? 'HP: DEAD' : `HP ${Math.max(0, Math.round(f.hp))}`;
    const pickBtn = el.querySelector('.breedPick');
    pickBtn.hidden = !canBreed(f);
    pickBtn.classList.toggle('active', !!f.breedPick);
    pickBtn.textContent = f.breedPick ? '번식 선택됨' : '번식 선택';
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

  // 번식 안내 문구. warn 이면 BREED 를 눌렀는데 조건이 안 맞은 경우
  function updateBreedHint(warn = false) {
    const ready = living().filter(canBreed);
    const picked = ready.filter(f => f.breedPick).length;
    let msg;
    if (ready.length < 2) msg = `번식하려면 Lv.${BREED_LEVEL} 이상 물고기가 2마리 필요합니다.`;
    else if (picked === 2) msg = '2마리를 골랐습니다. BREED를 누르면 알을 낳습니다.';
    else if (picked > 2) msg = '번식할 물고기는 2마리만 골라 주세요.';
    else msg = `상태창에서 번식할 물고기 2마리를 고르세요. (${picked}/2)`;
    $('breedHint').textContent = msg;
    $('breedHint').classList.toggle('warn', warn);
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
      // 예전 저장 데이터의 장식을 현재 모양으로 바꾸고 다시 쌓는다
      state.decor = state.decor
        .filter(dc => DECOR_LINES[dc.kind])
        .map(dc => ({ ...makeDecor(dc.kind, dc.x), y: typeof dc.y === 'number' ? dc.y : REST_Y }));
      settleDecor();
      return true;
    } catch (e) {
      return false;
    }
  }

  function resetAll() {
    state = newState();
    applyViewMode(); // 초기화하면 관상 모드도 꺼진다
    infoCards.clear();
    $('fishList').innerHTML = '';
    save();
    render();
    renderInfo();
  }

  /* ---------- 이벤트 ---------- */
  /* ---------- 관상 모드 ---------- */
  let msgTimer = null;
  function showMsg(text) {
    $('msg').textContent = text;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { $('msg').textContent = ''; }, 2500);
  }

  // 관상 모드에서 막힌 기능이면 안내하고 true
  function blockedInView() {
    if (!state.viewMode) return false;
    showMsg('관상 모드에서는 사용할 수 없습니다. 관상 모드를 끄면 다시 쓸 수 있어요.');
    return true;
  }

  function applyViewMode() {
    document.body.classList.toggle('viewMode', !!state.viewMode);
    $('viewBtn').classList.toggle('active', !!state.viewMode);
    $('viewBtn').textContent = state.viewMode ? '관상 모드 ON' : '관상 모드';
    if (state.viewMode) showMsg('관상 모드: 시간이 멈추고 물고기는 헤엄만 칩니다. 상태창에서 레벨을 조절할 수 있어요.');
  }

  function setTool(name, force = false) {
    if (!force && name && blockedInView()) return;
    tool = force ? name : (tool === name ? null : name);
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
      if (!tool || blockedInView()) return;
      const r = $('tank').getBoundingClientRect();
      const col = Math.floor((e.clientX - r.left) / (r.width / COLS));
      const row = Math.floor((e.clientY - r.top) / (r.height / VIEW_ROWS));
      if (col < 0 || col >= COLS || row < 0 || row >= VIEW_ROWS) return;
      if (tool === 'plant') placeSeaweed(col);
      else if (tool === 'rock') placeDecor('rock', col);
      else if (tool === 'coral') placeDecor('coral', col);
      else if (tool === 'remove') removeAt(col, row);
      save();
      render();
    });

    // ADD FISH: 랜덤 알 / 번식 중에서 고르는 메뉴를 연다
    $('addFishBtn').addEventListener('click', () => {
      if (blockedInView()) return;
      const menu = $('addMenu');
      menu.hidden = !menu.hidden;
      $('addFishBtn').classList.toggle('active', !menu.hidden);
      updateBreedHint();
    });

    $('randomEggBtn').addEventListener('click', () => {
      if (blockedInView()) return;
      // 알이 위에서 떨어지고, 바닥에 안착한 뒤 부화하면 물고기가 된다
      state.items.push(makeItem('egg', ri(0, COLS - 5), 1, '(EGG)', 2));
      save();
      render();
    });

    $('viewBtn').addEventListener('click', () => {
      state.viewMode = !state.viewMode;
      if (state.viewMode) {
        setTool(null, true);
        $('addMenu').hidden = true;
        $('addFishBtn').classList.remove('active');
      }
      applyViewMode();
      save();
      renderInfo();
    });

    $('cleanBtn').addEventListener('click', () => {
      if (blockedInView()) return;
      // 배설물과 시체를 모두 제거하고, 죽은 물고기는 상태창에서도 지운다
      state.items = state.items.filter(i => i.kind !== 'poop' && i.kind !== 'corpse');
      state.fish = living();
      save();
      render();
      renderInfo();
    });

    $('breedBtn').addEventListener('click', () => {
      if (blockedInView()) return;
      const picked = living().filter(f => f.breedPick && canBreed(f));
      if (picked.length !== 2) {
        updateBreedHint(true);
        return;
      }
      breed(picked[0], picked[1]);
      picked.forEach(f => { f.breedPick = false; });
      updateBreedHint();
      save();
      render();
      renderInfo();
    });

    $('feedBtn').addEventListener('click', () => {
      if (blockedInView()) return;
      state.items.push(makeItem('food', ri(0, COLS - 1), 1, '.', 2.5));
      save();
      render();
    });

    // window.confirm 은 앱 내장 브라우저 등에서 막혀 항상 취소되므로
    // 버튼을 한 번 더 눌러 확인하는 방식으로 처리한다
    let resetArmed = null;
    $('resetBtn').addEventListener('click', () => {
      const btn = $('resetBtn');
      if (resetArmed) {
        clearTimeout(resetArmed);
        resetArmed = null;
        btn.textContent = 'RESET';
        btn.classList.remove('active');
        resetAll();
        return;
      }
      btn.textContent = 'RESET? (한 번 더)';
      btn.classList.add('active');
      resetArmed = setTimeout(() => {
        resetArmed = null;
        btn.textContent = 'RESET';
        btn.classList.remove('active');
      }, 3000);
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
    applyViewMode();
    $('msg').textContent = '';
    render();
    renderInfo();

    setInterval(() => { tick(); render(); }, TICK_MS);
    updateBreedHint();
    setInterval(() => { renderInfo(); updateBreedHint($('breedHint').classList.contains('warn')); }, 500);
    setInterval(save, 3000);
  }

  init();
})();
