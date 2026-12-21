// 분석 탭 "항목별 추이" — 채점표 항목마다 최근 n회와 그 전 n회의 득점률(O 1 · △ 0.5 · X 0, 해당없음은 뺌)을 견준다.
// 홈의 "자주 깎이는 항목"(scoring.js weakItems)은 지금 약한 것 하나만 보여 줘서 나아지고 있는지 알 수 없었다.
// 화면을 모르는 순수 함수라 노드에서 검증한다(test/trend1219.test.mjs).
import { SECTIONS, BAD_NEWS, BAD_NEWS_LABELS } from "./scoring.js";
import { escapeHtml } from "./markdown.js";

const RATIO = { O: 1, "△": 0.5, X: 0 };
const esc = (s) => escapeHtml(String(s ?? ""));

/**
 * rows: 최신순 기록(친구 연습은 부르는 쪽이 뺀다). 항목 표시(marks)가 있는 기록만 센다.
 * 돌려주는 값: [{ key, label, recent, prev, nRecent, nPrev, delta }] — recent·prev 는 0~1 또는 null(그 구간에서 두 번 미만 채점),
 * 최근 득점률 낮은 것부터. 최근 구간에서 두 번 미만 채점된 항목은 뺀다.
 */
export function itemTrend(rows, { n = 5 } = {}) {
  const withMarks = (rows || []).filter((r) => r && r.marks && typeof r.marks === "object");
  const recentRows = withMarks.slice(0, n);
  const prevRows = withMarks.slice(n, n * 2);
  const rate = (list, k) => {
    // 나쁜 소식 전하기는 공통 칸 넷(hpi·redflag·pmh·safety)이 SPIKES 항목이라 같은 이름의 병력 칸과 섞지 않는다.
    const v = list.filter((r) => !(BAD_NEWS_LABELS[k] && String(r.topic || "").trim() === BAD_NEWS)).map((r) => RATIO[r.marks[k]]).filter((x) => x !== undefined);
    return v.length >= 2 ? { r: v.reduce((s, x) => s + x, 0) / v.length, n: v.length } : { r: null, n: v.length };
  };
  const out = [];
  for (const sec of SECTIONS) for (const [key, label] of sec.items) {
    const a = rate(recentRows, key);
    if (a.r === null) continue;
    const b = rate(prevRows, key);
    out.push({ key, label, recent: a.r, prev: b.r, nRecent: a.n, nPrev: b.n, delta: b.r === null ? null : a.r - b.r });
  }
  return out.sort((x, y) => x.recent - y.recent || (x.delta ?? 0) - (y.delta ?? 0));
}

const pct = (v) => Math.round(v * 100);
const band = (p) => (p >= 90 ? 4 : p >= 80 ? 3 : p >= 70 ? 2 : 1);

/** 분석 탭 표. 기록이 모자라면 안내 한 줄. */
export function itemTrendHtml(trend, { n = 5 } = {}) {
  if (!trend || !trend.length) return `<p class="hint">항목별 채점이 남은 면담이 두 번 이상 쌓이면 보입니다.</p>`;
  const rowsHtml = trend
    .map((t) => {
      const p = pct(t.recent);
      const d = t.delta === null ? "" : Math.round(t.delta * 100);
      const move =
        t.delta === null
          ? `<span class="it-move none">—</span>`
          : d > 0
            ? `<span class="it-move up">▲ ${d}</span>`
            : d < 0
              ? `<span class="it-move down">▼ ${-d}</span>`
              : `<span class="it-move same">그대로</span>`;
      return (
        `<div class="it-row"><span class="it-label">${esc(t.label)}</span>` +
        `<span class="sbar-track"><span class="sbar-fill b${band(p)}" style="width:${p}%"></span></span>` +
        `<span class="it-val">${p}%<span class="it-prev">${t.prev === null ? "전 기록 부족" : `전 ${pct(t.prev)}%`}</span></span>${move}</div>`
      );
    })
    .join("");
  return `<div class="it-list">${rowsHtml}</div><p class="hint it-foot">최근 ${n}회와 그 전 ${n}회의 항목별 득점률(O 100 · △ 50 · X 0, 해당없음 제외)입니다. 낮은 항목부터 보여 줍니다.</p>`;
}
