// 게임 탭 — 같은 사이트 /medmantle/ 의 메드맨틀(의학용어 게임)을 탭 안 iframe 으로 띄운다 (2026-12-07).
// 메드맨틀은 따로 배포되는 단일 index.html(약 4MB)이라 코드를 합치지 않고 그대로 싣는다.
// 같은 주소(origin)라 로그인·테마 저장값(cpx-theme)이 그대로 이어지고, 바깥에서 iframe 문서를 직접 만질 수 있다.
//
// 탭 안에서는 메드맨틀 위쪽 바의 "CPXpert" 링크·밝기 버튼·로그아웃을 숨긴다 (바깥 CPXpert 위쪽 바에 이미 있다).
// 메드맨틀 쪽 id(#xlink, #themebtn, #logout)가 바뀌면 숨김만 빠지고 게임은 그대로 돈다.

export const GAME_SRC = "/medmantle/";

const EMBED_CSS = `
  #xlink, #themebtn, #logout { display: none !important; }
  body { border-top: 0 !important; padding-inline: 0 !important; padding-bottom: 16px !important; }
  header { margin-inline: 0 !important; padding-inline: 0 !important; }
`;

// 바깥 테마(html[data-theme])를 iframe 문서에 그대로 옮긴다. 메드맨틀은 storage 이벤트를 듣지 않아 바깥에서 넣어 줘야 한다.
export function copyTheme(fromRoot, toRoot) {
  const t = fromRoot.dataset.theme;
  if (t === "light" || t === "dark") toRoot.dataset.theme = t;
  else delete toRoot.dataset.theme;
}

export function initGameTab(host) {
  let frame = null;
  let resizeObs = null;

  function fit() {
    const doc = frame?.contentDocument;
    if (!doc?.body) return;
    // body 높이(내용 기준)만큼 iframe 을 늘려 바깥 페이지 하나로 스크롤한다 — 폰에서 스크롤이 두 겹이 되지 않게.
    const h = Math.ceil(doc.body.getBoundingClientRect().height);
    if (h > 0) frame.style.height = `${Math.max(h, 480)}px`;
  }

  function onFrameLoad() {
    const doc = frame.contentDocument;
    if (!doc) return; // 다른 주소로 넘어간 경우(로그인 팝업 리다이렉트 등) — 손대지 않는다
    if (!doc.getElementById("cpx-embed-css")) {
      const style = doc.createElement("style");
      style.id = "cpx-embed-css";
      style.textContent = EMBED_CSS;
      doc.head.appendChild(style);
    }
    doc.documentElement.classList.add("cpx-embed");
    copyTheme(document.documentElement, doc.documentElement);
    resizeObs?.disconnect();
    resizeObs = new ResizeObserver(fit);
    resizeObs.observe(doc.body);
    fit();
    host.querySelector(".game-loading")?.classList.add("hidden");
    frame.classList.remove("loading");
  }

  // 바깥 밝기 버튼을 누르면 iframe 에도 바로 반영한다.
  new MutationObserver(() => {
    const root = frame?.contentDocument?.documentElement;
    if (root) copyTheme(document.documentElement, root);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  return {
    // 탭을 처음 열 때만 불러온다 (4MB). 한 번 띄운 뒤에는 다른 탭에 다녀와도 푸는 중인 게임이 그대로 남는다.
    refresh() {
      if (frame) { fit(); return; }
      frame = document.createElement("iframe");
      frame.className = "game-frame loading";
      frame.title = "MedMantle 의학용어 게임";
      frame.setAttribute("allow", "clipboard-write");
      frame.addEventListener("load", onFrameLoad);
      frame.src = GAME_SRC;
      host.querySelector(".game-slot").appendChild(frame);
    },
  };
}
