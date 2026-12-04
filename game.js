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

  const META_KEY = 'little-aquarium-meta';   // 도감·해금·코인 (RESET 해도 유지)

  /* ---------- 종 체계 (180종) ----------
     부위마다 COMMON(C) / RARE(R) 문자가 있고, 번호는 1부터.
     고유번호 = [눈 등급][몸통 등급][꼬리 등급][눈 번호][몸통 번호][꼬리 번호]  예) CCC121
     등급: R 부위 0개 COMMON(12종) / 1~2개 RARE(132종) / 3개 EPIC(36종) */
  const PARTS = {
    eye:  { C: ['o', '°', '•', '*'], R: ['@', 'ó', 'ô', 'ő', 'ø', '✧'] },
    body: { C: [')', '/', '\\'],     R: ['}', ']', '|'] },
    tail: { C: ['><'],               R: ['彡', '≋'] },
  };
  const GRADES = ['COMMON', 'RARE', 'EPIC'];
  const GRADE_KO = { COMMON: '커먼', RARE: '레어', EPIC: '에픽' };
  const DEX_REWARD = { COMMON: 10, RARE: 5, EPIC: 8 }; // 도감 최초 등록 보상 (기획 v8)
  const RANDOM_RARE_CHANCE = 0.3;                      // 레어 모드 진입 후 랜덤 알의 레어 확률

  function partInfo(kind, ch) {
    for (const g of ['C', 'R']) {
      const i = PARTS[kind][g].indexOf(ch);
      if (i >= 0) return { g, i: i + 1 };
    }
    return null;
  }

  function codeOf(eye, body, tail) {
    const e = partInfo('eye', eye), b = partInfo('body', body), t = partInfo('tail', tail);
    if (!e || !b || !t) return null;
    return e.g + b.g + t.g + e.i + b.i + t.i;
  }

  function gradeOf(code) {
    const r = [...code.slice(0, 3)].filter(c => c === 'R').length;
    return r === 0 ? 'COMMON' : r === 3 ? 'EPIC' : 'RARE';
  }

  // 180종 전체 목록 (등급 → 고유번호 순)
  const ALL_SPECIES = (() => {
    const list = [];
    for (const ge of ['C', 'R']) for (const gb of ['C', 'R']) for (const gt of ['C', 'R']) {
      PARTS.eye[ge].forEach(eye => PARTS.body[gb].forEach(body => PARTS.tail[gt].forEach(tail => {
        const code = codeOf(eye, body, tail);
        list.push({ eye, body, tail, code, grade: gradeOf(code) });
      })));
    }
    return list.sort((a, b) =>
      GRADES.indexOf(a.grade) - GRADES.indexOf(b.grade) || a.code.localeCompare(b.code));
  })();
  const SPECIES_BY_CODE = new Map(ALL_SPECIES.map(s => [s.code, s]));
  const NAMES = ['MINT', 'DOT', 'NEMO', 'BUBBLE', 'PIP', 'KOI', 'MOCHI', 'RIO', 'SUNNY', 'TOFU'];
  const PERSONALITY_MULT = { ACTIVE: 1.9, LAZY: 0.45, SHY: 1.0, CURIOUS: 1.25 };
  const FEED_REQ = [1, 3, 5, 7, 7, 7, 7];   // index = level - 1
  const MAX_LEVEL = 7;
  const HUNGER_DECAY_PER_SEC = 1 / 20;      // 20초마다 1 감소 (설계 외 임의 값)
  const FEED_GAIN = 30;
  const POOP_DAMAGE = 10;
  const MAX_FISH = 7;                       // 어항 하나에 물고기 + 알 최대 수 (S 어항 기준)
  const HP_REGEN_PER_SEC = 1;               // 배고픔이 충분하면 HP가 천천히 회복된다
  const HP_REGEN_MIN_HUNGER = 50;
  const CORPSE_DAMAGE = 20;
  const CORPSE_HIT_COOLDOWN = 2000;
  const EGG_HATCH_MS = 10000;               // (EGG) 5초 + 부화 직전 <O> 5초
  const EGG_WARN_MS = 5000;                 // 이 시간이 지나면 <O> (부화 직전, 무적)
  const BREED_LEVEL = 5;                    // 이 레벨 이상이면 번식 가능
  // 장식 모양 (위 줄부터). 공백 칸은 비어 있는 칸으로 취급한다
  const DECOR_LINES = {
    rock: [' __ ', '/__\\'],
    coral: ['\\|/'],
    // 특수 장식 (상점에서 구매, 영구 소유)
    chest: [' ___ ', '[_$_]'],
    house: ['  _  ', ' / \\ ', '|_n_|'],
    boat: ['  |\\  ', '  |_\\ ', '\\____/'],
    volcano: ['  o    ', '    .  ', '  /^\\  ', ' /   \\ ', '/_____\\'],
  };
  // 여러 프레임 장식: 첫 프레임은 DECOR_LINES, 나머지를 1초마다 번갈아 보여준다
  const DECOR_FRAMES = {
    volcano: [['    O  ', '  .    ', '  /^\\  ', ' /   \\ ', '/_____\\']],
  };
  const DECOR_FRAME_MS = 1000;
  const SPECIAL_DECOR = ['chest', 'house', 'boat', 'volcano'];
  const DECOR_NAME = {
    rock: '돌', coral: '산호', plant: '미역',
    chest: '보물상자', house: '집', boat: '돛단배', volcano: '심해 화산',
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
  // 계정 단위 기록: 도감(최초 발견 시각), 해금, 도감 보상으로 받은 코인
  // 웹 베타는 코인이 무한이라 coins 는 기록용이다
  // owned: 상점에서 산 것 (특수 장식, 레벨 설정 등). spent: 쓴 코인 기록
  let meta = { dex: {}, rareMode: false, rareDex: false, coins: 0, spent: 0, owned: {} };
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
    const g = genes || randomGenes();
    if (!g) return null;
    const a = { eye: g.eye, body: g.body, tail: g.tail, sig: g.eye + g.body + g.tail };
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

  // 랜덤 알의 종: 레어 모드 전에는 커먼만, 진입 후 커먼 70% / 레어 30%.
  // 에픽은 랜덤 알로 나오지 않고 번식으로만 만든다. 살아 있는 물고기와 같은 종은 가능하면 피한다.
  function randomGenes() {
    const grade = meta.rareMode && Math.random() < RANDOM_RARE_CHANCE ? 'RARE' : 'COMMON';
    const used = new Set(living().map(f => f.sig));
    const pool = ALL_SPECIES.filter(s => s.grade === grade);
    const fresh = pool.filter(s => !used.has(s.eye + s.body + s.tail));
    return pick(fresh.length ? fresh : pool);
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
  /* ---------- 물고기끼리 겹치지 않게 ---------- */
  // 한 칸 여유를 두고 같은 줄에서 몸이 겹치는지
  function fishOverlapAt(f, x, y, others = living()) {
    const w = fishW(f);
    const x0 = Math.round(x) - 1, x1 = Math.round(x) + w + 1;
    return others.some(o => o !== f && o.y === y &&
      Math.round(o.x) < x1 && x0 < Math.round(o.x) + fishW(o));
  }

  // 같은 줄에서 겹친 물고기가 있으면 나중에 태어난 쪽이 비어 있는 위·아래 줄로 비켜 간다.
  // 마주 보고 지나갈 때도 한쪽이 피하므로 완전히 겹쳐 보이지 않는다.
  function separateFish() {
    const fish = living().sort((a, b) => a.id - b.id);
    for (let i = 0; i < fish.length; i++) {
      const f = fish[i];
      // 먼저 태어난 물고기와 겹칠 때만 이 물고기가 비킨다
      if (!fishOverlapAt(f, f.x, f.y, fish.slice(0, i))) continue;
      const h = HABITAT[f.personality];
      const toward = (f.swimY ?? f.y) >= f.y ? 1 : -1;
      const tries = [toward, -toward, 2 * toward, -2 * toward];
      for (const d of tries) {
        const ny = f.y + d;
        if (ny < 1 || ny > REST_Y - 1) continue;
        if (!fishOverlapAt(f, f.x, ny)) {
          f.y = ny;
          if (ny < h.top || ny > h.bottom) f.swimY = clamp(ny, h.top, h.bottom);
          break;
        }
      }
    }
  }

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
      const ny = f.y + Math.sign(targetY - f.y);
      // 옮겨 갈 줄에 다른 물고기가 겹쳐 있으면 잠깐 기다린다
      if (!fishOverlapAt(f, f.x, ny)) f.y = ny;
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

  // 어항 정원: 살아 있는 물고기 + 아직 부화하지 않은 알
  const fishAndEggs = () => living().length + state.items.filter(i => i.kind === "egg").length;
  function roomForEgg() {
    if (fishAndEggs() < MAX_FISH) return true;
    showMsg(`어항이 가득 찼습니다 (최대 ${MAX_FISH}마리, 알 포함). 물고기를 내보내거나 기다려 주세요.`);
    return false;
  }

  // 두 부모에게서 눈·몸통·꼬리를 하나씩 물려받은 알을 두 부모 사이에 바로 낳는다
  // 번식 결과: 부모의 눈·몸통·꼬리로 만들 수 있는 조합 중에서 고른다.
  // 부모와 똑같은 조합은 BREED_SAME_CHANCE 확률로만 나오고, 나머지는 새로운 조합이 나온다.
  // (부모가 부위를 많이 공유해 새 조합이 없으면 부모 조합 중에서 나온다)
  const BREED_SAME_CHANCE = 0.1;
  function breedGenes(a, b) {
    const uniq = arr => [...new Set(arr)];
    const combos = [];
    for (const eye of uniq([a.eye, b.eye]))
      for (const body of uniq([a.body, b.body]))
        for (const tail of uniq([a.tail, b.tail])) combos.push({ eye, body, tail });
    const sigOf = g => g.eye + g.body + g.tail;
    const parents = new Set([sigOf(a), sigOf(b)]);
    const fresh = combos.filter(g => !parents.has(sigOf(g)));
    if (fresh.length && Math.random() >= BREED_SAME_CHANCE) return pick(fresh);
    return pick(combos.filter(g => parents.has(sigOf(g))));
  }

  function breed(a, b) {
    const genes = breedGenes(a, b);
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
          // 부화 직전(<O>) 알은 무적: 배설물에 맞아도 깨지지 않는다
          // 같은 줄에서 겹치거나, 알 바로 위에 떨어져 얹히면 맞은 것으로 본다
          const er = { x: e.x, y: e.y, w: cellWidth(e.text) };
          const landed = { ...rect, y: rect.y + 1 };
          if (e.kind === 'egg' && !e.gone && e.age < EGG_WARN_MS && (hit(rect, er) || hit(landed, er))) {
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
        if (nf) {
          state.fish.push(nf);
          registerDex(nf);
        }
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
    separateFish();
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
      // 배부른 물고기는 HP가 조금씩 회복된다. 회복이 없으면 물고기가 많을 때 배설물에 계속 맞아 결국 죽는다
      if (f.hunger >= HP_REGEN_MIN_HUNGER) f.hp = Math.min(100, f.hp + HP_REGEN_PER_SEC * s);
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

  // ASCII 가 아닌 문자(✧ ≋ 彡 등)는 글꼴마다 폭이 달라 격자가 틀어지므로,
  // 정확히 1칸(전각은 2칸) 너비의 상자에 넣어 그린다
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
  function rowHtml(row) {
    let html = '';
    for (const ch of row) {
      if (ch === '') continue; // 전각 문자 뒤의 빈 칸
      if (ch.charCodeAt(0) < 128) html += ESC[ch] || ch;
      else html += `<span class="${isWide(ch) ? 'w2' : 'w1'}">${ch}</span>`;
    }
    return html;
  }

  function render() {
    const grid = [];
    for (let y = 0; y < ROWS; y++) grid.push(Array(COLS).fill(' '));
    for (let x = 0; x < COLS; x++) grid[0][x] = '~';

    for (const d of state.decor) {
      const h = d.lines.length;
      const frames = [d.lines, ...(DECOR_FRAMES[d.kind] || [])];
      const lines = frames[Math.floor(animClock / DECOR_FRAME_MS) % frames.length];
      lines.forEach((line, i) => {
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
    $('tank').innerHTML = grid.slice(0, VIEW_ROWS).map(rowHtml).join('\n');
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
      <div class="stats"><span class="code"></span></div>
      <button class="breedPick" type="button">번식 선택</button>
      <div class="lvCtl">레벨 설정 (5코인) <button class="lvDown" type="button">−</button><button class="lvUp" type="button">+</button></div>
      <button class="delBtn" type="button">삭제</button>`;
    // 관상 모드 전용 레벨 조절: 상점에서 레벨 설정 해금 필요, 1회 5코인 (웹 베타는 기록만)
    const setLevel = d => {
      if (!state.viewMode || f.dead || !meta.owned.levelSet) return;
      const nl = clamp(f.level + d, 1, MAX_LEVEL);
      if (nl === f.level) return;
      f.level = nl;
      meta.spent += 5;
      saveMeta();
      f.exp = 0;
      f.x = clamp(f.x, 0, COLS - fishW(f));
      if (!canBreed(f)) f.breedPick = false;
      save();
      render();
      renderInfo();
    };
    el.querySelector('.lvDown').addEventListener('click', () => setLevel(-1));
    el.querySelector('.lvUp').addEventListener('click', () => setLevel(1));
    // 물고기 삭제: 실수 방지를 위해 3초 안에 한 번 더 눌러야 지워진다 (시체는 남지 않음)
    const delBtn = el.querySelector('.delBtn');
    let delArmed = null;
    delBtn.addEventListener('click', () => {
      if (!delArmed) {
        delBtn.textContent = '정말 삭제? (한 번 더)';
        delBtn.classList.add('active');
        delArmed = setTimeout(() => {
          delArmed = null;
          delBtn.textContent = '삭제';
          delBtn.classList.remove('active');
        }, 3000);
        return;
      }
      clearTimeout(delArmed);
      state.fish = state.fish.filter(x => x !== f);
      state.items = state.items.filter(i => i.fid !== f.id); // 죽은 물고기면 시체도 함께 치운다
      save();
      render();
      renderInfo();
      updateBreedHint();
      showMsg(`${f.name}을(를) 어항에서 내보냈습니다.`);
    });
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
    el.querySelector('.lvCtl').hidden = !meta.owned.levelSet;
    const code = fishCode(f);
    el.querySelector('.code').textContent = code ? `${code} · ${gradeOf(code)}` : '';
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
    $("fishCount").textContent = `${fishAndEggs()}/${MAX_FISH}`;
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

  /* ---------- 도감 ---------- */
  const fishCode = f => codeOf(f.eye, f.body, f.tail);

  // 처음 본 종이면 도감에 등록하고 보상을 기록한다
  function registerDex(f, silent = false) {
    const code = fishCode(f);
    if (!code || meta.dex[code]) return;
    const grade = gradeOf(code);
    meta.dex[code] = Date.now();
    meta.coins += DEX_REWARD[grade];
    saveMeta();
    if (silent) showMsg(`도감 등록! ${code} (${GRADE_KO[grade]})`);
    else showNewPopup(f, code, grade);
    if (!$('dexPanel').hidden) renderDex();
  }

  // 처음 발견한 종 팝업. 여러 마리가 한꺼번에 발견되면 차례로 보여준다
  const newQueue = [];
  function showNewPopup(f, code, grade) {
    newQueue.push({ sprite: '<' + f.eye + f.body.repeat(Math.max(1, f.level)) + f.tail, code, grade });
    if ($('newPopup').hidden) nextNewPopup();
  }

  function nextNewPopup() {
    const item = newQueue.shift();
    if (!item) { $('newPopup').hidden = true; return; }
    $('newSprite').textContent = item.sprite;
    $('newCode').textContent = item.code;
    $('newGrade').textContent = `${item.grade} · ${GRADE_KO[item.grade]} · 보상 +${DEX_REWARD[item.grade]}코인`;
    $('newPopup').hidden = false;
  }

  // 도감에서 알을 낳을 수 있는지: 발견한 종만, 레어·에픽은 레어 도감 해금 필요
  // 레어 모드에 진입했거나 레어 도감을 해금했으면 발견한 레어·에픽도 가능
  const canDexEgg = s => !!meta.dex[s.code] && (s.grade === 'COMMON' || meta.rareMode || meta.rareDex);

  function dexEgg(code) {
    if (blockedInView()) return;
    const s = SPECIES_BY_CODE.get(code);
    if (!s || !canDexEgg(s)) return;
    if (!roomForEgg()) return;
    const egg = makeItem('egg', ri(0, COLS - 5), 1, '(EGG)', 2);
    egg.genes = { eye: s.eye, body: s.body, tail: s.tail };
    state.items.push(egg);
    save();
    render();
    showMsg(`${code} 알을 떨어뜨렸습니다.`);
  }

  // 도감 칸에 보여줄 모습 (Lv.1, 왼쪽을 보는 모양)
  const dexSprite = s => '<' + s.eye + s.body + s.tail;

  function renderDex() {
    const count = g => ALL_SPECIES.filter(s => s.grade === g && meta.dex[s.code]).length;
    const total = g => ALL_SPECIES.filter(s => s.grade === g).length;
    const found = Object.keys(meta.dex).filter(c => SPECIES_BY_CODE.has(c)).length;
    $('dexSummary').textContent =
      `발견 ${found}/${ALL_SPECIES.length} · ` +
      GRADES.map(g => `${GRADE_KO[g]} ${count(g)}/${total(g)}`).join(' · ') +
      ` · 코인 ∞ (베타, 도감 보상 누적 ${meta.coins})`;


    const box = $('dexList');
    box.innerHTML = '';
    for (const g of GRADES) {
      const h = document.createElement('h3');
      h.textContent = `${g} · ${GRADE_KO[g]} (${count(g)}/${total(g)})`;
      box.appendChild(h);
      const grid = document.createElement('div');
      grid.className = 'dexGrid';
      for (const s of ALL_SPECIES.filter(x => x.grade === g)) {
        const known = !!meta.dex[s.code];
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'dexCell' + (known ? '' : ' unknown');
        cell.disabled = !known;
        cell.innerHTML = '<span class="dexSprite"></span><span class="dexCode"></span>';
        cell.querySelector('.dexSprite').textContent = known ? dexSprite(s) : '???';
        cell.querySelector('.dexCode').textContent = known ? s.code : '------';
        if (known) {
          cell.title = canDexEgg(s) ? '눌러서 이 종의 알 떨어뜨리기' : '상점에서 레어 모드 진입이 필요합니다';
          cell.classList.toggle('locked', !canDexEgg(s));
          cell.addEventListener('click', () => {
            if (canDexEgg(s)) dexEgg(s.code);
            else showMsg('레어·에픽 종의 도감 알은 상점에서 레어 모드에 진입하면 낳을 수 있습니다.');
          });
        }
        grid.appendChild(cell);
      }
      box.appendChild(grid);
    }
  }

  /* ---------- 상점 ----------
     웹 베타는 코인 무한: 가격은 표시만 하고, 쓴 코인은 meta.spent 에 기록한다.
     실결제 상품도 베타에서는 무료로 해금된다 (iOS 단계에서 실제 결제로 교체) */
  const SHOP = [
    { group: '해금', id: 'rareMode', name: '레어 모드 진입', price: 220, desc: '랜덤 알에서 레어 종이 30% 확률로 나오고, 발견한 레어·에픽 종을 도감에서 알로 낳을 수 있습니다.' },
    { group: '해금', id: 'levelSet', name: '레벨 설정 해금', price: 100, desc: '관상 모드에서 레벨을 조절할 수 있습니다. (1회 5코인)' },
    { group: '해금', id: 'tankM', name: '어항 확장 M', price: 200, desc: '24줄 어항', soon: true },
    { group: '해금', id: 'tankL', name: '어항 확장 L', price: 500, desc: '32줄 어항', soon: true },
    { group: '특수 장식', id: 'chest', name: '보물상자', price: 20, decor: true },
    { group: '특수 장식', id: 'house', name: '집', price: 20, decor: true },
    { group: '특수 장식', id: 'boat', name: '돛단배', price: 25, decor: true },
    { group: '특수 장식', id: 'volcano', name: '심해 화산', price: 30, decor: true, desc: '2프레임 애니메이션' },
    { group: '실결제', id: 'rareDex', name: '레어 도감 잠금해제', won: 3000, desc: '레어 132종을 모두 발견 상태로 바꿉니다. 도감에서 바로 알을 낳을 수 있습니다. (에픽 제외)' },
    { group: '실결제', id: 'special', name: '스페셜 모드 잠금해제', won: 5000, desc: '스페셜 물고기 7종', soon: true },
  ];

  // 레어 도감 잠금해제: 레어 132종 전체를 발견 상태로 바꾼다 (에픽은 교배로만 얻으므로 제외).
  // 잠금해제로 채운 종은 직접 낳은 것이 아니므로 최초 등록 보상을 주지 않는다
  function unlockRareDex() {
    meta.rareDex = true;
    const now = Date.now();
    for (const s of ALL_SPECIES) {
      if (s.grade === 'RARE' && !meta.dex[s.code]) meta.dex[s.code] = now;
    }
  }

  const isOwned = it => (it.id === 'rareMode' ? meta.rareMode : it.id === 'rareDex' ? meta.rareDex : !!meta.owned[it.id]);

  function buy(it) {
    if (isOwned(it) || it.soon) return;
    if (it.id === 'rareMode') meta.rareMode = true;
    else if (it.id === 'rareDex') unlockRareDex();
    else meta.owned[it.id] = true;
    if (it.price) meta.spent += it.price;
    saveMeta();
    renderShop();
    renderSpecialTools();
    renderInfo();
    if (!$('dexPanel').hidden) renderDex();
    showMsg(it.decor ? `${it.name} 구매! 장식 메뉴에 추가되었습니다.` : `${it.name} 완료!`);
  }

  function renderShop() {
    $('shopSummary').textContent = `코인 ∞ (웹 베타) · 도감 보상 누적 ${meta.coins} · 사용 ${meta.spent}`;
    const box = $('shopList');
    box.innerHTML = '';
    for (const group of ['해금', '특수 장식', '실결제']) {
      const h = document.createElement('h3');
      h.textContent = group === '실결제' ? '실결제 (베타 무료)' : group;
      box.appendChild(h);
      const grid = document.createElement('div');
      grid.className = 'shopGrid';
      for (const it of SHOP.filter(x => x.group === group)) {
        const card = document.createElement('div');
        card.className = 'shopItem';
        const owned = isOwned(it);
        const preview = it.decor ? `<pre class="shopPreview"></pre>` : '';
        card.innerHTML = `${preview}<div class="shopName"></div><div class="shopDesc"></div><button type="button" class="shopBuy"></button>`;
        if (it.decor) card.querySelector('.shopPreview').textContent = DECOR_LINES[it.id].join('\n');
        card.querySelector('.shopName').textContent = it.name;
        card.querySelector('.shopDesc').textContent = it.desc || '';
        const btn = card.querySelector('.shopBuy');
        const price = it.won ? `${it.won.toLocaleString()}원` : `${it.price}코인`;
        btn.textContent = it.soon ? `준비 중 · ${price}` : owned ? '보유 중' : `구매 · ${price}`;
        btn.disabled = owned || !!it.soon;
        btn.classList.toggle('active', owned);
        btn.addEventListener('click', () => buy(it));
        grid.appendChild(card);
      }
      box.appendChild(grid);
    }
  }

  function toggleShop(open) {
    const panel = $('shopPanel');
    panel.hidden = open === undefined ? !panel.hidden : !open;
    $('shopBtn').classList.toggle('active', !panel.hidden);
    if (!panel.hidden) {
      renderShop();
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function toggleDex(open) {
    const panel = $('dexPanel');
    panel.hidden = open === undefined ? !panel.hidden : !open;
    $('dexBtn').classList.toggle('active', !panel.hidden);
    if (!panel.hidden) {
      renderDex();
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  /* ---------- 저장 / 불러오기 ---------- */
  function save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state));
    } catch (e) { /* 저장 공간 문제는 무시 */ }
  }

  function saveMeta() {
    try {
      localStorage.setItem(META_KEY, JSON.stringify(meta));
    } catch (e) { /* 무시 */ }
  }

  function loadMeta() {
    try {
      const d = JSON.parse(localStorage.getItem(META_KEY) || 'null');
      if (d && typeof d === 'object') meta = { ...meta, ...d, dex: { ...(d.dex || {}) }, owned: { ...(d.owned || {}) } };
    } catch (e) { /* 무시 */ }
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
    if (state.viewMode) showMsg('관상 모드: 시간이 멈추고 물고기는 헤엄만 칩니다. (상점에서 레벨 설정을 해금하면 레벨 조절 가능)');
  }

  function setTool(name, force = false) {
    if (!force && name && blockedInView()) return;
    tool = force ? name : (tool === name ? null : name);
    document.querySelectorAll('.tool').forEach(b => {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    $('hint').textContent = !tool ? '장식을 고른 뒤 어항을 클릭하세요.'
      : tool === 'remove' ? '제거할 장식을 클릭하세요.'
      : `${DECOR_NAME[tool]}을(를) 놓을 위치를 클릭하세요.`;
  }

  // 상점에서 산 특수 장식만 장식 버튼으로 보여준다
  function renderSpecialTools() {
    const box = $('specialTools');
    box.innerHTML = '';
    for (const kind of SPECIAL_DECOR) {
      if (!meta.owned[kind]) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tool blockInView';
      b.dataset.tool = kind;
      b.textContent = DECOR_NAME[kind];
      b.classList.toggle('active', tool === kind);
      box.appendChild(b);
    }
  }

  function bindEvents() {
    // 장식 버튼은 나중에 추가되기도 하므로 이벤트를 위임한다
    document.querySelector('.decorRow').addEventListener('click', e => {
      const b = e.target.closest('.tool');
      if (b) setTool(b.dataset.tool);
    });

    $('tank').addEventListener('click', e => {
      if (!tool || blockedInView()) return;
      const r = $('tank').getBoundingClientRect();
      const col = Math.floor((e.clientX - r.left) / (r.width / COLS));
      const row = Math.floor((e.clientY - r.top) / (r.height / VIEW_ROWS));
      if (col < 0 || col >= COLS || row < 0 || row >= VIEW_ROWS) return;
      if (tool === 'plant') placeSeaweed(col);
      else if (tool === 'remove') removeAt(col, row);
      else if (DECOR_LINES[tool]) placeDecor(tool, col);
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
      if (!roomForEgg()) return;
      // 알이 위에서 떨어지고, 바닥에 안착한 뒤 부화하면 물고기가 된다
      state.items.push(makeItem('egg', ri(0, COLS - 5), 1, '(EGG)', 2));
      save();
      render();
    });

    $('dexBtn').addEventListener('click', () => toggleDex());
    $('dexEggBtn').addEventListener('click', () => {
      if (blockedInView()) return;
      toggleDex(true);
    });
    $('dexCloseBtn').addEventListener('click', () => toggleDex(false));
    $('newOkBtn').addEventListener('click', nextNewPopup);
    $('newPopup').addEventListener('click', e => { if (e.target.id === 'newPopup') nextNewPopup(); });
    $('shopBtn').addEventListener('click', () => toggleShop());
    $('shopCloseBtn').addEventListener('click', () => toggleShop(false));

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
      if (!roomForEgg()) return;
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

    loadMeta();
    load(); // 처음에는 빈 어항으로 시작한다
    bindEvents();
    applyViewMode();
    // 도감이 생기기 전부터 키우던 물고기도 도감에 올린다
    for (const f of living()) registerDex(f, true);
    renderSpecialTools();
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
