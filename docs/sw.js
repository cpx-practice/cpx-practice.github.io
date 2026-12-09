// 홈 화면에 추가한 앱이 인터넷이 약한 곳에서도 열리게 하는 서비스 워커.
//  - 공부 자료(study/*.json): 서버에서 새로 받고, 느리거나 못 받을 때만 저장본을 쓴다.
//  - 사이트 파일(html·js·css·아이콘): 늘 서버에서 새로 받고, 못 받을 때만 저장본을 쓴다
//    (배포한 새 코드가 늦게 반영되는 일이 없게).
//  - 다른 주소(로그인·면담 서버·음성 모델)는 건드리지 않는다. 면담은 인터넷이 있어야 한다.
const SHELL = "cpx-shell-v1";
const STUDY = "cpx-study-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("cpx-") && ![SHELL, STUDY].includes(k) && !k.startsWith("cpx-voice")).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 메드맨틀(/medmantle/)은 따로 배포되는 별도 앱이다. 건드리지 않는다 — 여기서 받으면 메드맨틀 화면이
  // 홈("/") 저장본 자리에 덮어써져, 인터넷이 약할 때 CPXpert 홈 대신 메드맨틀이 뜰 수 있었다(2026-12-07).
  if (url.pathname === "/medmantle" || url.pathname.startsWith("/medmantle/")) return;
  // 게임 화면 안의 다른 게임(/games/…)도 같은 이유로 건드리지 않는다 — iframe 이동도 navigate 라 "/" 저장본을 덮는다.
  if (url.pathname.startsWith("/games/")) return;
  // 친구 연습의 학생 지시문 쪽(door.html)도 navigate 라 "/" 저장본을 덮는다. 인터넷 없이는 쓸 수 없는 쪽이라 건드리지 않는다.
  if (url.pathname === "/door.html" || url.pathname === "/door") return;

  // 공부 자료는 서버 것을 먼저 받는다 — 저장본을 먼저 보여 주면 배포 직후 첫 방문에 옛 자료(새 카드 없음)가 보였다(2026-11-29).
  // 서버가 2.5초 안에 답하지 않거나 끊겨 있으면 저장본을 쓴다(약한 인터넷·오프라인).
  if (url.pathname.startsWith("/study/") && url.pathname.endsWith(".json")) {
    e.respondWith(
      caches.open(STUDY).then(async (cache) => {
        const fresh = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => null);
        const slow = new Promise((r) => setTimeout(() => r("slow"), 2500));
        const first = await Promise.race([fresh, slow]);
        if (first && first !== "slow") return first;
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) {
          e.waitUntil(fresh);
          return hit;
        }
        return (await fresh) || new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } });
      })
    );
    return;
  }

  if (req.mode === "navigate" || /\.(js|css|html|png|svg|webmanifest|pdf)$/.test(url.pathname) || url.pathname === "/") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !url.pathname.endsWith(".pdf")) {
            const copy = res.clone();
            caches.open(SHELL).then((c) => c.put(req.mode === "navigate" ? "/" : req, copy));
          }
          return res;
        })
        .catch(async () => (await caches.match(req.mode === "navigate" ? "/" : req, { ignoreSearch: true })) || Response.error())
    );
  }
});
