// 놓친 항목 카드 복습 상태를 폰·PC 가 함께 쓰게(2026-12-18 재점검) — 전에는 이 브라우저(localStorage)에만 있어
// 폰에서 "알았어요"를 누른 카드가 PC 에서 또 나왔다. 계정 문서 flashState/{uid} 의 cards 한 칸에 같은 꼴
// ({ [card.id]: { box, at, due } })로 두고, 두 쪽을 카드마다 더 최근에 본(at 이 큰) 것으로 합친다.
// 화면·Firestore 를 모르는 순수 함수만 둔다(test/flashSync.test.mjs). 저장소 연결은 study.js·app.js.
// firestore.rules 의 flashState 규칙(cards 800장)과 같은 상한.
export const FLASH_CLOUD_MAX = 800;

const valid = (s) => s && typeof s === "object" && Number.isFinite(Number(s.at)) && Number.isFinite(Number(s.due)) && Number.isFinite(Number(s.box));

/** 두 상태를 카드마다 더 최근에 본 쪽으로 합친다. 깨진 항목은 버린다. */
export function mergeFlashStates(a, b) {
  const out = {};
  for (const src of [a, b]) {
    if (!src || typeof src !== "object") continue;
    for (const [id, s] of Object.entries(src)) {
      if (!valid(s)) continue;
      const cur = out[id];
      if (!cur || Number(s.at) > Number(cur.at)) out[id] = { box: Number(s.box), at: Number(s.at), due: Number(s.due) };
    }
  }
  return out;
}

/** 올릴 꼴 — 상한을 넘으면 오래전에 본 카드부터 뺀다. */
export function pruneFlashState(st, max = FLASH_CLOUD_MAX) {
  const entries = Object.entries(st || {});
  if (entries.length <= max) return { ...(st || {}) };
  return Object.fromEntries(entries.sort((x, y) => Number(y[1].at) - Number(x[1].at)).slice(0, max));
}

/** 두 상태가 같은지(올릴 필요가 있는지 볼 때). */
export function sameFlashState(a, b) {
  const ka = Object.keys(a || {});
  if (ka.length !== Object.keys(b || {}).length) return false;
  return ka.every((k) => {
    const x = a[k];
    const y = b && b[k];
    return y && x.box === y.box && x.at === y.at && x.due === y.due;
  });
}
