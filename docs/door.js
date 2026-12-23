// 친구 연습 채점 모드(2026-12-09) — 학생(의사 역) 기기 화면 door.html. 로그인 없이 방 코드로 지시문만 받는다.
// 워커 /interview/friend/door 는 지시문(doorNote: 이름·나이·성별·동반·활력징후)만 준다 — 주제·진단·환자 카드는 오지 않는다.
import { doorBodyHtml } from "./doorView.js";
import { timeChime, unlockChime } from "./chime.js";

const ENDPOINT = "https://cpx-upload.raphael40402652.workers.dev"; // app.js INTERVIEW_ENDPOINT 와 같다
const $ = (id) => document.getElementById(id);

let limitMin = 12;
let startedAt = 0;
let tick = null;
let openCode = ""; // 지금 연 방 코드
const RUN_KEY = "cpx-door-run"; // 재던 시간(이 탭에만)
const chimed = { warn: false, end: false }; // 2분 전·끝 알림을 이미 울렸는지

const clock = (sec) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function paint() {
  const el = $("dpTimer");
  const lim = limitMin * 60;
  if (!startedAt) {
    el.textContent = lim ? clock(lim) : "0:00";
    el.classList.remove("over", "warn");
    return;
  }
  const sec = (Date.now() - startedAt) / 1000;
  if (!lim) {
    el.textContent = clock(sec);
    return;
  }
  const left = lim - sec;
  el.textContent = left >= 0 ? clock(left) : `+${clock(-left)}`;
  el.classList.toggle("over", left < 0);
  el.classList.toggle("warn", left >= 0 && left <= 120);
  if (!chimed.warn && left <= 120) {
    chimed.warn = true;
    if (lim >= 300) timeChime(1);
  }
  if (!chimed.end && left < 0) {
    chimed.end = true;
    timeChime(2);
  }
}

$("dpLimit").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-value]");
  if (!b || startedAt) return;
  limitMin = Number(b.dataset.value);
  $("dpLimit").querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
  paint();
});

$("dpStart").addEventListener("click", () => {
  if (startedAt) return;
  unlockChime();
  startedAt = Date.now();
  chimed.warn = chimed.end = false;
  try {
    sessionStorage.setItem(RUN_KEY, JSON.stringify({ code: openCode, startedAt, limitMin }));
  } catch {
    /* 저장이 막힌 브라우저 — 새로고침하면 타이머만 처음부터 */
  }
  run();
});

function run() {
  $("dpStart").disabled = true;
  $("dpStart").textContent = "면담 중";
  $("dpLimit").querySelectorAll("button").forEach((x) => (x.disabled = true));
  clearInterval(tick);
  tick = setInterval(paint, 1000);
  paint();
}

// 새로고침(폰이 잠겼다 풀리며 탭이 다시 열린 경우 포함) 전에 재던 시간을 잇는다 — 환자 역 기기와 시간이 어긋났다(2026-12-23 검수).
function resumeRun() {
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(RUN_KEY) || "null");
  } catch {
    /* 무시 */
  }
  if (!saved || saved.code !== openCode || !(Date.now() - saved.startedAt < 3 * 3600 * 1000)) return;
  startedAt = saved.startedAt;
  limitMin = saved.limitMin;
  $("dpLimit").querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", String(Number(x.dataset.value) === limitMin)));
  const left = limitMin * 60 - (Date.now() - startedAt) / 1000; // 이미 지난 알림은 다시 울리지 않는다
  chimed.warn = left <= 120;
  chimed.end = left < 0;
  run();
}

$("dpOther").addEventListener("click", () => {
  clearInterval(tick);
  startedAt = 0;
  try {
    sessionStorage.removeItem(RUN_KEY);
  } catch {
    /* 무시 */
  }
  history.replaceState(null, "", location.pathname);
  $("dpDoor").classList.add("hidden");
  $("dpJoin").classList.remove("hidden");
  $("dpCode").value = "";
  $("dpCode").focus();
});

async function open(code) {
  const err = $("dpErr");
  err.classList.add("hidden");
  if (!/^\d{4}$/.test(code)) {
    err.textContent = "방 코드는 숫자 4자리입니다.";
    err.classList.remove("hidden");
    return;
  }
  try {
    const res = await fetch(ENDPOINT + "/interview/friend/door", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) throw new Error("그 코드의 방이 없습니다. 코드를 다시 확인해 주세요 (방은 3시간 뒤 사라집니다).");
    if (res.status === 429) throw new Error("요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.");
    if (!res.ok || !data.door) throw new Error("지시문을 받지 못했습니다. 잠시 후 다시 시도해 주세요.");
    $("dpDoorBody").innerHTML = doorBodyHtml(data.door);
    $("dpJoin").classList.add("hidden");
    $("dpDoor").classList.remove("hidden");
    $("dpStart").disabled = false;
    $("dpStart").textContent = "입실 (타이머 시작)";
    $("dpLimit").querySelectorAll("button").forEach((x) => (x.disabled = false));
    history.replaceState(null, "", `${location.pathname}?c=${code}`);
    openCode = code;
    paint();
    resumeRun();
  } catch (e) {
    err.textContent = e.message || String(e);
    err.classList.remove("hidden");
  }
}

$("dpForm").addEventListener("submit", (e) => {
  e.preventDefault();
  open($("dpCode").value.trim());
});

const code = new URLSearchParams(location.search).get("c");
if (code) {
  $("dpCode").value = code;
  open(code.trim());
}
