// 게임 화면 — 위쪽 오른편 "게임" 버튼으로 들어간다 (2026-12-07).
// 들어가면 CPXpert 위쪽 바가 게임 바로 바뀐다: 왼쪽 "‹ CPXpert"(돌아가기), 그 옆 게임 탭, 오른쪽 밝기 버튼.
// CPXpert 아래 줄 탭(홈·면담·공부·기록)은 숨겨 화면 전체가 게임으로 넘어간 것처럼 보이게 한다 (app.js 의 body.game-mode).
// 게임은 같은 사이트의 따로 배포되는 페이지(메드맨틀은 /medmantle/, 약 4MB)를 iframe 으로 싣는다.
//
// 게임을 더하려면 아래 GAMES 에 한 덩어리만 넣는다. 탭 버튼·iframe·새 창 링크는 여기서 알아서 만든다.
//   id      : 마지막에 고른 게임 저장값(localStorage cpx-game)에 쓰는 이름
//   name    : 탭에 보이는 이름
//   src     : 같은 사이트 안 주소. 같은 origin 이어야 로그인·밝기가 이어지고 아래 embedCss 를 넣을 수 있다
//   embedCss: (선택) 탭 안에서만 숨길 것 — 게임 쪽 위쪽 바의 CPXpert 링크·밝기 버튼처럼 바깥과 겹치는 것
//   rank    : (선택) true 면 게임이 보낸 점수로 로그인 계정별 랭킹을 남긴다 (gameRank.js, firestore.rules 의 gameRanks)
//   fill    : (선택) true 면 iframe 을 내용 높이가 아니라 화면 남은 높이에 맞춘다 — 화면 전체를 쓰는 캔버스 게임용
import { initGameRank } from "./gameRank.js";

export const GAMES = [
  {
    id: "medmantle",
    name: "MedMantle",
    title: "MedMantle 의학용어 맞히기",
    src: "/medmantle/",
    // 메드맨틀 쪽 id(#xlink, #themebtn, #logout)가 바뀌면 숨김만 빠지고 게임은 그대로 돈다.
    embedCss: `
      #xlink, #themebtn, #logout { display: none !important; }
      body { border-top: 0 !important; padding-bottom: 16px !important; }
    `,
  },
  {
    // 3D 길 건너기 게임(2026-12-07 추가). 파일 하나짜리이고 three.js r128 을 cdnjs 에서 받는다.
    // 화면 전체(100%)를 쓰고 스크롤·터치를 막는 게임이라 fill 로 띄운다. 최고점은 이 기기 localStorage crossing_best.
    // 한 판이 끝나면 부모에 postMessage({type:"game-score", game:"crossing", score, coins}) 를 보내고, 그걸로 랭킹을 남긴다.
    id: "crossing",
    name: "길 건너 친구들",
    short: "길 건너",
    title: "길 건너 친구들 (3D 길 건너기)",
    src: "/games/crossing/",
    fill: true,
    rank: true,
  },
  {
    // 테트리스(2026-12-08 추가, 사용자 업로드 파일 그대로). 혼자 하기와 온라인 1:1 대결(PeerJS 공용 서버, 방 접두어 cpxpert-).
    // 혼자 하기 게임 오버 때만 postMessage({type:"game-score", game:"tetris", score, level, lines}) 를 보낸다. 대결은 점수 없음.
    id: "tetris",
    name: "테트리스",
    title: "테트리스 (혼자 하기·온라인 대결)",
    src: "/games/tetris/",
    fill: true,
    rank: true,
  },
  {
    // 2048(2026-12-08 추가, 사용자 업로드 파일 그대로). 판이 끝나거나 점수 있는 판을 새 게임으로 접을 때
    // postMessage({type:"game-score", game:"2048", score, maxTile, won, over}) 를 한 번 보낸다.
    id: "2048",
    name: "2048",
    title: "2048 숫자 합치기",
    src: "/games/2048/",
    fill: true,
    rank: true,
  },
];

const PICK_KEY = "cpx-game";

// 바깥 테마(html[data-theme])를 iframe 문서에 그대로 옮긴다. 메드맨틀은 storage 이벤트를 듣지 않아 바깥에서 넣어 줘야 한다.
export function copyTheme(fromRoot, toRoot) {
  const t = fromRoot.dataset.theme;
  if (t === "light" || t === "dark") toRoot.dataset.theme = t;
  else delete toRoot.dataset.theme;
}

// 저장해 둔 게임이 목록에 없으면(지운 게임 등) 첫 게임을 연다.
export function pickGame(saved, games = GAMES) {
  return games.find((g) => g.id === saved) || games[0];
}

// host: 게임 화면(#viewGame), nav: 위쪽 바의 게임 탭 자리(#gameNav), rankStore: 랭킹 저장소(gameRank.js 참고, 없으면 랭킹 없음)
export function initGameTab(host, nav, rankStore) {
  const frames = new Map(); // id → iframe (처음 고를 때만 만든다)
  const slot = host.querySelector(".game-slot");
  const loadingMsg = host.querySelector(".game-loading");
  const openLink = host.querySelector(".game-open");
  const rank = rankStore ? initGameRank(host, rankStore) : null;
  let current;
  try { current = pickGame(localStorage.getItem(PICK_KEY)); } catch { current = GAMES[0]; }

  const tabs = GAMES.map((g) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "gtab";
    b.dataset.game = g.id;
    // 폰에서는 짧은 이름을 보인다(style.css .gtab-short) — 긴 이름이 잘려 "길 건너 친구·"처럼 보였다(2026-12-08 UX 평가).
    if (g.short) {
      const full = document.createElement("span");
      full.className = "gtab-full";
      full.textContent = g.name;
      const short = document.createElement("span");
      short.className = "gtab-short";
      short.textContent = g.short;
      b.append(full, short);
    } else b.textContent = g.name;
    b.title = g.title || g.name;
    b.addEventListener("click", () => show(g));
    nav.appendChild(b);
    return b;
  });

  function fit(frame) {
    if (frame?._game?.fill) return fill(frame);
    const doc = frame?.contentDocument;
    if (!doc?.body) return;
    // body 높이(내용 기준)만큼 iframe 을 늘려 바깥 페이지 하나로 스크롤한다 — 폰에서 스크롤이 두 겹이 되지 않게.
    const h = Math.ceil(doc.body.getBoundingClientRect().height);
    if (h > 0) frame.style.height = `${Math.max(h, 480)}px`;
  }

  // 화면 전체를 쓰는 게임: iframe 위쪽부터 창 아래까지 채운다(페이지 맨 위 기준). 게임 안에서 스크롤·터치를 막으니
  // 바깥 페이지도 거의 스크롤되지 않게 한다. "새 창으로 열기" 줄은 그 아래에 남는다.
  function fill(frame) {
    if (frame.hidden || frame.classList.contains("loading")) return;
    const vh = window.visualViewport?.height || window.innerHeight;
    const top = frame.getBoundingClientRect().top + window.scrollY;
    frame.style.height = `${Math.max(Math.floor(vh - top - 8), 360)}px`;
  }

  function onFrameLoad(game, frame) {
    const doc = frame.contentDocument;
    if (!doc) return; // 다른 주소로 넘어간 경우 — 손대지 않는다
    if (game.embedCss && !doc.getElementById("cpx-embed-css")) {
      const style = doc.createElement("style");
      style.id = "cpx-embed-css";
      style.textContent = game.embedCss;
      doc.head.appendChild(style);
    }
    doc.documentElement.classList.add("cpx-embed");
    copyTheme(document.documentElement, doc.documentElement);
    frame.classList.remove("loading");
    if (!game.fill) {
      frame._obs?.disconnect();
      frame._obs = new ResizeObserver(() => fit(frame));
      frame._obs.observe(doc.body);
    }
    // 불러오는 중 문구를 먼저 숨겨야 fill 이 그 문구 높이만큼 덜 채우지 않는다.
    if (game === current) loadingMsg.classList.add("hidden");
    fit(frame);
    if (game === current && game.fill) focusGame(frame);
  }

  // 키보드로 하는 게임은 iframe 안에 초점이 있어야 방향키가 먹는다. 탭을 고르면 바로 칠 수 있게 초점을 넘긴다.
  function focusGame(frame) {
    try { frame.contentWindow?.focus(); } catch {}
  }

  function show(game) {
    current = game;
    try { localStorage.setItem(PICK_KEY, game.id); } catch {}
    tabs.forEach((b) => {
      const on = b.dataset.game === game.id;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
      // 폰에선 탭 줄이 옆으로 넘친다(게임 4개부터). 고른 탭이 가려져 있으면 보이게 옆으로 민다.
      if (on) {
        const t = b.getBoundingClientRect(), n = nav.getBoundingClientRect();
        if (t.left < n.left || t.right > n.right) nav.scrollLeft += t.left - n.left - 8;
      }
    });
    let frame = frames.get(game.id);
    if (!frame) {
      frame = document.createElement("iframe");
      frame.className = "game-frame loading";
      frame.title = game.title || game.name;
      frame.setAttribute("allow", "clipboard-write");
      frame._game = game;
      frame.addEventListener("load", () => onFrameLoad(game, frame));
      frame.src = game.src;
      frames.set(game.id, frame);
      slot.appendChild(frame);
    }
    for (const [id, f] of frames) f.hidden = id !== game.id;
    loadingMsg.classList.toggle("hidden", !frame.classList.contains("loading"));
    openLink.href = game.src;
    openLink.textContent = `${game.name} 새 창으로 열기`;
    rank?.show(game);
    fit(frame);
    if (game.fill && !frame.classList.contains("loading")) focusGame(frame);
  }

  // 게임이 한 판 끝날 때 보내는 점수. 우리가 띄운 그 게임 iframe 에서 온 것만 받는다(출처 확인).
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (!rank || !d || d.type !== "game-score") return;
    for (const [id, f] of frames) {
      if (e.source === f.contentWindow && d.game === id) return rank.score(f._game, d);
    }
  });
  host.addEventListener("grank-close", () => {
    const f = frames.get(current.id);
    if (f && current.fill) focusGame(f);
  });

  // 창 크기가 바뀌면(폰 회전·주소창 접힘) 화면을 채우는 게임 높이를 다시 맞춘다.
  const refit = () => { for (const f of frames.values()) if (f._game?.fill) fill(f); };
  window.addEventListener("resize", refit);
  window.visualViewport?.addEventListener("resize", refit);

  // 바깥 밝기 버튼을 누르면 띄워 둔 게임 모두에 바로 반영한다.
  new MutationObserver(() => {
    for (const f of frames.values()) {
      const root = f.contentDocument?.documentElement;
      if (root) copyTheme(document.documentElement, root);
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  return {
    // 게임 화면에 들어올 때마다 부른다. 한 번 띄운 게임은 다른 화면에 다녀와도 푸는 중인 상태가 그대로 남는다.
    refresh() { show(current); },
  };
}
