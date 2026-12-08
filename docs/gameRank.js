// 게임 랭킹 (2026-12-07, 길 건너 친구들부터) — 로그인 계정마다 최고점 1건을 Firestore 에 둔다.
//   gameRanks/{게임 id}/scores/{uid} = { nick, best, at(서버 시각), 게임별 보조값 한 칸 }
//   보조값: 길 건너 친구들 coins(동전), 2048 tile(가장 큰 타일), 테트리스 lines(지운 줄) — 아래 RANK_GAMES
// 점수는 게임(iframe)이 한 판 끝날 때 보내는 postMessage({type:"game-score", game, score, ...}) 로 받는다.
// 누구 점수인지는 게임이 보낸 값이 아니라 로그인 정보(uid)로 정한다. 점수 범위·갱신만 허용·5초 간격은 firestore.rules 가 막는다.
// Firestore 호출은 app.js 가 store 로 넘겨준다(여기서는 화면과 순서만 맡는다).
//   store.uid()                 → 지금 로그인한 uid (없으면 null)
//   store.nick()                → 랭킹에 보일 이름
//   store.getMine(game)         → { best, at, ... } | null
//   store.save(game, { nick, best, ...보조값 })
//   store.top(game, n)          → [{ uid, nick, best, at, ... }] (best 높은 순, n 개)
//   store.countAbove(game, best)→ best 보다 높은 사람 수

export const RANK_LIMIT = 20;
export const SAVE_GAP_MS = 6000; // 규칙은 5초 — 같은 사람이 연달아 갱신할 때 거절되지 않게 여유를 둔다

// 2048 에서 타일 2^n 을 만들려면 적어도 (n-2)×2^n 점이 든다(모두 4 로 나와 합쳐진 경우가 가장 적다).
// 실제 판에서는 이보다 작은 점수가 나올 수 없으니 이 값으로 거른다. firestore.rules 의 tileMin 표와 같은 값.
export function tileMin(tile) {
  const n = Math.log2(tile);
  return Number.isInteger(n) && n >= 2 ? (n - 2) * tile : null;
}
export const MAX_TILE = 65536;

// 게임별 규칙 — max 는 firestore.rules 의 gameRankMax, extra 는 gameRankExtra 와 같은 값이어야 한다(테스트가 잡는다).
//   check(score, d) → 저장할 보조값 { [extra]: 값 } 또는 null(거절)
export const RANK_GAMES = {
  // 동전은 점수보다 작다(앞으로 4칸 뒤부터 나온다).
  crossing: {
    max: 2000,
    extra: "coins",
    check(score, d) {
      const coins = d.coins ?? 0;
      return Number.isInteger(coins) && coins >= 0 && coins < score ? { coins } : null;
    },
  },
  // 합칠 때 생긴 숫자만큼 오르니 점수는 늘 4의 배수. 가장 큰 타일은 2의 거듭제곱이고 그 타일에 맞는 최소 점수 이상.
  "2048": {
    max: 1000000,
    extra: "tile",
    unit: (r) => (r.tile ? `${r.tile} 타일` : ""),
    check(score, d) {
      const tile = d.maxTile;
      if (score % 4 || !Number.isInteger(tile) || tile > MAX_TILE) return null;
      const min = tileMin(tile);
      return min != null && score >= min ? { tile } : null;
    },
  },
  // 내리기 점수가 1점 단위라 4의 배수 검사는 하지 않는다. 한 줄에 적어도 100점(레벨 1 한 줄)이 붙는다.
  tetris: {
    max: 2000000,
    extra: "lines",
    unit: (r) => (Number.isInteger(r.lines) ? `${r.lines}줄` : ""),
    check(score, d) {
      const lines = d.lines;
      return Number.isInteger(lines) && lines >= 0 && score >= lines * 100 ? { lines } : null;
    },
  },
};
// 게임별 점수 상한 — firestore.rules 의 gameRankMax 와 같은 값. 사람이 내기 어려운 점수는 받지 않는다.
export const MAX_SCORE = Object.fromEntries(Object.entries(RANK_GAMES).map(([id, g]) => [id, g.max]));

// 게임이 보낸 값 검사. 1 이상 정수, 상한 이하, 게임별 보조값 검사. 통과하면 { score, ...보조값 }.
export function validScore(game, d) {
  const spec = RANK_GAMES[game];
  if (!spec || !d || typeof d !== "object") return null;
  const score = d.score;
  if (!Number.isInteger(score) || score < 1 || score > spec.max) return null;
  const extra = spec.check(score, d);
  return extra ? { score, ...extra } : null;
}

// 2048·테트리스는 점수가 커서 천 단위 쉼표를 넣는다.
const fmt = (n) => (Number.isFinite(n) ? n.toLocaleString("ko-KR") : String(n));

const ms = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : typeof t === "number" ? t : Infinity);

// 점수 높은 순, 같으면 먼저 낸 사람이 위.
export function sortRows(rows) {
  return [...rows].sort((a, b) => b.best - a.best || ms(a.at) - ms(b.at));
}

export function nickOf(...names) {
  const n = names.find((s) => typeof s === "string" && s.trim());
  return n ? [...n.trim()].slice(0, 12).join("") : "익명";
}

// host: 게임 화면(#viewGame). 게임 위에 떠 있는 "랭킹" 버튼·순위 판·알림을 만든다.
export function initGameRank(host, store) {
  const slot = host.querySelector(".game-slot");
  let game = null;   // 지금 보이는 게임(랭킹이 있는 게임일 때만)
  let lastSave = 0;
  let chain = Promise.resolve();

  const btn = el("button", "grank-btn hidden", "🏆 랭킹");
  btn.type = "button";
  const panel = el("div", "grank-panel hidden");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "랭킹");
  const toast = el("div", "grank-toast hidden");
  toast.setAttribute("role", "status");
  slot.append(btn, panel, toast);

  btn.addEventListener("click", () => (panel.classList.contains("hidden") ? open() : close()));

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  let toastTimer;
  function say(text) {
    toast.textContent = text;
    toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add("hidden"), 4500);
  }

  function close() {
    panel.classList.add("hidden");
    host.dispatchEvent(new CustomEvent("grank-close")); // game.js 가 게임에 초점을 돌려준다
  }

  async function open() {
    if (!game) return;
    const g = game;
    panel.replaceChildren(el("p", "grank-msg", "불러오는 중…"));
    panel.classList.remove("hidden");
    try {
      const uid = store.uid();
      const [rows, mine] = await Promise.all([store.top(g.id, RANK_LIMIT + 10), store.getMine(g.id)]);
      const top = sortRows(rows).slice(0, RANK_LIMIT);
      let myRank = top.findIndex((r) => r.uid === uid) + 1;
      if (!myRank && mine) myRank = (await store.countAbove(g.id, mine.best)) + 1;
      if (g !== game || panel.classList.contains("hidden")) return;
      render(g, top, uid, mine, myRank);
    } catch (err) {
      console.warn("랭킹 불러오기 실패", err);
      panel.replaceChildren(el("p", "grank-msg", "랭킹을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요."), closeBtn());
    }
  }

  function closeBtn() {
    const b = el("button", "grank-close", "닫기");
    b.type = "button";
    b.addEventListener("click", close);
    return b;
  }

  function render(g, top, uid, mine, myRank) {
    const head = el("div", "grank-head");
    head.append(el("strong", null, `${g.name} 랭킹`), closeBtn());
    const list = el("ol", "grank-list");
    if (!top.length) list.append(el("li", "grank-empty", "아직 기록이 없습니다. 첫 기록을 남겨 보세요!"));
    top.forEach((r, i) => {
      const li = el("li", r.uid === uid ? "me" : "");
      const unit = RANK_GAMES[g.id]?.unit?.(r);
      li.append(el("span", "grank-no", String(i + 1)), el("span", "grank-nick", r.nick || "익명"), el("span", "grank-score", unit ? `${fmt(r.best)}점 · ${unit}` : `${fmt(r.best)}점`));
      list.append(li);
    });
    const me = el("p", "grank-me", mine ? `내 순위 ${myRank}위 · 최고 ${fmt(mine.best)}점` : "내 기록 없음 — 한 판 끝내면 최고점이 올라갑니다");
    panel.replaceChildren(head, list, me);
  }

  async function submit(g, data) {
    const v = validScore(g.id, data);
    const uid = store.uid();
    if (!v || !uid) return;
    const mine = await store.getMine(g.id);
    if (mine && mine.best >= v.score) return;
    const wait = lastSave + SAVE_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const { score, ...extra } = v;
    await store.save(g.id, { nick: nickOf(store.nick()), best: score, ...extra });
    lastSave = Date.now();
    const rank = (await store.countAbove(g.id, v.score)) + 1;
    say(`🏆 최고 기록 ${fmt(v.score)}점 저장 · 전체 ${rank}위`);
    if (g === game && !panel.classList.contains("hidden")) open();
  }

  return {
    // 게임 탭을 바꿀 때마다 부른다. 랭킹이 없는 게임이면 버튼·판을 숨긴다.
    show(g) {
      game = g?.rank ? g : null;
      btn.classList.toggle("hidden", !game);
      panel.classList.add("hidden");
      toast.classList.add("hidden");
    },
    // 게임이 보낸 점수. 판이 연달아 끝나도 순서대로 하나씩 저장한다.
    score(g, data) {
      if (!g?.rank) return;
      chain = chain
        .then(() => submit(g, data))
        .catch((err) => {
          console.warn("랭킹 저장 실패", err);
          if (g === game) say("랭킹 저장에 실패했습니다. 인터넷 연결을 확인해 주세요.");
        });
    },
  };
}
