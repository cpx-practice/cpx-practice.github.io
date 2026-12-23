// 친구 연습 채점 모드(2026-12-09) — 환자 역·관찰자 기기 화면.
//
// 흐름: 주제를 골라 "케이스 뽑기" → 워커 /interview/friend/start 가 환자 카드·지시문·주제별 세부 기준·4자리 방 코드를 준다
//   → 학생 기기는 방 코드로 door.html 을 열어 지시문만 본다(실시간 연결 없음, 사용자 결정)
//   → 이 기기에서 환자 카드를 보며 연기하고 채점표 16칸을 누른다 → "채점 끝내기"로 AI 면담과 같은 결과 카드와 기록을 남긴다.
// AI 를 부르지 않는다. 점수 계산은 scoring.js(scoreRecord), 결과 카드는 evalView.js, 기록 모양은 evalRecord.js 를 그대로 쓴다.
// 새로고침해도 진행 중인 케이스·채점이 남도록 이 기기 localStorage 에 3시간 둔다(방 코드 유효 시간과 같다).
import { doc, collection, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { TOPICS, TOPIC_GROUPS } from "./topics.js";
import { escapeHtml as esc, renderMarkdown } from "./markdown.js";
import { evalCardHtml } from "./evalView.js";
import { buildRecordDocs } from "./evalRecord.js";
import { chunkText } from "./image.js";
import { doorBodyHtml } from "./doorView.js";
import { cardHtml, checklistHtml, markProgress, initialMarks, clock, friendResult, doorLink, FRIEND_MODEL } from "./friendView.js";
import { isFriendRecord } from "./scoring.js";
import { timeChime, unlockChime } from "./chime.js";

const $ = (id) => document.getElementById(id);
const SAVE_KEY = "cpx-friend-session";
const TIMER_KEY = "cpx-friend-timer";
const KEEP_MS = 3 * 3600 * 1000;

export function initFriendTab({ db, auth, endpoint, getRecords, onStudy, canStudy, getStudy }) {
  const setup = $("frSetup");
  const sessionEl = $("frSession");
  const resultEl = $("frResult");
  if (!setup || !sessionEl || !resultEl) return null;

  // 주제 목록 — 면담 탭과 같은 계통 묶음. 술기(49-*)는 환자 카드가 없어 뺀다.
  {
    const sel = $("frTopic");
    const avail = TOPICS.filter((t) => !t.num.startsWith("49"));
    const used = new Set();
    const groups = TOPIC_GROUPS.map(([g, names]) => [g, names.filter((n) => avail.some((t) => t.name === n))]);
    groups.forEach(([, names]) => names.forEach((n) => used.add(n)));
    const rest = avail.filter((t) => !used.has(t.name)).map((t) => t.name);
    if (rest.length) groups.push(["기타", rest]);
    for (const [g, names] of groups) {
      if (!names.length) continue;
      const og = document.createElement("optgroup");
      og.label = g;
      for (const n of names) og.appendChild(new Option(n, n));
      sel.appendChild(og);
    }
  }

  // 시간 제한 단추
  let limitMin = 12;
  try {
    const v = localStorage.getItem(TIMER_KEY);
    if (v !== null && ["0", "10", "12", "15"].includes(v)) limitMin = Number(v);
  } catch {}
  const timerChoice = $("frTimerChoice");
  const paintLimit = () =>
    timerChoice.querySelectorAll("button[data-value]").forEach((b) => b.setAttribute("aria-checked", String(Number(b.dataset.value) === limitMin)));
  timerChoice.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (!b) return;
    limitMin = Number(b.dataset.value);
    try {
      localStorage.setItem(TIMER_KEY, String(limitMin));
    } catch {}
    paintLimit();
  });
  paintLimit();

  // ---------------- 상태 ----------------
  let s = null; // { topic, door, card, checklist, noPE, code, marks, fatal, fatalReason, memo, limitMin, startedAt, createdAt }
  let tick = null;

  function persist() {
    try {
      if (s) localStorage.setItem(SAVE_KEY, JSON.stringify(s));
      else localStorage.removeItem(SAVE_KEY);
    } catch {}
  }
  function restore() {
    try {
      const v = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
      if (v && v.card && Date.now() - (v.createdAt || 0) < KEEP_MS) return v;
      localStorage.removeItem(SAVE_KEY);
    } catch {}
    return null;
  }

  function show(which) {
    setup.classList.toggle("hidden", which !== "setup");
    sessionEl.classList.toggle("hidden", which !== "session");
    resultEl.classList.toggle("hidden", which !== "result");
  }

  // ---------------- 시작 ----------------
  $("btnFrStart").addEventListener("click", async () => {
    const btn = $("btnFrStart");
    const err = $("frStartErr");
    err.classList.add("hidden");
    btn.disabled = true;
    btn.textContent = "뽑는 중…";
    try {
      const topic = $("frTopic").value;
      const res = await fetch(endpoint + "/interview/friend/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(topic ? { topic } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.card) {
        throw new Error(res.status === 429 ? "요청이 너무 잦습니다. 잠시 후 다시 눌러 주세요." : "케이스를 받지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }
      s = {
        topic: data.topic || topic || "무작위",
        door: data.door || null,
        card: data.card,
        checklist: data.checklist || "",
        noPE: !!data.noPE,
        code: data.code || null,
        marks: initialMarks({ noPE: !!data.noPE }),
        fatal: false,
        fatalReason: "",
        memo: "",
        limitMin,
        startedAt: 0,
        createdAt: Date.now(),
      };
      persist();
      openSession();
    } catch (e) {
      err.textContent = e.message || String(e);
      err.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.textContent = "케이스 뽑기";
    }
  });

  // 학생 쪽 — 방 코드로 지시문 화면(door.html)을 연다. 로그인 없이도 되는 별도 쪽이다.
  $("frJoinForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const code = $("frJoinCode").value.trim();
    if (!/^\d{4}$/.test(code)) {
      $("frJoinCode").focus();
      return;
    }
    location.href = doorLink(location.origin, code);
  });

  // ---------------- 진행 화면 ----------------
  const badNews = () => s && s.topic === "나쁜 소식 전하기";

  function openSession() {
    // 결과의 "이렇게 물어보세요"에 쓸 공부 자료 — 미리 받아 두면 끝낼 때 기다리지 않는다.
    // 세부 기준도 공부 자료의 손질본으로 바꿔 보인다. 서버가 준 것은 AI 채점용 원문이라 시나리오 id 가 섞여 있다.
    const run = s;
    getStudy?.(s.topic)?.then?.((d) => {
      if (d?.checklist && s === run) {
        $("frTopicCkBody").innerHTML = renderMarkdown(d.checklist);
        $("frTopicCk").classList.remove("hidden");
      }
    });
    $("frTitle").textContent = `친구 연습 · ${s.topic}`;
    const link = s.code ? doorLink(location.origin, s.code) : "";
    $("frCodeBox").innerHTML = s.code
      ? `<span>학생 기기 방 코드</span> <b class="fr-code-num">${esc(s.code)}</b>` +
        `<button type="button" class="btn small ghost" id="btnFrShare">링크 보내기</button>` +
        `<small>학생은 친구 연습 → 의사 역에 코드를 넣거나 링크를 열면 지시문만 봅니다. 3시간 동안 유효합니다.</small>`
      : `<small>방 코드를 만들지 못했습니다. 학생에게는 '지시문' 보기를 보여 주세요.</small>`;
    $("btnFrShare")?.addEventListener("click", async () => {
      const text = `CPXpert 친구 연습 지시문 (방 코드 ${s.code})`;
      try {
        if (navigator.share) await navigator.share({ title: "CPXpert 친구 연습", text, url: link });
        else {
          await navigator.clipboard.writeText(link);
          $("btnFrShare").textContent = "링크 복사됨";
        }
      } catch {
        /* 공유 창을 닫은 경우 */
      }
    });
    $("frCard").innerHTML = cardHtml(s.card);
    $("frDoorBody").innerHTML = doorBodyHtml(s.door) || `<p class="hint">지시문이 없습니다.</p>`;
    $("frTopicCkBody").innerHTML = s.checklist ? renderMarkdown(s.checklist) : `<p class="hint">이 주제의 세부 기준이 없습니다.</p>`;
    $("frTopicCk").classList.toggle("hidden", !s.checklist);
    $("frFatal").checked = !!s.fatal;
    $("frFatalReason").value = s.fatalReason || "";
    $("frFatalReason").classList.toggle("hidden", !s.fatal);
    $("frMemo").value = s.memo || "";
    paintChecklist();
    setTab("card");
    startTick();
    show("session");
    window.scrollTo(0, 0);
  }

  function paintChecklist() {
    $("frChecklist").innerHTML = checklistHtml(s.marks, { noPE: s.noPE, badNews: badNews() });
    const p = markProgress(s.marks);
    $("frProgress").textContent = `${p.done}/${p.total}`;
  }

  $("frChecklist").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-key]");
    if (!b || !s) return;
    const { key, mark } = b.dataset;
    if (s.marks[key] === mark) delete s.marks[key]; // 같은 단추를 다시 누르면 지운다
    else s.marks[key] = mark;
    persist();
    // 다시 그리면 스크롤 자리가 흔들리지 않게 그 줄만 칠한다.
    const row = b.closest(".fr-ck");
    row.querySelectorAll("button[data-key]").forEach((x) => x.setAttribute("aria-pressed", String(s.marks[key] === x.dataset.mark)));
    row.classList.toggle("done", !!s.marks[key]);
    const p = markProgress(s.marks);
    $("frProgress").textContent = `${p.done}/${p.total}`;
  });
  $("frFatal").addEventListener("change", () => {
    s.fatal = $("frFatal").checked;
    $("frFatalReason").classList.toggle("hidden", !s.fatal);
    persist();
  });
  $("frFatalReason").addEventListener("input", () => {
    s.fatalReason = $("frFatalReason").value;
    persist();
  });
  $("frMemo").addEventListener("input", () => {
    s.memo = $("frMemo").value;
    persist();
  });

  function setTab(name) {
    sessionEl.querySelectorAll("[data-fr-tab]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.frTab === name)));
    $("frCard").classList.toggle("hidden", name !== "card");
    $("frCheck").classList.toggle("hidden", name !== "check");
    $("frDoor").classList.toggle("hidden", name !== "door");
    // 지시문은 학생에게 보여 주는 화면이다 — 제목에 주제가 그대로 나와 답을 알려 줬다(2026-12-23 검수).
    if (s) $("frTitle").textContent = name === "door" ? "면담 지시문" : `친구 연습 · ${s.topic}`;
  }
  sessionEl.querySelector(".fr-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-fr-tab]");
    if (b) setTab(b.dataset.frTab);
  });

  // ---------------- 타이머 ----------------
  // 시작 전에는 제한 시간을, 시작 뒤에는 남은 시간(제한 없음이면 지난 시간)을 보인다. 시간이 넘어도 막지 않고 +로 센다.
  const chimed = { warn: false, end: false }; // 2분 전·끝 알림을 이미 울렸는지
  function paintTimer() {
    if (!s) return;
    const el = $("frTimer");
    const lim = (s.limitMin || 0) * 60;
    const btn = $("btnFrTimer");
    if (!s.startedAt) {
      el.textContent = lim ? clock(lim) : "0:00";
      el.classList.remove("over");
      btn.disabled = false;
      btn.textContent = "면담 시작 (타이머)";
      return;
    }
    const sec = (Date.now() - s.startedAt) / 1000;
    btn.disabled = true;
    btn.textContent = "면담 중";
    if (!lim) {
      el.textContent = clock(sec);
      return;
    }
    const left = lim - sec;
    el.textContent = left >= 0 ? clock(left) : `+${clock(-left)}`;
    el.classList.toggle("over", left < 0);
    el.classList.toggle("warn", left >= 0 && left <= 120);
    // 2분 전·끝날 때 소리와 진동 — 그 순간을 지나며 그릴 때만 울린다(3시간 안에 다시 열어 복원할 때는 조용히).
    if (!chimed.warn && left <= 120) {
      chimed.warn = true;
      if (lim >= 300 && left > 110) timeChime(1);
    }
    if (!chimed.end && left < 0) {
      chimed.end = true;
      if (left > -10) timeChime(2);
    }
  }
  function startTick() {
    clearInterval(tick);
    paintTimer();
    tick = setInterval(paintTimer, 1000);
  }
  $("btnFrTimer").addEventListener("click", () => {
    unlockChime();
    if (!s || s.startedAt) return;
    s.startedAt = Date.now();
    chimed.warn = chimed.end = false;
    persist();
    paintTimer();
  });

  // ---------------- 끝내기 ----------------
  $("btnFrLeave").addEventListener("click", () => {
    if (!confirm("이 케이스를 그만두고 처음으로 갈까요? 채점한 내용은 저장되지 않습니다.")) return;
    clearInterval(tick);
    s = null;
    persist();
    show("setup");
  });

  $("btnFrFinish").addEventListener("click", async () => {
    if (!s) return;
    const p = markProgress(s.marks);
    if (p.done < p.total && !confirm(`${p.total - p.done}칸을 아직 누르지 않았습니다. 누르지 않은 칸은 X 로 계산합니다. 채점을 끝낼까요?`)) {
      setTab("check");
      return;
    }
    clearInterval(tick);
    const seconds = s.startedAt ? Math.round((Date.now() - s.startedAt) / 1000) : 0;
    const { record, scored, evalText } = friendResult({
      marks: s.marks,
      topic: s.topic,
      fatal: s.fatal,
      fatalReason: s.fatalReason,
      memo: s.memo,
      seconds,
    });
    const topic = s.topic;
    const patient = s.door;
    s = null; // 공부 자료를 기다리는 사이 두 번 눌러 기록이 두 개 남지 않게 먼저 비운다
    persist();
    // 회선이 멈춰 있어도 결과는 보여 준다 — 공부 자료(예시 문장)는 2.5초까지만 기다린다.
    const study = getStudy ? await Promise.race([getStudy(topic), new Promise((r) => setTimeout(() => r(null), 2500))]) : null;
    const records = getRecords ? getRecords().filter(isFriendRecord) : null; // 저장 전 목록 — 지난번 친구 연습과 비교(AI 채점과는 견주지 않는다)
    $("frResultBody").innerHTML =
      evalCardHtml({
        record,
        mdText: evalText,
        topic,
        scored,
        nextHtml: "",
        records,
        canStudy: canStudy ? canStudy() : true,
        timing: null,
        study, // 말한 내용이 없어(관찰자 채점) X 인 칸에만 예시가 붙는다
        patient,
      }) +
      `<div class="iv-next">` +
      `<button type="button" class="btn small primary" data-fr-again="${esc(topic)}">같은 주제로 다시</button>` +
      `<button type="button" class="btn small" data-fr-again="">새 케이스</button></div>`;
    show("result");
    window.scrollTo(0, 0);
    await saveRecord(record, evalText, topic);
  });

  async function saveRecord(record, evalText, topic, docId = doc(collection(db, "records")).id) {
    const msg = $("frSaveMsg");
    const user = auth.currentUser;
    if (!user) {
      msg.textContent = "로그인하지 않아 기록에는 남지 않았습니다.";
      return;
    }
    msg.textContent = "기록에 저장하는 중…";
    try {
      const { detail, rec } = buildRecordDocs({
        uid: user.uid,
        record,
        evalText,
        script: "",
        consent: false,
        topicLabel: topic,
        sessionId: `friend-${Date.now().toString(36)}`,
        aiModel: FRIEND_MODEL,
        createdAt: serverTimestamp(),
        chunk: chunkText,
      });
      // 한 묶음으로 쓴다 — 하나씩 기다리면 끊긴 상태에서 목록 문서가 올라가지 않는다(interview.js saveRecord 와 같은 이유).
      const batch = writeBatch(db);
      batch.set(doc(db, "recordDetails", docId), detail);
      batch.set(doc(db, "records", docId), rec);
      await batch.commit();
      msg.textContent = "기록 탭에 저장했습니다 (채점한 사람의 계정).";
    } catch (err) {
      console.warn("친구 연습 기록 저장 실패", err?.code || err?.message);
      msg.textContent =
        err?.code === "permission-denied"
          ? "기록에 저장하지 못했습니다. 승인된 계정인지 확인해 주세요. "
          : "기록에 저장하지 못했습니다. 인터넷 연결을 확인해 주세요. ";
      const again = document.createElement("button");
      again.type = "button";
      again.className = "btn small";
      again.textContent = "다시 저장";
      again.addEventListener("click", () => saveRecord(record, evalText, topic, docId)); // 같은 문서 번호라 두 번 남지 않는다
      msg.appendChild(again);
    }
  }

  resultEl.addEventListener("click", (e) => {
    const again = e.target.closest("[data-fr-again]");
    if (again) {
      const sel = $("frTopic");
      if ([...sel.options].some((o) => o.value === again.dataset.frAgain)) sel.value = again.dataset.frAgain;
      show("setup");
      $("btnFrStart").click();
      return;
    }
    const f = e.target.closest("[data-score-filter]");
    if (f) {
      const card = f.closest(".iv-eval-card");
      card?.querySelector(".iv-score")?.classList.toggle("only-missed", f.dataset.scoreFilter === "missed");
      card?.querySelectorAll("[data-score-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b === f)));
      return;
    }
    const st = e.target.closest("[data-study]");
    if (st && onStudy) {
      const card = st.closest(".iv-eval-card");
      const topic = card?.querySelector(".iv-eval-topic")?.textContent.replace(/^케이스:\s*/, "") || "";
      onStudy(topic, st.dataset.study || null);
    }
  });
  $("btnFrBack").addEventListener("click", () => show("setup"));

  // 새로고침 전에 하던 케이스가 있으면 이어서 연다.
  const saved = restore();
  if (saved) {
    s = saved;
    openSession();
  } else show("setup");

  return {
    /** 다른 화면에서 들어올 때 — 진행 중인 케이스가 있으면 그대로 둔다. */
    refresh() {
      if (s) paintTimer();
    },
  };
}
