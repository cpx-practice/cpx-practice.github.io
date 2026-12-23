// 면담 탭 — 학생이 자기 API 키로 브라우저에서 바로 SP 면담을 한다.
// 환자 역할 AI 는 Gemini / OpenAI / Claude / OpenRouter 중에서 고른다 (PROVIDERS 참고).
// Gemini 무료 티어가 지역 차단·503 혼잡으로 불안정해서 탭을 한동안 내려뒀었는데,
// 다른 AI 로 갈아탈 수 있게 해서 다시 열었다. 시스템 프롬프트는 제공자와 무관한 평문이다.
//
// AI 호출은 cpx-worker 를 거치지 않고 브라우저가 직접 한다. Cloudflare Worker에서
// generativelanguage.googleapis.com 으로 나가는 요청이 구글 쪽 지역 차단
// ("User location is not supported for the API use")에 걸리는 게 확인돼서, 학생
// 브라우저(실제 위치)가 직접 부르는 쪽으로 옮겼다. Worker(/interview/start)는 케이스를
// 뽑아 시스템 프롬프트만 만들어준다 — 즉 케이스 정답(dx·PE 소견)이 이제 브라우저
// 메모리에 있다. 다만 cpx-worker 저장소 자체가 공개 GitHub 레포라 케이스 JSON은
// 원래도 공개돼 있었다 — 화면 UI에 안 보이게 하는 것 이상의 은닉은 애초에 없었다.
//
// 채점이 끝나면 plugin 업로드와 같은 모양의 문서를 records/recordDetails 에 직접 쓴다
// (여기는 브라우저 세션이라 Firebase Auth 로 이미 로그인돼 있으므로 워커를 거칠 필요가 없다).

import { doc, collection, setDoc, getDoc, updateDoc, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { memoBoxHtml, activateMemoBox, bindMemo } from "./myMemo.js";
import { onAuthStateChanged, sendEmailVerification } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { TOPICS, TOPIC_GROUPS, hasNoPhysicalExam } from "./topics.js";
import { chunkText } from "./image.js";
import { writeReport, reportErrorText } from "./reportId.js";
import { escapeHtml as esc } from "./markdown.js";
import { evalCardHtml, againHtml, mockNextHtml } from "./evalView.js";
import { stripMetaNotes, looksLikeEvaluation, extractRecord, stripRecordBlock, buildTranscript, buildRecordDocs } from "./evalRecord.js";
import { isFriendRecord, scoreRecord, auditMarks, isExamStart, reconcileNarrative, reconcileTotal, cleanMarks, fatalReason, reconcileRecord, missedRequired } from "./scoring.js";
import { EXAM_SETS } from "./examSets.js";
import { phaseTimes, timingLine } from "./timing.js";
import { itemEvidence } from "./evidence.js";
import { showTurn } from "./talkJump.js";
import { interviewHint, hintText } from "./hint.js";
import { applyMarkChanges, reopenText, freeCountText } from "./export.js";
import { claimConfig, mergeCloud, cloudPayload } from "./aikeys.js";
import { initVoice } from "./voice.js";
import { timeChime, unlockChime } from "./chime.js";
import { doorBodyHtml, doorSummary, vitalsShort } from "./doorView.js";
import { RESUME_KEY, buildResumeState, readResumeState, resumeSummary } from "./ivResume.js";

const CONFIG_STORAGE = "cpx-ai-config"; // { provider, keys: {id: key}, models: {id: model}, ownerUid, cloud }
const LEGACY_GEMINI_KEY = "cpx-gemini-key"; // 예전 Gemini 전용 시절 저장 위치 — 처음 한 번 옮겨온다
const MAX_OUTPUT_TOKENS = 8192; // 평가 단계 답이 길다 (채점표 + cpx-record 블록)

// 브라우저에서 직접 부를 수 있는(CORS 허용) 제공자들. 모델 목록은 추천일 뿐이고
// 학생이 모델 칸에 아무 이름이나 적어도 된다 — 모델 이름은 자주 바뀌기 때문이다.
const PROVIDERS = {
  // 키 없이 바로 — 운영자 계정의 Cloudflare Workers AI 무료 한도로 돈다 (cpx-worker/src/aiRoutes.js).
  // 하루 전체 사용량과 1인당 면담 수가 워커에서 제한된다.
  free: {
    label: "키 없이 바로 (무료 · 하루 횟수 제한)",
    noKey: true,
    steps: [
      "API 키가 필요 없습니다. 로그인한 계정으로 바로 면담합니다.",
      "모두가 함께 쓰는 무료 한도라 하루 면담 횟수가 정해져 있습니다 (1인당 횟수는 매일 오전 9시 초기화).",
      "더 많이 연습하려면 위에서 Gemini(무료 키) 등 내 키를 쓰는 방식을 고르세요.",
    ],
    models: [],
    defaultModel: "Workers AI",
  },
  gemini: {
    label: "Google Gemini (무료 키 가능)",
    keyUrl: "https://aistudio.google.com/apikey",
    steps: [
      "구글 계정으로 로그인 후 \"Create API key\" 클릭 → 키 복사",
      "무료이며 카드 등록이 필요 없습니다. 붐빌 때는 자동으로 다른 Gemini 모델로 바꿔 재시도합니다.",
    ],
    models: ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-pro-latest"],
    defaultModel: null, // null 이면 워커(/interview/start)가 내려주는 모델을 쓴다
    // 503(혼잡)·429(한도) 때 차례로 갈아탈 모델들. 학생이 고른 모델이 맨 앞에 온다.
    fallbacks: ["gemini-flash-latest", "gemini-flash-lite-latest"],
  },
  openai: {
    label: "OpenAI (ChatGPT, 유료)",
    keyUrl: "https://platform.openai.com/api-keys",
    steps: ["\"Create new secret key\" → 키 복사 (결제 수단 등록이 필요합니다)"],
    models: ["gpt-4.1-mini", "gpt-5-mini", "gpt-6-luna", "gpt-6.1-sol"],
    defaultModel: "gpt-4.1-mini",
  },
  anthropic: {
    label: "Anthropic Claude (유료)",
    keyUrl: "https://console.anthropic.com/settings/keys",
    steps: ["\"Create Key\" → 키 복사 (크레딧 충전이 필요합니다)"],
    models: ["claude-haiku-4-5", "claude-sonnet-5-5", "claude-opus-5-5"],
    defaultModel: "claude-haiku-4-5",
  },
  openrouter: {
    label: "OpenRouter (여러 AI 한 키로, 무료 모델 있음)",
    keyUrl: "https://openrouter.ai/keys",
    steps: [
      "\"Create Key\" → 키 복사",
      "모델 이름 끝이 :free 인 모델은 무료입니다 (openrouter.ai/models 에서 검색). 한국어가 자연스러운 모델을 고르세요.",
    ],
    models: ["google/gemini-2.5-flash", "openai/gpt-4.1-mini", "anthropic/claude-haiku-4.5", "deepseek/deepseek-chat-v3-0324:free"],
    defaultModel: "google/gemini-2.5-flash",
  },
};
const MAX_TURNS = 80; // 학생 메시지 기준. 버그로 인한 무한루프 등으로부터의 안전장치일 뿐 — 비용은 학생 본인 몫이라 낮게 잡을 이유는 없다.
const START_TIMEOUT_MS = 30000; // 면담 시작·상태 확인 요청(AI 답을 기다리지 않는 요청)의 상한
const CONSENT_WAIT_MS = 1500; // 저장 앞에서 전사 저장 동의를 서버에서 다시 읽는 데 기다리는 시간
const SAVE_SLOW_MS = 6000; // 이만큼 지나도 기록 저장이 안 끝나면 연결 안내를 보인다
const $ = (id) => document.getElementById(id);

// 전사 변환(transcriptReply)은 evalRecord.js 로 옮겼다. 예전 import 경로를 위해 다시 내보낸다.
export { transcriptReply } from "./evalRecord.js";

// 주제 카드들의 Red flag 질문 — 채점 확인(auditMarks)이 학생이 이 주제의 위험 신호를 하나라도 물었는지 볼 때 쓴다.
// 공부 자료(study/*.json)에 카드에서 뽑은 질문이 있다. 못 불러오면 그 확인만 건너뛴다.
export async function redFlagQuestions(topic) {
  const d = await studyDoc(topic);
  return ((d && d.scenarios) || []).flatMap((s) => (s.flags || []).map((f) => f.q)).filter(Boolean);
}

// 주제 하나의 공부 자료. 채점 확인과 결과 창의 예시 질문(askExamples.js)이 같이 쓴다. 없는 주제이거나 못 불러오면 null.
// 실패는 기억하지 않는다 — 잠깐 끊긴 뒤 다음 기록을 열 때 다시 받아 온다.
const studyCache = new Map();
export async function studyDoc(topic) {
  const name = String(topic || "").trim();
  if (!name) return null;
  if (studyCache.has(name)) return studyCache.get(name);
  let d = null;
  try {
    const get = async (url) => {
      const res = await fetch(url, { cache: "no-cache" }); // 배포 뒤 옛 자료로 채점 확인·예시를 만들지 않게(공부 탭과 같게)
      if (!res.ok) throw new Error(`study_${res.status}`);
      return res.json();
    };
    const idx = await get("study/index.json");
    const t = (idx.topics || []).find((x) => x.name === name);
    if (t) d = await get(`study/${t.key}.json`);
  } catch (err) {
    console.warn("공부 자료를 불러오지 못함", err);
    return null;
  }
  studyCache.set(name, d);
  return d;
}

export function initInterviewTab({ db, auth, endpoint, onStudy, getRecords, getFeatures, onMockLeave, getConsent }) {
  const keyPanel = $("ivKeyPanel");
  const startPanel = $("ivStartPanel");
  const chatPanel = $("ivChatPanel");
  const keyInput = $("ivKeyInput");
  const topicSelect = $("ivTopic");
  const chatLog = $("ivChatLog");
  const chatTitle = $("ivChatTitle");
  const ivForm = $("ivForm");
  const ivInput = $("ivInput");
  const ivStatus = $("ivStatus");
  // 말로 묻기(마이크)와 환자 답 읽어 주기 — 브라우저 내장 음성 기능만 쓴다 (voice.js).
  const voice = initVoice({
    input: $("ivInput"),
    micButton: $("btnIvMic"),
    ttsToggle: $("ivTts"),
    ttsWrap: $("ivTtsWrap"),
    ttsNote: $("ivTtsNote"), // 고품질 목소리 받는 중·"AI 합성 음성" 표시
    onStatus: (msg) => {
      ivStatus.textContent = msg;
    },
    // 말로만 면담(손 안 쓰기) — 말이 끝나면 자동으로 보내고, 환자 답 뒤 다시 듣는다.
    handsToggle: $("ivHands"),
    handsWrap: $("ivHandsWrap"),
    onAutoSend: (text) => {
      if (!systemPrompt || sending) return; // 면담이 끝났거나 답을 기다리는 중이면 입력창에 남겨 둔다
      sendMessage(text);
    },
  });
  const startErr = $("ivStartErr");
  const startAlt = $("ivStartAlt"); // 무료 한도가 소진됐을 때 "내 키로 계속하기" 버튼을 담는 자리

  // 술기 카드(49-*)는 아직 웹 면담이 다루지 않는다. "나쁜 소식 전하기"(12)는 2026-12-03 부터 연다(워커가 같은 날 지원).
  // 56개를 가나다로 늘어놓으면 찾기 어려워 공부 탭과 같은 계통 묶음(optgroup)으로 보인다(2026-12-08 UX 평가). 묶음에 없는 주제는 "기타".
  {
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
      for (const n of names) {
        const opt = document.createElement("option");
        opt.value = n;
        opt.textContent = n;
        og.appendChild(opt);
      }
      topicSelect.appendChild(og);
    }
  }

  const providerSelect = $("ivProvider");
  const modelInput = $("ivModel");
  for (const [id, p] of Object.entries(PROVIDERS)) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = p.label;
    providerSelect.appendChild(opt);
  }

  // 현재 면담 상태 — 브라우저 메모리에 있다. 기본(키 없이) 면담은 새로고침해도 이어 가도록 대화·세션 번호를
  // localStorage 에도 둔다(saveResume, ivResume.js). 본인 키 면담·모의고사는 새로고침하면 사라진다.
  let systemPrompt = null;
  let workerModel = null; // 워커가 권하는 Gemini 기본 모델
  let safetySettings = null;
  let history = []; // 제공자 중립 형식 [{role:"user"|"assistant", text, at}] — at 은 영역별 걸린 시간(timing.js)용 시각
  let ivStartedAt = 0; // 면담을 시작한 시각 (영역별 걸린 시간의 출발점)
  let topicLabel = "";
  let sessionId = null;
  // 이번 면담에서 힌트를 본 횟수 — 결과 창에 한 줄로 알려 준다(점수와는 무관).
  let hintsUsed = 0;
  // 힌트 단추는 연습 모드에서만 — 시험 모드·모의고사에서는 숨긴다.
  function syncHintButton() {
    $("btnHint").classList.toggle("hidden", examMode() || !!mock);
  }
  let evalDone = false; // 평가가 끝났는지 — 오류 제보에 주제를 넣어도 되는 때(평가 전에는 무작위 케이스를 가려야 한다)
  let sending = false;
  let walkedOut = false; // 환자가 퇴실한 면담 — 서버(misconduct.js)의 고정 응답을 알아보고 입력을 막는다

  let lastModelUsed = "";
  let freeModel = ""; // 워커가 알려준 Workers AI 모델 id (기록의 aiModel 에 남긴다)
  let aiSessionId = null; // "키 없이" 모드 — 시스템 프롬프트는 워커 KV 에 있고 이 id 로 찾는다

  // ---------------- AI 설정 (제공자·키·모델) ----------------

  function loadConfig() {
    let cfg = null;
    try {
      cfg = JSON.parse(localStorage.getItem(CONFIG_STORAGE) || "null");
    } catch {
      /* 손상됐거나 저장소를 못 쓰면 새로 시작 */
    }
    cfg = cfg && typeof cfg === "object" ? cfg : {};
    cfg.provider = PROVIDERS[cfg.provider] ? cfg.provider : "free";
    cfg.keys = cfg.keys || {};
    cfg.models = cfg.models || {};
    if (!cfg.keys.gemini) {
      try {
        const legacy = localStorage.getItem(LEGACY_GEMINI_KEY);
        if (legacy) {
          // 옮긴 뒤에는 옛 자리를 비운다 — 남겨 두면 한 브라우저를 나눠 쓰는 다음 사람 설정에 앞사람 키가 들어갔다(2026-12-23 검수).
          cfg.keys.gemini = legacy;
          localStorage.setItem(CONFIG_STORAGE, JSON.stringify(cfg));
          localStorage.removeItem(LEGACY_GEMINI_KEY);
        }
      } catch {
        /* 무시 */
      }
    }
    return cfg;
  }
  let config = loadConfig();
  function saveConfig() {
    try {
      localStorage.setItem(CONFIG_STORAGE, JSON.stringify(config));
    } catch {
      /* 프라이빗 브라우징 등에서는 저장이 안 될 수 있다 — 이번 세션만 메모리로 대체 */
    }
  }

  const currentProvider = () => config.provider;
  const getKey = () => config.keys[config.provider] || "";
  const isFree = () => !!PROVIDERS[config.provider].noKey;
  const isReady = () => isFree() || !!getKey();
  function getModel() {
    if (isFree()) return freeModel || "Workers AI";
    const p = PROVIDERS[config.provider];
    return config.models[config.provider] || p.defaultModel || workerModel || p.models[0];
  }

  // 설정 화면을 고른 제공자에 맞게 다시 그린다 (안내 단계·추천 모델·저장된 키).
  function renderProviderForm(id) {
    const p = PROVIDERS[id];
    providerSelect.value = id;
    renderCloudControls(!!p.noKey);
    keyInput.classList.toggle("hidden", !!p.noKey);
    modelInput.closest("label").classList.toggle("hidden", !!p.noKey);
    $("btnSaveKey").textContent = p.noKey ? "이걸로 시작" : "저장";
    if (p.noKey) {
      $("ivProviderSteps").innerHTML = p.steps.map((t) => `<li>${esc(t)}</li>`).join("") + `<li id="ivFreeStatus">오늘 남은 양 확인 중...</li>`;
      refreshFreeStatus();
      return;
    }
    $("ivProviderSteps").innerHTML =
      `<li><a href="${p.keyUrl}" target="_blank" rel="noopener">${esc(p.keyUrl.replace(/^https:\/\//, ""))}</a> 접속</li>` +
      p.steps.map((t) => `<li>${esc(t)}</li>`).join("") +
      `<li>아래 칸에 붙여넣기</li>`;
    $("ivModelList").innerHTML = p.models.map((m) => `<option value="${esc(m)}"></option>`).join("");
    modelInput.value = config.models[id] || "";
    modelInput.placeholder = p.defaultModel || workerModel || p.models[0];
    $("ivModelHint").textContent = "비워두면 기본 모델을 씁니다.";
    keyInput.value = config.keys[id] || "";
  }
  providerSelect.addEventListener("change", () => renderProviderForm(providerSelect.value));

  function renderAiSummary() {
    // 기본(키 없이 바로)이면 안내를 숨긴다 — 본인 키를 쓸 때만 어떤 AI 인지 알린다(2026-12-08 사용자 요청).
    const el = $("ivAiSummary");
    el.textContent = isFree()
      ? ""
      : `AI: ${PROVIDERS[currentProvider()].label} · 모델 ${getModel()}${config.cloud ? " · 계정에 키 저장됨" : ""}`;
    el.classList.toggle("hidden", !el.textContent);
  }

  // 오늘 무료 면담이 남았는지 — 설정 화면에서 미리 알려준다 (워커 /interview/ai/status).
  async function refreshFreeStatus() {
    const el = () => $("ivFreeStatus");
    try {
      // 로그인돼 있으면 토큰을 붙여 "오늘 3/5회 남음"을 받는다. 토큰을 못 붙이면 공용 정보만 받는다.
      const st = await callWorker("/interview/ai/status", undefined, { withAuth: !!auth.currentUser });
      if (!el()) return;
      if (!st.enabled) el().textContent = "지금은 이 방식을 쓸 수 없습니다. 다른 AI를 고르거나 잠시 후 다시 확인해 주세요.";
      else if (!st.canStart) el().textContent = "지금은 무료 면담이 모두 소진됐습니다. " + reopenText(st.resetsAt);
      else el().textContent = freeCountText(st) || `오늘 무료 면담 가능 · 1인당 하루 ${st.perUserDaily}회`;
    } catch {
      if (el()) el().textContent = "남은 양을 확인하지 못했습니다.";
    }
  }

  function showKeyPanel() {
    keyPanel.classList.remove("hidden");
    startPanel.classList.add("hidden");
    chatPanel.classList.add("hidden");
  }
  // ---------------- 시험 모드 ----------------
  // 2026-12-08 사용자 요청: 실제 시험처럼 지난 대화를 돌아볼 수 없게, 대화 칸에는 방금 오간 말 하나만 남긴다.
  // 연습 모드(기본)는 지금처럼 전부 보인다. 평가가 끝나면 시험 모드여도 전체 대화를 다시 보여 준다.
  // 지난 말은 지우지 않고 .iv-old 로 가린다(style.css) — 평가·기록에 쓰는 history 는 그대로다.
  const MODE_KEY = "cpx-iv-mode";
  const modeSelect = $("ivMode");
  try {
    const saved = localStorage.getItem(MODE_KEY);
    if (saved && modeSelect && [...modeSelect.options].some((o) => o.value === saved)) modeSelect.value = saved;
  } catch {}
  modeSelect?.addEventListener("change", () => {
    try {
      localStorage.setItem(MODE_KEY, modeSelect.value);
    } catch {}
  });
  const examMode = () => chatLog.classList.contains("iv-exam");
  function hideOlderMessages() {
    if (!examMode()) return;
    chatLog.querySelectorAll(":scope > .iv-msg:not(.iv-typing), :scope > .iv-topicbar").forEach((el) => el.classList.add("iv-old"));
  }
  function revealAllMessages() {
    chatLog.classList.remove("iv-exam");
    scrollToBottom();
  }

  // ---------------- 면담 타이머 ----------------
  // 실제 시험처럼 남은 시간을 보여 준다. 시간이 다 돼도 면담을 끊지는 않고 안내만 한다.
  const TIMER_KEY = "cpx-iv-timer";
  const timerSelect = $("ivTimer");
  const timerShow = $("ivTimerShow");
  let timerId = null;
  try {
    const saved = localStorage.getItem(TIMER_KEY);
    if (saved && timerSelect && [...timerSelect.options].some((o) => o.value === saved)) timerSelect.value = saved;
  } catch {}
  timerSelect?.addEventListener("change", () => {
    try {
      localStorage.setItem(TIMER_KEY, timerSelect.value);
    } catch {}
  });
  // 모드·시간 제한은 눌러 고르는 단추로 보여 준다. 값은 숨은 select 가 들고 있어 나머지 코드는 그대로 select 를 읽는다.
  function bindChoice(select) {
    const group = document.querySelector(`.iv-choice[data-for="${select?.id}"]`);
    if (!select || !group) return;
    const buttons = [...group.querySelectorAll("button[data-value]")];
    const paint = () => buttons.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.value === select.value)));
    buttons.forEach((b) =>
      b.addEventListener("click", () => {
        if (select.value === b.dataset.value) return;
        select.value = b.dataset.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }),
    );
    // 화살표로 옮기기(라디오 묶음처럼).
    group.addEventListener("keydown", (e) => {
      const i = buttons.indexOf(document.activeElement);
      if (i < 0 || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      const next = buttons[(i + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length];
      next.focus();
      next.click();
    });
    select.addEventListener("change", paint);
    paint();
  }
  bindChoice(modeSelect);
  bindChoice(timerSelect);

  function stopTimer() {
    if (timerId) clearInterval(timerId);
    timerId = null;
    timerShow?.classList.add("hidden");
    timerShow?.classList.remove("warn", "over");
  }
  // startAt — 이어 간 면담은 처음 시작한 시각부터 잰다(새로고침했다고 시간이 다시 늘지 않게).
  function startTimer(startAt = Date.now()) {
    stopTimer();
    const min = Number(timerSelect?.value || 0);
    if (!min || !timerShow) return;
    const end = startAt + min * 60 * 1000;
    let noted = end <= Date.now(); // 이미 지난 시간이면 끝 알림을 다시 울리지 않는다
    let warned = min < 5 || end - Date.now() <= 120 * 1000; // 2분 전 알림은 5분 이상일 때만, 이미 지났으면 다시 안 울린다
    const tick = () => {
      const left = Math.round((end - Date.now()) / 1000);
      const a = Math.abs(left);
      const mmss = `${Math.floor(a / 60)}:${String(a % 60).padStart(2, "0")}`;
      timerShow.textContent = left >= 0 ? `남은 시간 ${mmss}` : `시간 초과 +${mmss}`;
      timerShow.classList.toggle("warn", left <= 60 && left >= 0);
      timerShow.classList.toggle("over", left < 0);
      // 시험장처럼 끝나기 전·끝날 때 소리와 진동으로 알린다 — 전에는 타이머 색만 바뀌어 화면을 안 보면 몰랐다(2026-12-11 점검).
      // 2분 전 알림은 대화 칸에 말풍선을 넣지 않는다(시험 모드는 새 말풍선이 오면 지난 환자 답을 가린다).
      if (!warned && left <= 120 && left > 0) {
        warned = true;
        timeChime(1);
        ivStatus.textContent = "2분 남았습니다.";
        setTimeout(() => { if (ivStatus.textContent === "2분 남았습니다.") ivStatus.textContent = ""; }, 6000);
      }
      if (left < 0 && !noted) {
        noted = true;
        timeChime(2);
        addBubble("__note", "정해 둔 시간이 지났습니다. 마무리하고 평가를 받아 보세요.");
      }
    };
    timerShow.classList.remove("hidden");
    tick();
    timerId = setInterval(tick, 1000);
  }

  function showStartPanel() {
    stopTimer();
    clearResult();
    keyPanel.classList.add("hidden");
    startPanel.classList.remove("hidden");
    chatPanel.classList.add("hidden");
    startErr.classList.add("hidden");
    startAlt.classList.add("hidden");
    renderAiSummary();
  }
  function showChatPanel(startAt) {
    keyPanel.classList.add("hidden");
    startPanel.classList.add("hidden");
    chatPanel.classList.remove("hidden");
    startTimer(startAt);
  }

  if (isReady()) showStartPanel();
  else {
    renderProviderForm(currentProvider());
    showKeyPanel();
  }

  // ---------------- 계정에 키 저장 (선택) ----------------
  // 기본은 이 브라우저에만 둔다. 사용자가 체크박스를 켠 경우에만 워커(/interview/ai/keys, KV)에 올린다 — 본인 토큰으로만 본인 것을 읽고 쓴다. Firebase 규칙은 필요 없다.

  // 2026-12-03: 서버 쪽 키 암호화 비밀값이 아직 없어 계정 저장을 꺼 두었다(워커도 put 을 403 save_disabled 로 거절한다).
  // 체크박스를 숨기고 새로 올리지 않는다. 예전에 올려 둔 키는 로그인 때 그대로 받아 오고, "저장된 키 모두 삭제"로 지울 수 있다.
  // 다시 켜려면 워커에 KEY_ENCRYPTION_SECRET 을 넣은 뒤 이 값을 true 로 바꾼다.
  const CLOUD_SAVE_ENABLED = false;

  let autoKeyPanel = false; // 키가 없어서 처음부터 설정 화면이 떠 있는 경우 — 계정에서 키를 받아오면 시작 화면으로 넘어간다

  function renderCloudControls(noKey) {
    $("ivCloudBox").classList.toggle("hidden", noKey || !CLOUD_SAVE_ENABLED);
    $("ivCloudSave").checked = config.cloud === true;
    $("btnDeleteCloudKeys").classList.toggle("hidden", !(config.cloud || Object.keys(config.keys).length));
  }
  async function pushCloud() {
    await callWorker("/interview/ai/keys", { action: "put", ...cloudPayload(config) }, { withAuth: true });
  }
  async function deleteCloud() {
    await callWorker("/interview/ai/keys", { action: "delete" }, { withAuth: true });
  }

  // 로그인하면: 이 브라우저의 설정이 내 것인지 확인하고(다른 계정 것이면 비운다), 계정에 저장해 둔 키를 합친다.
  async function syncAccountKeys(user) {
    const before = JSON.stringify(config);
    config = claimConfig(config, user.uid);
    try {
      const data = await callWorker("/interview/ai/keys", { action: "get" }, { withAuth: true });
      if (data && data.aiKeys && Object.keys(data.aiKeys).length) config = mergeCloud(config, data);
      else config.cloud = false;
    } catch {
      /* 서버에 닿지 않거나 오프라인 — 이 기기의 설정만 쓴다 */
    }
    saveConfig();
    if (JSON.stringify(config) === before) return;
    if (!keyPanel.classList.contains("hidden")) {
      if (autoKeyPanel && isReady()) showStartPanel();
      else renderProviderForm(currentProvider());
    } else {
      renderAiSummary();
    }
    autoKeyPanel = false;
  }

  $("btnSaveKey").addEventListener("click", async () => {
    const id = providerSelect.value;
    const noKey = !!PROVIDERS[id].noKey;
    if (noKey) {
      config.provider = id;
    } else {
      const k = keyInput.value.trim();
      if (!k) return;
      config.provider = id;
      config.keys[id] = k;
      const m = modelInput.value.trim();
      if (m) config.models[id] = m;
      else delete config.models[id];
    }
    const wantCloud = noKey ? config.cloud === true : $("ivCloudSave").checked;
    const hadCloud = config.cloud === true;
    const msg = $("ivKeySavedMsg");
    msg.textContent = "";
    if (!CLOUD_SAVE_ENABLED) {
      // 계정 저장이 꺼져 있으면 이 기기에만 저장한다. 계정에 남은 예전 사본은 건드리지 않는다(지우기는 삭제 버튼으로).
      saveConfig();
      keyInput.value = "";
      showStartPanel();
      return;
    }
    try {
      if (wantCloud) {
        config.cloud = true;
        await pushCloud();
      } else if (hadCloud) {
        await deleteCloud(); // 체크를 껐으면 계정에 올려 둔 사본도 지운다
        config.cloud = false;
      }
    } catch {
      // 이 기기에는 저장하되, 계정 저장은 실패했음을 알린다 (서버 연결 문제 등).
      config.cloud = hadCloud;
      saveConfig();
      renderCloudControls(noKey); // 이 기기에는 키가 저장됐으니 삭제 버튼도 보여 준다
      msg.textContent = "이 기기에는 저장했지만 계정에는 저장하지 못했습니다 (서버 연결 문제일 수 있습니다). 다시 시도하려면 저장을 누르세요.";
      return;
    }
    saveConfig();
    keyInput.value = "";
    showStartPanel();
  });

  $("btnDeleteCloudKeys").addEventListener("click", async () => {
    if (!confirm("저장된 키를 이 기기와 내 계정에서 모두 지울까요?\n다시 쓰려면 키를 새로 붙여넣어야 합니다.")) return;
    const msg = $("ivKeySavedMsg");
    let cloudDeleted = true;
    try {
      await deleteCloud();
    } catch {
      cloudDeleted = false;
    }
    config.keys = {};
    config.models = {};
    config.provider = "free";
    config.cloud = false;
    saveConfig();
    keyInput.value = "";
    renderProviderForm("free");
    msg.textContent = cloudDeleted ? "이 기기와 계정에서 지웠습니다." : "이 기기에서는 지웠지만 계정의 사본을 지우지 못했습니다. 잠시 후 다시 시도해 주세요.";
  });

  $("btnChangeKey").addEventListener("click", () => {
    renderProviderForm(currentProvider());
    showKeyPanel();
  });

  // 필요한 함수·변수가 모두 선언된 뒤에 등록한다.
  autoKeyPanel = !keyPanel.classList.contains("hidden");
  onAuthStateChanged(auth, (user) => {
    if (user) syncAccountKeys(user);
    offerResume(user);
  });

  // ---------------- 채팅 로그 렌더링 ----------------

  // CSS 의 scroll-behavior: smooth 는 애니메이션 도중에 말풍선·입력 중 표시가 바뀌면 끝까지 못 가고 멈춘다.
  // 새 메시지는 항상 맨 아래가 보여야 하므로 여기서는 즉시 이동한다.
  function scrollToBottom() {
    chatLog.scrollTo({ top: chatLog.scrollHeight, behavior: "instant" });
  }

  // 케이스 주제(특히 무작위로 뽑힌 것)는 실제 시험처럼 학생이 미리 알면 안 되므로
  // 여기서는 절대 이름을 보여주지 않는다. 평가가 끝난 뒤 showEvalResult 에서만 공개한다.
  // 지시문 — 진료실 안에서 보는 환자 정보(doorView.js). 시간은 면담 시작부터 그대로 흐른다.
  // 예전 워커처럼 door 가 없으면 칸을 숨긴다. 폰에서는 첫 말을 보내면 접어서 대화 칸을 넓힌다(요약 한 줄은 남고, 누르면 다시 펼친다).
  const doorBox = $("ivDoor");
  let doorNow = null; // 평가 보정에서 이상 활력징후를 다뤘는지 볼 때 쓴다 (scoring.js abnormalVitals)
  function showDoor(door) {
    doorNow = door || null;
    const body = doorBodyHtml(door);
    $("ivDoorBody").innerHTML = body;
    $("ivDoorSum").textContent = doorSummary(door);
    $("ivDoorVit").textContent = vitalsShort(door && door.vitals);
    doorBox.open = true;
    doorBox.classList.toggle("hidden", !body);
  }
  function foldDoorOnSmallScreen() {
    if (doorBox.open && !doorBox.classList.contains("hidden") && window.matchMedia?.("(max-width: 640px), (max-height: 480px) and (max-width: 999px)").matches) doorBox.open = false;
  }

  function addTopicBar() {
    const bar = document.createElement("div");
    bar.className = "iv-topicbar";
    bar.innerHTML = `<span class="dot"></span> 면담이 시작되었습니다 — 먼저 말을 걸어보세요`;
    chatLog.appendChild(bar);
  }

  // 환자 답을 앞에서부터 한 글자씩 보여 준다 (말하는 느낌). 응답은 이미 다 받아 둔 상태라 서버와는 무관하다.
  // 길어도 2초 안에 끝나게 속도를 맞추고, 말풍선을 누르거나 다음 말을 보내면 바로 다 보여 준다.
  // 움직임 줄이기를 켠 기기에서는 하지 않는다.
  let finishTyping = null;
  const REDUCED_MOTION = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  function typeOut(el, text) {
    finishTyping?.();
    const chars = [...text];
    if (REDUCED_MOTION || chars.length < 2) {
      el.textContent = text;
      return;
    }
    const perChar = Math.max(8, Math.min(35, Math.floor(2000 / chars.length)));
    let i = 0;
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      el.textContent = text;
      el.classList.remove("typing-out");
      el.removeEventListener("click", done);
      if (finishTyping === done) finishTyping = null;
      scrollToBottom();
    };
    finishTyping = done;
    el.classList.add("typing-out");
    el.addEventListener("click", done);
    el.textContent = "";
    const step = () => {
      i = Math.min(chars.length, i + 1);
      el.textContent = chars.slice(0, i).join("");
      if (i % 8 === 0) scrollToBottom();
      if (i >= chars.length) return done();
      timer = setTimeout(step, perChar);
    };
    step();
  }

  function addBubble(role, text) {
    finishTyping?.(); // 앞 말풍선이 아직 나오는 중이면 마저 다 보여 준다
    if (role !== "__note") hideOlderMessages(); // 시험 모드 — 새 말이 오면 지난 말은 가린다
    const row = document.createElement("div");
    if (role === "__walkout") {
      row.className = "iv-msg iv-note iv-walkout";
      row.innerHTML = `<span class="iv-bubble">🚪 ${esc(text)}</span>`;
    } else if (role === "__note") {
      row.className = "iv-msg iv-note";
      row.innerHTML = `<span class="iv-bubble">${esc(text)}</span>`;
    } else {
      const isMe = role === "의사";
      row.className = "iv-msg " + (isMe ? "iv-me" : "iv-them");
      const avatar = isMe ? "" : `<span class="iv-avatar" aria-hidden="true">🧑‍🦱</span>`;
      const bubble = `<span class="iv-bubble">${esc(text).replace(/\n/g, "<br>")}</span>`;
      row.innerHTML = isMe ? bubble : avatar + bubble;
      if (role === "환자") {
        const el = row.querySelector(".iv-bubble");
        el.classList.add("iv-said"); // 줄바꿈을 글자로 보여 주므로 pre-wrap (style.css)
        chatLog.appendChild(row);
        typeOut(el, String(text));
        scrollToBottom();
        return row;
      }
    }
    chatLog.appendChild(row);
    scrollToBottom();
    return row;
  }

  // 서버가 무례·부정행위로 환자를 퇴실시키면 고정 응답이 온다. 말풍선 대신 안내 카드로 보이고, "평가"만 받는다.
  const WALKOUT_REPLY = /^\(환자(가 화를 내며[\s\S]*진료실을 나가 버렸|는 이미 진료실을 나갔)[\s\S]{0,120}\)$/;
  function setWalkedOut(on) {
    walkedOut = on;
    ivInput.disabled = on;
    ivInput.placeholder = on ? '환자가 나갔습니다 — "평가"를 눌러주세요' : "메시지를 입력하세요";
    $("btnIvSend").disabled = on || sending;
    $("btnCuePE").disabled = on;
    $("btnCueEval").classList.toggle("primary", on);
    $("btnCueEval").classList.toggle("ghost", !on);
    if (on) $("btnCueEval").focus();
  }

  // 점수 표·복습·비교·모의고사 요약 등 결과 창 HTML 은 evalView.js 에 있다.

  // 채점 결과는 대화창 안이 아니라 별도 창(#ivResultBackdrop)으로 보여 준다. 창을 닫아도 면담 화면의
  // "결과 보기" 버튼으로 다시 열 수 있다.
  const resultBackdrop = $("ivResultBackdrop");
  const resultReopen = $("btnIvResultReopen");
  function openResult() {
    resultBackdrop.classList.remove("hidden");
    $("btnIvResultExit").focus();
  }
  function closeResult() {
    resultBackdrop.classList.add("hidden");
  }
  // showStartPanel 이 초기화 때 먼저 부르므로, 이 아래에 선언된 const 를 참조하지 않고 요소를 직접 찾는다.
  function clearResult() {
    $("ivResultBackdrop").classList.add("hidden");
    $("ivResultBody").innerHTML = "";
    $("btnIvResultReopen").classList.add("hidden");
    evalDone = false;
  }
  $("btnIvResultClose").addEventListener("click", closeResult);
  $("btnIvResultExit").addEventListener("click", () => {
    closeResult();
    $("btnEndInterview").click(); // 평가가 끝난 면담이라 확인창 없이 시작 화면으로 돌아간다
  });
  resultReopen.addEventListener("click", openResult);
  resultBackdrop.addEventListener("click", (e) => {
    if (e.target === resultBackdrop) closeResult();
  });
  // 위에 겹쳐 뜬 창부터 Esc 로 닫는다: 오류 제보 창 → 채점 결과 창.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("ivEvalBackdrop").classList.contains("hidden")) $("ivEvalBackdrop").classList.add("hidden");
    else if (!$("ivReportBackdrop").classList.contains("hidden")) closeReport();
    else if (!resultBackdrop.classList.contains("hidden")) closeResult();
  });

  // ---------------- 면담 중·직후 오류 제보 ----------------
  // 면담은 전체 화면이라 오류 제보 탭이 가려진다. 여기서 바로 보낸다 — 저장 형식은 오류 제보 탭과 같다(관리자 화면에 같이 모인다).
  const reportBackdrop = $("ivReportBackdrop");
  function openReport() {
    $("ivReportErr").textContent = "";
    $("ivReportDone").classList.add("hidden");
    reportBackdrop.classList.remove("hidden");
    $("ivReportText").focus();
  }
  function closeReport() {
    reportBackdrop.classList.add("hidden");
  }
  $("btnIvReport").addEventListener("click", openReport);
  $("btnIvResultReport").addEventListener("click", openReport);
  $("btnIvReportClose").addEventListener("click", closeReport);
  reportBackdrop.addEventListener("click", (e) => {
    if (e.target === reportBackdrop) closeReport();
  });
  $("ivReportText").addEventListener("input", () => {
    $("ivReportCount").textContent = `${$("ivReportText").value.length} / 1800`;
  });
  $("btnIvReportSend").addEventListener("click", async () => {
    const user = auth.currentUser;
    const raw = $("ivReportText").value.trim();
    const err = $("ivReportErr");
    err.textContent = "";
    if (!user) return;
    if (!raw) {
      err.textContent = "내용을 적어주세요.";
      return;
    }
    const btn = $("btnIvReportSend");
    btn.disabled = true;
    try {
      let nickname = "";
      try {
        const prof = await getDoc(doc(db, "users", user.uid));
        nickname = prof.exists() ? prof.data().nickname || "" : "";
      } catch {
        /* 프로필을 못 읽어도 제보는 보낸다 */
      }
      // 재현에 필요한 면담 정보를 붙인다. 주제는 평가가 끝난 뒤에만 — 평가 전에 보내도 무작위 케이스가 드러나지 않게.
      const info = [`세션 ${aiSessionId || sessionId || "-"}`, evalDone ? `주제 ${topicLabel}` : "진행 중", `AI ${currentProvider()}`].join(" · ");
      await writeReport(user.uid, (id) => setDoc(doc(db, "reports", id), {
        uid: user.uid,
        nickname: nickname || user.displayName || "",
        email: user.email || "",
        text: `${raw}\n\n[면담 정보] ${info}`.slice(0, 2000),
        page: evalDone ? "면담 · 평가 후" : "면담 · 진행 중",
        agent: navigator.userAgent.slice(0, 300),
        status: "open",
        hasImage: false,
        createdAt: serverTimestamp(),
      }));
      $("ivReportText").value = "";
      $("ivReportCount").textContent = "0 / 1800";
      $("ivReportDone").classList.remove("hidden");
      setTimeout(closeReport, 1600);
    } catch (e) {
      err.textContent = reportErrorText(e);
    } finally {
      btn.disabled = false;
    }
  });

  // 결과 창의 "같은 주제로 다시" · "무작위로 새 면담" — 이 면담을 끝내고 그 주제로 곧바로 새 면담을 시작한다.
  // 같은 주제여도 시나리오는 다시 무작위로 뽑힌다.
  bindMemo($("ivResultBody"), (id, text) => updateDoc(doc(db, "records", id), { myMemo: text }));
  $("ivResultBody").addEventListener("click", (e) => {
    const b = e.target.closest("[data-again]");
    if (!b) return;
    $("btnIvResultExit").click(); // 평가가 끝난 면담이라 확인창 없이 시작 화면으로 돌아간다
    topicSelect.value = b.dataset.again;
    topicSelect.dispatchEvent(new Event("change", { bubbles: true }));
    $("btnStartInterview").click();
  });
  // "내가 한 말" 인용을 누르면 결과 창 아래 "대화 다시 보기"를 펼쳐 그 줄을 보여 준다.
  $("ivResultBody").addEventListener("click", (e) => {
    const q = e.target.closest("[data-turn]");
    if (q) showTurn($("ivResultBody"), q.dataset.turn);
  });
  $("ivResultBody").addEventListener("click", (e) => {
    const b = e.target.closest("[data-study]");
    if (!b || !onStudy) return;
    const topic = $("ivResultBody").dataset.topic;
    $("btnIvResultExit").click(); // 결과 창을 닫고 면담을 끝낸 뒤(평가가 끝나 확인창 없음) 공부 탭으로 간다
    onStudy(topic, b.dataset.study || "");
  });

  function showEvalResult(record, mdText, topic, scored, { timing = null, evidence = null, talk = null, study = null } = {}) {
    let nextHtml;
    const hintLine = hintsUsed ? `<p class="hint iv-hint-used">이번 면담에서 힌트를 ${hintsUsed}번 봤습니다. 다음엔 힌트 없이 해 보세요.</p>` : "";
    if (mock && !mock.finished) {
      mock.results.push({ topic: topic || "무작위", total: typeof record.total === "number" ? record.total : null, marks: cleanMarks(record.marks) });
      nextHtml = mockNextHtml(mock);
      if (mock.results.length >= mock.total) mock.finished = true; // 결과 창을 닫고 나가면 btnEndInterview 가 홈으로 보낸다
    } else {
      nextHtml = againHtml(topic, [...topicSelect.options].some((o) => o.value === topic));
    }
    $("ivResultBody").innerHTML = evalCardHtml({
      record,
      mdText,
      topic,
      scored,
      nextHtml,
      // 같은 주제를 전에 면담한 적이 있으면 그때와 견준다(관리자 기능 스위치 compare).
      records: getRecords && getFeatures && getFeatures().compare ? getRecords().filter((r) => !isFriendRecord(r)) : null, // 친구 연습(사람 채점)과는 견주지 않는다
      canStudy: !!onStudy,
      timing,
      evidence,
      talk,
      talkInCard: true,
      study,
      patient: doorNow,
      hintHtml: hintLine,
    });
    // 내 메모 — 기록이 저장되면(saveRecord) 저장 단추가 열린다.
    $("ivResultBody").insertAdjacentHTML("beforeend", memoBoxHtml(""));
    $("ivResultBody").dataset.topic = topic || "";
    $("ivResultBody").scrollTop = 0;
    evalDone = true;
    stopTimer();
    revealAllMessages(); // 시험 모드도 평가가 끝나면 전체 대화를 돌아볼 수 있다
    resultReopen.classList.remove("hidden");
    openResult();
  }

  // ---------------- 모의고사 (실험 기능 — 관리자가 켜야 시작 화면에 보인다) ----------------
  // 무작위 주제를 정한 수만큼 연달아 면담하고, 끝나면 평균과 자주 깎인 항목을 한 번에 보여 준다.
  // 시간 제한은 시작 화면의 "시간 제한"을 그대로 쓴다. 같은 모의고사 안에서는 주제가 겹치지 않게 고른다.
  let mock = null; // { total, results: [{ topic, total, marks }], set?, mode? }
  let mockAdvancing = false; // "다음 문제"로 넘어가느라 면담을 닫는 중 — 이때는 홈으로 보내지 않는다
  function pickMockTopic() {
    const used = new Set((mock?.results || []).map((r) => r.topic));
    const pool = mock?.set ? EXAM_SETS[mock.set].topics : [...topicSelect.options].map((o) => o.value);
    const have = new Set([...topicSelect.options].map((o) => o.value));
    const opts = pool.filter((v) => v && have.has(v) && !used.has(v));
    return opts.length ? opts[Math.floor(Math.random() * opts.length)] : "";
  }
  $("ivResultBody").addEventListener("click", (e) => {
    // 점수표 "전체 / 놓친 항목만" — 만점·해당없음 줄을 숨기거나 다시 보인다.
    const filterBtn = e.target.closest("[data-score-filter]");
    if (filterBtn) {
      const card = filterBtn.closest(".iv-eval-card");
      card?.querySelector(".iv-score")?.classList.toggle("only-missed", filterBtn.dataset.scoreFilter === "missed");
      card?.querySelectorAll("[data-score-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b === filterBtn)));
      return;
    }
    if (e.target.closest("[data-mock-stop]")) {
      $("btnIvResultExit").click(); // 모의고사 중 나가기 — btnEndInterview 가 모의고사를 끝내고 홈으로 보낸다
      return;
    }
    if (!e.target.closest("[data-mock-next]")) return;
    mockAdvancing = true;
    try {
      $("btnIvResultExit").click();
    } finally {
      mockAdvancing = false;
    }
    topicSelect.value = pickMockTopic();
    topicSelect.dispatchEvent(new Event("change", { bubbles: true }));
    $("btnStartInterview").click();
  });

  let typingRow = null;
  // grading — "평가"를 보낸 뒤. 채점은 Workers AI 로 30초 넘게 걸리기도 해서, 환자 말줄임표 대신
  // "채점하는 중" 안내와 지난 초를 보여 준다(2026-12-11 점검: 36초 동안 환자가 답하는 것처럼 보였다).
  let gradingTimer = null;
  function showTyping(grading = false) {
    typingRow = document.createElement("div");
    if (grading) {
      typingRow.className = "iv-msg iv-note iv-typing iv-grading";
      typingRow.setAttribute("role", "status");
      typingRow.innerHTML =
        `<span class="iv-bubble"><b class="iv-grading-text">채점하는 중입니다 · 보통 10~40초 걸려요</b><span></span><span></span><span></span></span>`;
      const label = typingRow.querySelector(".iv-grading-text");
      const t0 = Date.now();
      gradingTimer = setInterval(() => {
        const sec = Math.round((Date.now() - t0) / 1000);
        label.textContent = sec < 5 ? "채점하는 중입니다 · 보통 10~40초 걸려요" : `채점하는 중입니다 · ${sec}초`;
      }, 1000);
    } else {
      typingRow.className = "iv-msg iv-them iv-typing";
      typingRow.innerHTML =
        `<span class="iv-avatar" aria-hidden="true">🧑‍🦱</span>` +
        `<span class="iv-bubble"><span></span><span></span><span></span></span>`;
    }
    chatLog.appendChild(typingRow);
    scrollToBottom();
  }
  function hideTyping() {
    clearInterval(gradingTimer);
    gradingTimer = null;
    typingRow?.remove();
    typingRow = null;
  }

  // ---------------- Worker: 케이스 뽑기 ----------------

  async function callWorker(path, payload, { withAuth = false } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (withAuth) {
      const user = auth.currentUser;
      if (!user) {
        const err = new Error("login_required");
        err.data = { error: "login_required" };
        err.status = 401;
        throw err;
      }
      headers.Authorization = `Bearer ${await user.getIdToken()}`;
    }
    const res = await fetch(endpoint + path, {
      method: "POST",
      headers,
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout ? AbortSignal.timeout(START_TIMEOUT_MS) : undefined, // 응답 없이 멈추면 시작 단추가 잠긴 채 남는다
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || "요청 실패");
      err.data = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function friendlyStartError(err) {
    const code = err?.data?.error;
    if (code === "unknown_topic") return "그 주제를 찾지 못했습니다.";
    if (code === "topic_not_supported") return "이 케이스는 아직 웹 면담에서 지원하지 않습니다.";
    if (code === "case_not_bundled") return "케이스를 불러오지 못했습니다. 다른 주제로 시작하거나 \"오류 제보\" 탭으로 알려 주세요.";
    const freeMsg = freeLimitMessage(err?.data);
    if (freeMsg) return freeMsg;
    return "케이스를 준비하지 못했습니다. 다시 시도해주세요.";
  }

  // "키 없이" 모드의 워커 에러 코드 → 안내 문구. 해당 없으면 null.
  function freeLimitMessage(data) {
    const code = data?.error;
    const other = " 더 연습하려면 \"AI 변경\"에서 Gemini(무료 키) 등을 고르세요.";
    if (code === "daily_budget_exhausted") return "모두가 함께 쓰는 무료 면담 한도가 소진됐습니다. " + reopenText(data.resetsAt) + other;
    if (code === "user_daily_limit") return `오늘 무료 면담을 모두 사용했습니다 (하루 ${data.limit}회). 오전 9시에 다시 열립니다.` + other;
    if (code === "rate_limited") return "요청이 너무 잦습니다. 1분쯤 뒤에 다시 시도해주세요.";
    if (code === "session_limit") return "이 면담이 너무 길어졌습니다. \"평가\"를 받거나 \"나가기\"를 눌러 새 면담을 시작해주세요.";
    if (code === "ai_disabled") return "관리자가 이 계정의 AI 면담을 꺼 두었습니다. 관리자에게 문의해 주세요.";
    if (code === "login_required" || code === "bad_token") return "로그인이 필요합니다. 다시 로그인한 뒤 시도해주세요.";
    if (code === "not_approved") return "관리자 승인 후에 쓸 수 있습니다.";
    if (code === "email_unverified") return "이메일 인증을 마친 계정만 키 없이 AI 면담을 쓸 수 있습니다. 아래 \"인증 메일 보내기\"를 누르고, 받은 메일의 링크를 누른 뒤 \"인증했어요\"를 눌러 주세요.";
    if (code === "session_expired") return "면담 세션이 만료됐습니다. \"나가기\"를 눌러 새로 시작해주세요.";
    if (code === "eval_unreadable") return "채점 결과를 읽지 못했습니다. 면담은 그대로 있으니 \"평가\"를 한 번 더 눌러 주세요.";
    if (code === "ai_busy") return "AI 서버가 잠시 혼잡합니다. 방금 보낸 말을 입력창에 다시 넣어 두었으니, 잠시 후 다시 보내주세요.";
    if (code === "ai_not_configured") return "지금은 키 없이 면담을 쓸 수 없습니다. \"AI 변경\"에서 Gemini(무료 키) 등을 골라 주세요.";
    return null;
  }

  // ---------------- AI: 실제 면담 (브라우저가 직접 호출) ----------------

  // 제공자가 돌려준 원문 에러(JSON)에서 사람이 읽을 message 만 뽑는다.
  // Gemini·OpenAI·Anthropic·OpenRouter 모두 {error:{message}} 모양이다.
  function apiDetailText(bodyText) {
    if (!bodyText) return "";
    try {
      const parsed = JSON.parse(bodyText);
      return parsed?.error?.message || (typeof parsed?.error === "string" ? parsed.error : "");
    } catch {
      return String(bodyText).slice(0, 200);
    }
  }

  function friendlyApiError(err) {
    if (err.timeout) return "응답이 너무 늦어지고 있습니다. 방금 보낸 말을 입력창에 다시 넣어 두었으니, 잠시 후 다시 보내주세요.";
    if (isFree()) {
      let data = null;
      try {
        data = JSON.parse(err.bodyText || "null");
      } catch {
        /* 무시 */
      }
      if (data?.error === "ai_timeout") return "AI 응답이 지연됐습니다. 방금 보낸 말을 입력창에 다시 넣어 두었으니, 잠시 후 다시 보내주세요.";
      // 원인을 나중에 추적할 수 있게 상태·오류 코드를 작게 덧붙인다 (사용자가 제보할 때 그대로 알려줄 수 있다).
      const code = [err.status, data?.error].filter(Boolean).join(" ");
      return freeLimitMessage(data) || `환자 응답을 받지 못했습니다. 잠시 후 다시 시도해주세요.${code ? ` (${code})` : " (연결 실패)"}`;
    }
    const name = PROVIDERS[currentProvider()].label.replace(/\s*\(.*\)$/, "");
    if (err.status === undefined) return `${name}에 연결하지 못했습니다. 인터넷 연결을 확인해주세요.`;
    const detail = apiDetailText(err.bodyText);
    const suffix = detail ? `\n(${name}: ${detail})` : "";
    const s = err.status;
    if (s === 400 && /api key|api_key/i.test(detail)) return `${name} 키가 올바르지 않습니다.` + suffix;
    if (s === 401 || s === 403) return `${name} 키가 올바르지 않거나 권한이 없습니다. "나가기" → "AI 변경"에서 키를 확인하세요.` + suffix;
    if (s === 402) return `${name} 크레딧/결제가 필요합니다.` + suffix;
    if (s === 429) return "지금 요청이 몰려 있거나 한도에 걸렸습니다. 잠시 후 다시 시도하거나 다른 AI 로 바꿔보세요." + suffix;
    if (s === 404) return `모델 "${lastModelUsed}" 을(를) 찾을 수 없습니다. "AI 변경"에서 모델 이름을 확인하세요.` + suffix;
    if (s === 503 || s === 529 || s === 500) return `${name} 서버가 지금 붐빕니다. 잠시 후 다시 시도하거나 다른 AI 로 바꿔보세요.` + suffix;
    return `${name} 요청이 실패했습니다.` + suffix;
  }

  // 응답이 오지 않고 멈추는 경우(Workers AI 호출이 걸림)를 위한 상한. 평가는 재시도까지 해서 오래 걸릴 수 있다.
  const REQUEST_TIMEOUT_MS = 90000;

  async function postJson(url, headers, body) {
    let res;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e) {
      const err = new Error(ctrl.signal.aborted ? "timeout" : "network_error"); // CORS·오프라인 — status 없음
      err.timeout = ctrl.signal.aborted;
      err.cause = e;
      throw err;
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const err = new Error("api_error");
      err.status = res.status;
      err.bodyText = await res.text();
      throw err;
    }
    return res.json();
  }

  function emptyResponse(reason) {
    const err = new Error("empty_response");
    err.blockReason = reason || null;
    return err;
  }

  // 워커가 평가 턴에 보내 준 보정 결과 {record, changes}. 학생 본인 키로 직접 부를 때는 없어서 이 화면이 직접 보정한다.
  let lastServerAudit = null;
  // 워커가 환자 답마다 붙여 주는 서명과 그 원문 — 다음 요청에 함께 돌려줘야 워커가 그 줄을 믿는다(위조한 환자 줄 차단, 2026-12-08).
  let lastReplySig = null;
  // 학생이 막 "평가"를 보냈는가 — 본인 키 채점은 낮은 온도로 불러 같은 면담이면 점수가 덜 흔들리게 한다(워커와 같은 0.2).
  const isEvalTurn = () => /^\s*평가\s*$/.test(history[history.length - 1]?.text || "");
  // 제공자별 어댑터 — 모두 (model) => 환자/채점 응답 텍스트.
  const callers = {
    async free() {
      const user = auth.currentUser;
      const run = sessionId;
      const data = await postJson(
        endpoint + "/interview/ai/chat",
        user ? { Authorization: `Bearer ${await user.getIdToken()}` } : {},
        {
          sessionId: aiSessionId,
          messages: history.map(({ role, text, raw, sig }) =>
            role === "assistant" && sig ? { role, text, sig, ...(raw !== text ? { raw } : {}) } : { role, text }
          ),
        }
      );
      if (!data?.reply) throw emptyResponse();
      if (sessionId !== run) return data.reply; // 나간 면담의 늦은 답 — 새 면담의 값을 덮지 않는다
      lastReplySig = data.sig ? { raw: data.reply, sig: data.sig } : null;
      // 평가 턴이면 워커가 같은 보정 규칙(scoring.js 사본)으로 마크·점수를 맞춰 함께 보낸다 — 화면 버전에 따라 점수가 갈리지 않게.
      lastServerAudit = data.audit || null;
      return data.reply;
    },
    async gemini(model) {
      const data = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(getKey())}`,
        {},
        {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: history.map((h) => ({ role: h.role === "user" ? "user" : "model", parts: [{ text: h.text }] })),
          safetySettings,
          generationConfig: { temperature: isEvalTurn() ? 0.2 : 0.8, maxOutputTokens: MAX_OUTPUT_TOKENS },
        }
      );
      const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
      if (!reply) throw emptyResponse(data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason);
      return reply;
    },
    async openai(model) {
      // 최신 OpenAI 추론 모델(gpt-5 계열 이후)은 temperature 를 받지 않고 max_tokens 대신
      // max_completion_tokens 를 쓴다 — 이 두 가지만 빼면 구형 모델에서도 그대로 동작한다.
      return openAiCompatible("https://api.openai.com/v1/chat/completions", {}, model, { max_completion_tokens: MAX_OUTPUT_TOKENS });
    },
    async openrouter(model) {
      return openAiCompatible(
        "https://openrouter.ai/api/v1/chat/completions",
        { "HTTP-Referer": location.origin, "X-Title": "CPXpert" },
        model
      );
    },
    async anthropic(model) {
      const data = await postJson(
        "https://api.anthropic.com/v1/messages",
        {
          "x-api-key": getKey(),
          "anthropic-version": "2023-06-01",
          // 학생 본인 키를 본인 브라우저에서만 쓰는 구조라 직접 호출을 허용한다.
          "anthropic-dangerous-direct-browser-access": "true",
        },
        {
          model,
          system: systemPrompt,
          max_tokens: MAX_OUTPUT_TOKENS,
          // 매 턴 시스템 프롬프트+대화 전체를 다시 보내므로 캐시를 켜야 입력값이 1/10 로 준다
          // (안 켜면 Haiku 기준 면담 1회 비용이 약 4배).
          cache_control: { type: "ephemeral" },
          // Sonnet/Opus 5.5 는 temperature 를 받지 않고(400) 사고(thinking)를 끌 수도 없다 —
          // 대신 effort 를 낮춰 대화 턴 비용을 줄인다. Haiku 4.5 는 반대로 effort 가 에러다.
          ...(/haiku/.test(model) ? { temperature: 0.8 } : { output_config: { effort: "low" } }),
          messages: history.map((h) => ({ role: h.role, content: h.text })),
        }
      );
      const reply = (data?.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
      if (!reply) throw emptyResponse(data?.stop_reason);
      return reply;
    },
  };

  async function openAiCompatible(url, extraHeaders, model, params = { temperature: 0.8, max_tokens: MAX_OUTPUT_TOKENS }) {
    const data = await postJson(
      url,
      { Authorization: `Bearer ${getKey()}`, ...extraHeaders },
      {
        model,
        ...params,
        messages: [{ role: "system", content: systemPrompt }, ...history.map((h) => ({ role: h.role, content: h.text }))],
      }
    );
    const reply = data?.choices?.[0]?.message?.content || "";
    if (!reply) throw emptyResponse(data?.choices?.[0]?.finish_reason);
    return reply;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isBusy = (err) => [429, 500, 503, 529].includes(err.status);

  // 무료 인기 모델은 "지금 붐빕니다"(503) 가 흔하고 보통 몇 초 안에 풀린다.
  // 학생에게 바로 에러를 보여주기 전에 짧게 재시도하고, Gemini 는 대체 모델로도 갈아타 본다.
  // 서버가 돌려준 무료 모드 에러 코드 (본문이 JSON 이 아니면 null).
  function freeErrorCode(err) {
    try {
      return JSON.parse(err.bodyText || "null")?.error || null;
    } catch {
      return null;
    }
  }

  // 대화창 안에서 본인 Gemini 키를 받는다 — 키를 붙여넣고 "이어서 하기"를 누르면 키를, "그만두기"면 null 을 돌려준다.
  function askOwnKey() {
    return new Promise((resolve) => {
      const row = document.createElement("div");
      row.className = "iv-msg iv-note";
      row.innerHTML =
        `<span class="iv-bubble">` +
        `<a href="${PROVIDERS.gemini.keyUrl}" target="_blank" rel="noopener">Google AI Studio</a> 에서 무료 키를 만들어 붙여넣으세요.<br>` +
        `<input type="password" class="iv-ownkey" autocomplete="off" placeholder="Gemini API 키" style="width:70%;margin:6px 0"> ` +
        `<button class="btn primary small js-ok">이어서 하기</button> <button class="btn ghost small js-no">그만두기</button>` +
        `</span>`;
      chatLog.appendChild(row);
      scrollToBottom();
      const input = row.querySelector("input");
      input.focus();
      const done = (v) => {
        row.remove();
        resolve(v);
      };
      row.querySelector(".js-ok").addEventListener("click", () => {
        const v = input.value.trim();
        if (v) done(v);
        else input.focus();
      });
      row.querySelector(".js-no").addEventListener("click", () => done(null));
    });
  }

  // 두 AI(Workers AI·운영자 Gemini)가 모두 소진돼 면담이 끊기게 됐을 때 — 본인 Gemini 키로 같은 면담을 이어간다.
  // 소진이 확인된 경우에만 서버가 전체 프롬프트를 내려준다 (/interview/ai/handoff). 성공하면 true.
  async function handoffToOwnKey(stale) {
    hideTyping();
    addBubble("__note", "오늘 무료 AI 한도가 모두 소진됐습니다. 내 Gemini 키가 있으면 이 면담을 이어서 진행할 수 있습니다.");
    if (!config.keys.gemini) {
      const key = await askOwnKey();
      if (!key) return false;
      config.keys.gemini = key;
      saveConfig();
    }
    let data;
    try {
      data = await callWorker("/interview/ai/handoff", { sessionId: aiSessionId }, { withAuth: true });
    } catch (e) {
      // 두 AI 가 잠깐 함께 막혔을 뿐 한도가 남아 있으면 서버가 not_exhausted 로 답한다 — 다시 보내면 된다.
      addBubble(
        "__note",
        e?.data?.error === "not_exhausted"
          ? "AI 서버가 잠깐 붐볐습니다. 방금 한 말을 다시 보내 주세요."
          : "내 키로 이어가지 못했습니다. 잠시 후 방금 한 말을 다시 보내 보세요."
      );
      return false;
    }
    if (stale()) return false;
    systemPrompt = data.systemPrompt;
    safetySettings = data.safetySettings || safetySettings;
    workerModel = null; // 무료 모드에서 받아 둔 Workers AI 모델 id 가 Gemini 모델명으로 새어 들어가지 않게 (getModel 참고)
    config.provider = "gemini";
    saveConfig();
    clearResume(true);
    renderAiSummary();
    addBubble("__note", "내 Gemini 키로 이어서 진행합니다.");
    showTyping();
    return true;
  }

  async function callAI(stale = () => false) {
    try {
      return await callAIOnce(stale);
    } catch (err) {
      if (!(currentProvider() === "free" && aiSessionId && err.status === 429 && freeErrorCode(err) === "daily_budget_exhausted") || stale()) throw err;
      if (!(await handoffToOwnKey(stale))) throw err;
      return callAIOnce(); // 이제 제공자는 gemini
    }
  }

  async function callAIOnce(stale = () => false) {
    const provider = currentProvider();
    const primary = getModel();
    const models = [primary, ...(PROVIDERS[provider].fallbacks || []).filter((m) => m !== primary)];
    const backoffs = [1500, 3000];
    let lastErr;
    for (const [mi, model] of models.entries()) {
      lastModelUsed = model;
      for (let attempt = 0; ; attempt++) {
        try {
          return await callers[provider](model);
        } catch (err) {
          lastErr = err;
          // 무료 모드의 429 는 "오늘 한도 소진"이라 재시도해도 소용없다.
          if (!isBusy(err) || (provider === "free" && err.status === 429)) throw err;
          // 대체 모델이 남아 있으면 같은 모델은 한 번만 다시 해보고 넘어간다.
          const limit = mi < models.length - 1 ? 1 : backoffs.length;
          if (attempt >= limit) break;
          ivStatus.textContent = "환자가 답하는 중... (서버 혼잡, 재시도 중)";
          await sleep(backoffs[attempt]);
          if (stale()) throw err;
        }
      }
      if (mi < models.length - 1) ivStatus.textContent = `환자가 답하는 중... (${models[mi + 1]} 로 전환)`;
    }
    throw lastErr;
  }

  // 이메일 가입 계정이 메일 인증을 안 했을 때(워커 email_unverified, 2026-12-11) — 인증 메일을 보내고,
  // 링크를 누른 뒤 "인증했어요"로 토큰을 새로 받아(email_verified 가 토큰에 들어가야 한다) 바로 다시 시작한다.
  function offerEmailVerify() {
    startAlt.innerHTML = "";
    const send = document.createElement("button");
    send.className = "btn primary small";
    send.textContent = "인증 메일 보내기";
    send.addEventListener("click", async () => {
      send.disabled = true;
      try {
        await sendEmailVerification(auth.currentUser);
        send.textContent = "보냈습니다 — 메일함(스팸함 포함)을 확인하세요";
      } catch (e) {
        send.disabled = false;
        send.textContent = e?.code === "auth/too-many-requests" ? "잠시 뒤 다시 눌러 주세요" : "보내지 못했습니다 — 다시 누르기";
      }
    });
    const done = document.createElement("button");
    done.className = "btn small";
    done.textContent = "인증했어요";
    done.addEventListener("click", async () => {
      try {
        await auth.currentUser.reload();
        await auth.currentUser.getIdToken(true);
      } catch {
        /* 다시 시작하면 워커가 다시 판단한다 */
      }
      if (!auth.currentUser?.emailVerified) {
        startErr.textContent = "아직 인증이 확인되지 않았습니다. 메일의 링크를 누른 뒤 다시 눌러 주세요.";
        startErr.classList.remove("hidden");
        return;
      }
      startAlt.classList.add("hidden");
      startErr.classList.add("hidden");
      $("btnStartInterview").click();
    });
    startAlt.append(send, " ", done);
    startAlt.classList.remove("hidden");
  }

  // 무료 한도(전체 소진·1인당 횟수)에 걸렸을 때 — 내 Gemini 키로 바로 이어가거나, 키를 연결하는 화면으로 안내한다.
  function offerOwnKey() {
    startAlt.innerHTML = "";
    const btn = document.createElement("button");
    btn.className = "btn primary small";
    if (config.keys.gemini) {
      btn.textContent = "내 Gemini 키로 계속하기";
      btn.addEventListener("click", () => {
        config.provider = "gemini";
        saveConfig();
        renderAiSummary();
        startAlt.classList.add("hidden");
        $("btnStartInterview").click();
      });
    } else {
      btn.textContent = "내 Gemini 키 연결하기";
      btn.addEventListener("click", () => {
        renderProviderForm("gemini");
        showKeyPanel();
      });
    }
    startAlt.appendChild(btn);
    startAlt.classList.remove("hidden");
  }

  $("btnStartInterview").addEventListener("click", async (e) => {
    // 모의고사는 코드가 누른다. 학생이 직접 눌렀으면 보통 면담이지만, 모의고사 문제를 여는 데 실패해 그대로 다시 누른 것이면 모의고사를 잇는다.
    if (e.isTrusted && mock && mock.retryTopic !== topicSelect.value) mock = null;
    const dropSaved = !resumeBox.classList.contains("hidden");
    if (dropSaved && !confirm("끝나지 않은 면담이 있습니다. 버리고 새로 시작할까요?\n이어서 하려면 취소한 뒤 \"이어서 하기\"를 누르세요.")) {
      mock = null; // 이어서 할 면담은 모의고사 문제가 아니다
      return;
    }
    if (mock) mock.retryTopic = null;
    hideResumeBox();
    voice.unlock(); // 누른 순간에 소리를 열어 둔다(아이폰은 이때가 아니면 환자 목소리가 안 나온다)
    unlockChime();
    startErr.classList.add("hidden");
    startAlt.classList.add("hidden");
    const btn = $("btnStartInterview");
    const btnText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "준비하는 중…";
    try {
      const payload = { topic: topicSelect.value || undefined };
      // 모의고사 세트 — "정답 질환으로"면 서버가 세트에 정해 둔 시나리오로 연다.
      if (mock?.set) {
        payload.examSet = mock.set;
        payload.examMode = mock.mode;
      }
      // 관리자 점검용 시나리오 지정 (서버가 관리자일 때만 받는다)
      if (adminOn && topicSelect.value && scenarioSelect && scenarioSelect.value) payload.scenarioId = scenarioSelect.value;
      // 지정은 이번 면담 한 번만 쓴다 — 다음 면담은 다시 무작위로 시작한다.
      if (scenarioSelect) scenarioSelect.value = "";
      // 관리자 점검용 — 카드 내용 점검처럼 모델과 무관한 확인은 Gemini 로 돌려 학생 몫의 Workers AI 한도를 아낀다.
      // 연기 규칙(프롬프트) 확인은 학생이 쓰는 기본 경로로 해야 하므로 기본값은 그대로 둔다. 이 선택은 바꿀 때까지 유지된다.
      if ((adminOn || testerOn) && backendSelect && backendSelect.value === "gemini") payload.forceGemini = true;
      const data = isFree()
        ? await callWorker("/interview/ai/start", payload, { withAuth: true })
        : await callWorker("/interview/start", payload);
      aiSessionId = data.sessionId || null;
      if (data.sessionId) freeModel = data.model || "";
      // 무료 모드는 프롬프트를 내려받지 않는다 — 면담 진행 중 표시로만 쓰는 값을 채워둔다.
      systemPrompt = data.systemPrompt || "(server)";
      workerModel = data.model;
      safetySettings = data.safetySettings;
      // 학생이 직접 주제를 골랐어도 화면엔 안 보여준다 — 평가 후 카드에서만 공개해서
      // 무작위로 뽑았을 때와 경험이 갈리지 않게 한다.
      topicLabel = data.topic || "무작위";
      voice.setSpeaker(data.speaker); // 읽어 주기 목소리를 환자(또는 대신 답하는 보호자)의 성별·나이에 맞춘다
      history = [];
      ivStartedAt = Date.now();
      sessionId = crypto.randomUUID();
      sending = false; // 앞 면담의 답을 기다리던 중에 나왔어도 새 면담은 바로 보낼 수 있게
      hideTyping();
      ivInput.value = ""; // 이전 면담의 남은 글자가 첫 메시지에 섞이지 않게
      setWalkedOut(false);
      chatLog.innerHTML = "";
      chatLog.classList.toggle("iv-exam", modeSelect?.value === "exam");
      // 관리자에게만 이번 면담이 어느 모델로 도는지 보여 준다 (점검 결과를 어느 경로의 것으로 읽을지 헷갈리지 않게).
      // 모델 원래 이름(@cf/google/gemma-4-26b-a4b-it 등)은 길어서 짧은 이름으로 작게 붙인다.
      const shortModel = (m) => {
        const t = String(m || "");
        if (/gemma-?4/i.test(t)) return "Gemma 4";
        if (/gemma/i.test(t)) return "Gemma";
        if (/gemini/i.test(t)) return t.replace(/^models\//, "").replace(/^gemini-/i, "Gemini ").replace(/-/g, " ");
        return t.split("/").pop();
      };
      chatTitle.innerHTML =
        "면담 중" +
        // 모의고사 중이면 몇 번째 문제인지 — 2문제 연달아 하는데 지금이 몇 번째인지 보이지 않았다(2026-12-09 점검).
        (mock && mock.total ? ` <span class="iv-mode-chip">모의고사 ${Math.min((mock.results || []).length + 1, mock.total)}/${mock.total}</span>` : "") +
        (examMode() ? ` <span class="iv-mode-chip">시험 모드</span>` : "") + (adminOn && data.sessionId && data.model ? ` <span class="iv-model">${esc(shortModel(data.model))}</span>` : "");
      showDoor(data.door);
      hintsUsed = 0;
      syncHintButton();
      addTopicBar();
      ivStatus.textContent = "";
      showChatPanel();
      ivInput.focus();
      lastSpeaker = data.speaker ?? null;
      if (dropSaved) clearResume(); // 버리기로 한 면담(본인 키·모의고사는 덮어쓰지 않으므로 여기서 지운다)
      saveResume();
      voice.listenIfHandsFree(); // 말로만 면담이 켜져 있으면 바로 듣는다(막히면 🎤를 누르라고 안내)
    } catch (err) {
      if (mock) mock.retryTopic = topicSelect.value;
      offerResume(auth.currentUser);
      startErr.textContent = friendlyStartError(err);
      startErr.classList.remove("hidden");
      if (isFree() && ["daily_budget_exhausted", "user_daily_limit"].includes(err?.data?.error)) offerOwnKey();
      if (isFree() && err?.data?.error === "email_unverified") offerEmailVerify();
    } finally {
      btn.disabled = false;
      btn.textContent = btnText;
    }
  });

  async function sendMessage(text) {
    if (!text.trim() || sending) return;
    if (!systemPrompt) {
      // 평가가 끝난 면담에서 보내면 아무 반응이 없어 고장 난 것처럼 보인다.
      if (history.length) addBubble("__note", "이 면담은 끝났습니다. 위의 \"나가기\"를 눌러 새 면담을 시작해주세요.");
      return;
    }
    if (text.trim() !== "평가" && history.filter((h) => h.role === "user").length >= MAX_TURNS) {
      addBubble("__note", "이 면담은 길이 제한에 도달했습니다. \"평가\"를 눌러 결과를 받으세요.");
      return;
    }
    if (walkedOut && text.trim() !== "평가") {
      addBubble("__note", '환자가 진료실을 나갔습니다. "평가"를 눌러 결과를 확인해주세요.');
      return;
    }
    // 답을 기다리는 사이 나가서 새 면담을 시작하면, 늦게 온 답이 새 면담 대화에 섞이거나(환자 답·채점 결과 모두)
    // 보내기 단추가 잠긴 채 남았다(2026-12-23 점검). 보낼 때의 면담(sessionId)이 아직 그대로일 때만 화면을 건드린다.
    const run = sessionId;
    const stale = () => sessionId !== run || !systemPrompt;
    sending = true;
    lastServerAudit = null;
    lastReplySig = null;
    $("btnIvSend").disabled = true;
    voice.stop(); // 읽던 환자 답·듣던 마이크를 멈춘다
    if (!history.length) foldDoorOnSmallScreen();
    addBubble("의사", text);
    history.push({ role: "user", text: text.slice(0, 4000), at: Date.now() });
    saveResume(); // 답을 기다리는 사이 페이지가 다시 열려도 보낸 말을 입력칸에 돌려줄 수 있게
    ivInput.value = "";
    ivStatus.textContent = "";
    showTyping(text.trim() === "평가");
    try {
      // 모델이 학생 신호어("평가"/"진찰")를 환자 답 끝에 스스로 붙이는 경우가 있어 지운다.
      const clean = (r) => r.replace(/(\n\s*(평가|진찰)\s*)+$/, "").trim();
      let reply = clean(await callAI(stale));
      if (stale()) return;
      // 학생이 "평가"를 치지 않았는데 모델이 요약·마무리 인사를 보고 혼자 채점을 시작하는 일이
      // 있었다 (Gemma 4). 채점은 "평가" 입력에만 허용한다 — 한 번은 요청에만 안내를 덧붙여
      // 다시 받고(대화 기록엔 남기지 않음), 그래도 채점이면 채점 블록을 버린다.
      const isEvalCue = text.trim() === "평가";
      if (!isEvalCue && looksLikeEvaluation(reply)) {
        const last = history[history.length - 1];
        const original = last.text;
        last.text = `${original}\n\n(아직 "평가" 신호가 아닙니다. 채점하지 말고 환자로서 이 말에 대답하세요.)`;
        try {
          reply = clean(await callAI(stale));
        } finally {
          last.text = original;
        }
        if (stale()) return;
        // 두 번째도 채점이면 본문 전체가 채점표라 환자 말로 보여줄 수 없다 — 중립 지문으로 대신한다.
        if (looksLikeEvaluation(reply)) reply = "(환자가 고개를 끄덕입니다.)";
      }
      // 연기 규칙을 설명하는 괄호 메모가 환자 말 앞에 붙는 일이 있었다 (Gemma 4:
      // "(학생의 질문은 신체 진찰에 해당하므로, 환자는 직접적인 느낌을 답합니다.)"). 채점이 아니면 지운다.
      // 진찰이 시작된 뒤에는 "(환자는 …)" 같은 소견 괄호가 정상이라 문진 중에만 적용한다.
      const examStarted = history.some(
        (h) => h.role === "user" && isExamStart(h.text)
      );
      if (!isEvalCue && !examStarted) reply = stripMetaNotes(reply) || reply;
      hideTyping();
      ivStatus.textContent = "";
      const signed = lastReplySig;
      lastReplySig = null;
      history.push({ role: "assistant", text: reply, at: Date.now(), ...(signed ? signed : {}) });

      let record = extractRecord(reply);
      const serverAudit = lastServerAudit;
      lastServerAudit = null;
      let shown = record ? stripRecordBlock(reply) : reply;
      if (record) {
        // AI 가 준 O 중 대화에 근거가 없는 것은 낮춘다 (scoring.js auditMarks). 바꾼 내역은 카드와 기록에 남긴다.
        // 먼저 모델이 기록 블록에 적은 근거(빠진 필수 검사·해당한 미흡 기준)와 표시를 맞추고, 그다음 대화로 확인한다.
        // 무료 면담은 워커가 같은 규칙으로 이미 보정해 보낸다 — 그 결과를 그대로 쓴다(어느 화면·버전에서 끝내도 점수가 같게).
        let changes;
        if (serverAudit && serverAudit.record && Array.isArray(serverAudit.changes)) {
          record = serverAudit.record;
          changes = serverAudit.changes;
        } else {
          changes = reconcileRecord(record, history.slice(0, -1)).concat(
            auditMarks(record, history.slice(0, -1), { redFlagQs: await redFlagQuestions(topicLabel || record.topic), vitals: doorNow && doorNow.vitals, age: doorNow && doorNow.age, text: shown })
          );
        }
        shown = reconcileNarrative(shown, record, history.slice(0, -1), changes);
        if (changes.length) {
          shown = applyMarkChanges(shown, changes); // 표의 평가도 조정 후 값으로 (아래 목록은 이유 설명으로 남긴다)
          shown +=
            "\n\n대화 확인으로 조정한 항목\n" +
            changes.map((c) => `- ${c.label}: ${c.from} → ${c.to} (${c.reason})`).join("\n");
        }
        const scored = scoreRecord(record);
        if (scored) {
          for (const k of ["history", "pe", "ppi", "total", "grade"]) record[k] = scored[k];
          shown = reconcileTotal(shown, scored); // 서술문의 총점도 계산값으로 (AI 가 쓴 숫자가 표와 엇갈리지 않게)
        }
        // 영역별 걸린 시간 — 결과 창에 막대로, 채점문에는 한 줄로 남겨 기록 탭에서 다시 열어도 보이게 한다.
        const talk = history.slice(0, -1);
        const evalTurn = [...talk].reverse().find((h) => h.role === "user");
        const timing = phaseTimes(talk, ivStartedAt, evalTurn?.at);
        if (timingLine(timing)) shown = `${timingLine(timing)}\n\n${shown}`;
        // 항목별 "내가 한 말" — 결과 창 점수표에만 붙인다(점수는 바꾸지 않는다).
        const evidence = itemEvidence(talk, {
          redFlagQs: await redFlagQuestions(topicLabel || record.topic),
          badNews: String(record.topic || topicLabel || "").trim() === "나쁜 소식 전하기",
        });
        // 점수가 높은데 등급만 미흡이면 왜 그런지 보여야 한다 — 이유를 채점문 맨 앞에 붙여 결과 창과 기록에 함께 남긴다.
        if (record.fatal) shown = `미흡 사유: ${fatalReason(record)}\n\n${shown}`;
        // 이 주제의 필수 검사 가운데 빠지거나 어긋난 것 — 모델이 Safety 근거를 "필수/학생" 형식으로 잘 쓰지 않아 기록 칸에서 따로 보여 준다.
        const missed = missedRequired(record);
        if (missed) shown = `빠지거나 어긋난 필수 검사: ${missed}\n\n${shown}`;
        const study = await studyDoc(record.topic || topicLabel);
        if (stale()) return;
        showEvalResult(record, shown, record.topic || topicLabel, scored, { timing, evidence, talk, study });
        addBubble("__note", "채점이 끝났습니다. 결과는 별도 창에서 볼 수 있고, 위의 \"결과 보기\"로 다시 열 수 있습니다.");
        // 이 면담은 끝 — 새로 시작해야 다음 메시지가 된다. 저장을 기다리지 않고 바로 끝낸다. 예전에는 저장이 느리면 그동안
        // "저장되지 않습니다" 확인창이 뜨고, 다음 문제로 넘어가도 보내기가 잠겨 있었다(2026-12-23 점검).
        systemPrompt = null;
        clearResume(true);
        saveEvaluated(record, shown, run);
      } else if (WALKOUT_REPLY.test(shown.trim())) {
        addBubble("__walkout", shown.trim().replace(/^\(|\)$/g, ""));
        setWalkedOut(true);
      } else if (isEvalCue && looksLikeEvaluation(shown)) {
        // 채점문은 왔는데 기록 블록이 없거나 깨졌다 — 점수·기록이 남지 않는다. "평가"와 이 채점문을 대화에서 빼야
        // 다시 누른 "평가"를 서버가 같은 대화의 재평가로 받는다(2026-12-23 검수).
        history.splice(-2);
        addBubble("__note", shown);
        addBubble("__note", "채점표를 읽지 못해 점수와 기록이 남지 않았습니다. \"평가\"를 한 번 더 눌러 주세요.");
      } else {
        addBubble("환자", shown);
        // 다 읽은 뒤(읽어 주기가 꺼져 있으면 바로) 말로만 면담이면 다시 듣는다.
        voice.speak(shown).then(() => voice.listenIfHandsFree());
      }
    } catch (err) {
      if (stale()) return;
      hideTyping();
      ivStatus.textContent = "";
      console.warn("면담 응답 실패", { status: err.status, timeout: !!err.timeout, body: String(err.bodyText || "").slice(0, 300) });
      history.pop(); // 실패한 학생 턴은 대화 맥락에서 뺀다 (다시 보내면 중복되지 않게)
      // 실패한 말은 입력창에 돌려줘서 다시 보내기만 하면 되게 한다(신호어는 단추로 다시 누르면 된다 — 지연 안내에는 "넣어 두었다"고 적혀 있어 그대로 돌려준다).
      const delayed = err.timeout || (isFree() && /"ai_timeout"|"ai_busy"/.test(err.bodyText || ""));
      if (!ivInput.value && (delayed || !/^(평가|진찰)$/.test(text.trim()))) ivInput.value = text;
      if (err.message === "empty_response") {
        addBubble("__note", "환자 역할 응답이 비어 왔습니다" + (err.blockReason ? ` (사유: ${err.blockReason})` : "") + ". 다시 시도해주세요.");
      } else {
        addBubble("__note", friendlyApiError(err));
      }
    } finally {
      if (sessionId === run) {
        sending = false;
        $("btnIvSend").disabled = walkedOut;
        saveResume(); // 평가가 끝났으면(systemPrompt 비움) 저장본을 지운다
      }
    }
  }

  ivForm.addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage(ivInput.value);
  });
  $("btnCuePE").addEventListener("click", () => sendMessage("진찰"));
  $("btnHint").addEventListener("click", async () => {
    if (!systemPrompt || examMode() || mock) return;
    const topic = topicLabel && topicLabel !== "무작위" ? topicLabel : "";
    const h = interviewHint(history, {
      redFlagQs: topic ? await redFlagQuestions(topic) : [],
      badNews: topic === "나쁜 소식 전하기",
      noPE: !!topic && hasNoPhysicalExam(topic),
      topic,
      vitals: doorNow && doorNow.vitals,
      age: doorNow && doorNow.age,
    });
    hintsUsed += 1;
    saveResume();
    addBubble("__note", hintText(h));
  });
  // 평가는 면담을 끝낸다 — 폰에서는 바로 옆 진찰 버튼을 누르려다 잘못 누르기 쉬워 한 번 묻는다(2026-12-08 UX 평가).
  // 직접 "평가"라고 입력한 경우는 뜻이 분명하니 묻지 않는다.
  // 기본 confirm 대신 사이트 모양의 확인 창(2026-12-11).
  const evalBackdrop = $("ivEvalBackdrop");
  function closeEvalAsk() {
    evalBackdrop.classList.add("hidden");
  }
  $("btnCueEval").addEventListener("click", () => {
    if (sending || !systemPrompt) return sendMessage("평가");
    evalBackdrop.classList.remove("hidden");
    $("ivEvalForm").querySelector("button[type=submit]").focus();
  });
  $("btnEvalCancel").addEventListener("click", closeEvalAsk);
  evalBackdrop.addEventListener("click", (e) => {
    if (e.target === evalBackdrop) closeEvalAsk();
  });
  $("ivEvalForm").addEventListener("submit", (e) => {
    e.preventDefault();
    closeEvalAsk();
    sendMessage("평가");
  });
  $("btnEndInterview").addEventListener("click", () => {
    voice.stop();
    // 면담 중에는 화면이 면담 창으로 가득 차 있어서 이 버튼이 유일한 출구다. 진행 중이던 면담은 저장되지 않는다.
    const inProgress = systemPrompt && history.some((h) => h.role === "user");
    if (inProgress && !confirm("면담을 나갈까요?\n평가를 받기 전에 나가면 이 면담은 저장되지 않습니다.")) return;
    systemPrompt = null;
    clearResume(true);
    showStartPanel();
    // 모의고사 중에 나가면 모의고사를 끝내고 시작했던 홈 화면으로 돌아간다 (면담 시작 화면에 남으면 어리둥절하다).
    // 마지막 문제의 결과 창에서 나갈 때도 같다. "다음 문제"로 넘어가는 중에는 그대로 둔다.
    if (mock && !mockAdvancing) {
      mock = null;
      onMockLeave && onMockLeave();
    }
  });

  // 기록 블록 꺼내기·평가문 판별·메타 괄호 지우기는 evalRecord.js 에 있다.

  // ---------------- 기록 저장 ----------------

  // 채점 결과 저장 — 화면은 기다리지 않는다. 끝나면 그 면담이 아직 떠 있을 때만 메모 칸을 열고 알린다.
  async function saveEvaluated(record, evalText, run) {
    let savedId = null;
    let failed = false;
    // 연결이 끊겨 있으면 저장은 기기에 쌓인 채 끝나지 않는다 — 기다리는 이유를 알린다.
    const slow = setTimeout(() => {
      const state = sessionId === run && evalDone && $("ivResultBody").querySelector("[data-memo-status]");
      if (state) state.textContent = "인터넷 연결이 약해 아직 저장하지 못했습니다. 연결되면 저장되니 그때까지 로그아웃하지 마세요.";
    }, SAVE_SLOW_MS);
    try {
      savedId = await saveRecord(record, evalText);
    } catch (err) {
      failed = true;
      console.warn("기록 저장 실패", err?.code || err?.message);
    }
    clearTimeout(slow);
    if (sessionId !== run || !evalDone) {
      if (failed) alert("방금 끝낸 면담의 채점 결과를 기록에 저장하지 못했습니다.");
      return;
    }
    if (failed) {
      const msg = "채점은 끝났지만 기록에 저장하지 못했습니다. 면담을 나가면 다시 볼 수 없으니 필요한 내용은 따로 적어 두세요.";
      const state = $("ivResultBody").querySelector("[data-memo-status]");
      if (state) state.textContent = msg;
      addBubble("__note", msg);
      return;
    }
    activateMemoBox($("ivResultBody"), savedId);
    addBubble("__note", "채점 결과가 \"기록\" 탭에 저장되었습니다.");
  }

  async function saveRecord(record, evalText) {
    const user = auth.currentUser;
    if (!user) return;
    // 기다리는 사이 새 면담이 시작될 수 있으니 이 면담의 값을 먼저 잡아 둔다.
    const script = buildTranscript(history);
    const meta = { topicLabel, sessionId, aiModel: `${currentProvider()}/${lastModelUsed || getModel()}` };

    // 전사 저장 동의는 서버 값을 잠깐만 기다리고, 늦으면 로그인할 때 읽어 둔 값을 쓴다 —
    // 끊긴 상태의 getDoc 은 10초쯤 걸려 그 사이 창을 닫으면 기록이 통째로 사라졌다(2026-12-23 검수).
    let consent = !!(getConsent && getConsent());
    try {
      const prof = await Promise.race([getDoc(doc(db, "users", user.uid)), sleep(CONSENT_WAIT_MS)]);
      if (prof) consent = prof.exists() && prof.data().consentTranscript === true;
    } catch {
      consent = false; // 못 읽으면 보수적으로 저장 안 함
    }

    const docId = doc(collection(db, "records")).id;
    const { detail, rec } = buildRecordDocs({
      uid: user.uid,
      record,
      evalText,
      script,
      consent,
      ...meta,
      createdAt: serverTimestamp(),
      chunk: chunkText,
    });
    // 본문과 목록을 한 묶음으로 쓴다 — 하나씩 기다리면 끊긴 상태에서 본문만 기기에 쌓이고 목록은 영영 안 올라갔다.
    const batch = writeBatch(db);
    batch.set(doc(db, "recordDetails", docId), detail);
    batch.set(doc(db, "records", docId), rec);
    await batch.commit();
    return docId;
  }

  // ---------------- 관리자 점검용: 시나리오 고르기 ----------------
  // 서버(/interview/ai/start)가 관리자 토큰일 때만 scenarioId 를 받는다. 여기서 보이게 하는 것은 편의일 뿐이다.
  const scenarioWrap = $("ivScenarioWrap");
  const scenarioSelect = $("ivScenario");
  const backendWrap = $("ivBackendWrap");
  const backendSelect = $("ivBackend");
  let adminOn = false;
  let scenarioReq = 0;
  // 관리자 점검용 칸은 숨기는 데 그치지 않고 학생 계정에서는 문서에서 떼낸다 (관리자 탭과 같은 방식).
  // 다시 붙일 수 있게 원래 자리(다음 형제)를 기억해 둔다.
  const adminFields = [scenarioWrap, backendWrap].filter(Boolean).map((el) => ({ el, parent: el.parentElement, next: el.nextSibling }));
  // backendOn — AI 칸만 따로: 관리자뿐 아니라 서버가 정한 시험용 계정(워커 AI_TESTER_UIDS)에도 붙인다(2026-12-08 사용자 결정).
  function placeAdminFields(on, backendOn = on) {
    // 뒤의 칸부터 붙인다 — 앞 칸의 기준(다음 형제)이 뒤 칸이라, 그 칸이 먼저 문서에 있어야 한다.
    for (const f of [...adminFields].reverse()) {
      const want = f.el === backendWrap ? backendOn : on;
      if (want && !f.el.isConnected) f.parent.insertBefore(f.el, f.next);
      else if (!want && f.el.isConnected) f.el.remove();
    }
  }
  placeAdminFields(false);
  // 시험용 계정인지는 서버가 정한다(/interview/ai/status 의 mine.canPickBackend). 화면에 보이는 것은 편의일 뿐이고,
  // 운영자 Gemini 로 바꾸는 요청(forceGemini)도 서버가 같은 목록으로 다시 확인한다.
  let testerOn = false;
  async function checkTester() {
    testerOn = false;
    if (!adminOn && auth.currentUser) {
      try {
        const st = await callWorker("/interview/ai/status", undefined, { withAuth: true });
        testerOn = !!st?.mine?.canPickBackend;
      } catch {
        /* 확인이 안 되면 학생과 같게 둔다 */
      }
    }
    if (adminOn) return;
    placeAdminFields(false, testerOn);
    backendWrap?.classList.toggle("hidden", !testerOn);
    if (!testerOn && backendSelect) backendSelect.value = "";
  }
  async function loadScenarios() {
    if (!scenarioWrap || !scenarioSelect) return;
    const myReq = ++scenarioReq; // 주제를 빠르게 바꾸면 늦게 온 이전 응답이 새 목록에 섞이지 않게 한다
    scenarioSelect.innerHTML = '<option value="">무작위</option>';
    const topic = topicSelect.value;
    scenarioWrap.classList.toggle("hidden", !(adminOn && topic));
    if (!adminOn || !topic) return;
    try {
      const data = await callWorker("/interview/ai/scenarios", { topic }, { withAuth: true });
      if (myReq !== scenarioReq) return;
      for (const s of data.scenarios || []) {
        const opt = document.createElement("option");
        opt.value = s.id;
        opt.textContent = `${s.dx} (${s.id})`;
        scenarioSelect.appendChild(opt);
      }
    } catch (err) {
      console.warn("시나리오 목록 실패", err?.data?.error || err?.message);
      scenarioWrap.classList.add("hidden");
    }
  }
  topicSelect.addEventListener("change", loadScenarios);

  // ---------------- 진행 중인 면담 이어하기 (2026-12-18 재점검) ----------------
  // 면담 도중 새로고침하거나 아이폰이 다른 앱에 다녀온 사이 페이지를 다시 불러오면 면담이 통째로 사라졌다.
  // 기본(키 없이) 면담만 저장한다 — 환자 설정은 워커 KV 에 3시간 남아 있고, 대화는 원래 이 브라우저가 서명과 함께 보낸다.
  // 본인 키 면담은 환자 설정(진단 포함)을 브라우저에 더 오래 남기지 않으려고, 모의고사는 문제 순서를 되살릴 수 없어 저장하지 않는다.
  let lastSpeaker = null;
  const resumeBox = $("ivResume");
  function clearResume(mine = false) {
    try {
      // 다른 탭의 면담은 지우지 않는다
      if (mine && JSON.parse(localStorage.getItem(RESUME_KEY) || "null")?.sessionId !== sessionId) return;
      localStorage.removeItem(RESUME_KEY);
    } catch {
      /* 저장소를 못 쓰는 브라우저 */
    }
  }
  // 페이지가 닫히는 중이면 더 저장하지 않는다 — 닫힐 때 끊긴 요청이 실패 처리(학생 말 빼기)를 거쳐
  // 답을 못 받은 마지막 말이 빠진 대화로 저장본을 덮어썼다.
  let unloading = false;
  function saveResume() {
    if (unloading || !systemPrompt) return; // 이 탭에 진행 중인 면담이 없으면 저장본을 건드리지 않는다
    const user = auth.currentUser;
    const state = systemPrompt && !mock && isFree() && user
      ? buildResumeState({
          uid: user.uid,
          aiSessionId,
          sessionId,
          freeModel,
          topicLabel,
          speaker: lastSpeaker,
          door: doorNow,
          exam: examMode(),
          timerMin: Number(timerSelect?.value || 0),
          startedAt: ivStartedAt,
          walkedOut,
          hints: hintsUsed,
          history,
        })
      : null;
    try {
      if (state) localStorage.setItem(RESUME_KEY, JSON.stringify(state));
    } catch {
      /* 저장소가 가득 찼거나 막힌 브라우저 — 이어하기만 안 될 뿐 면담은 그대로 */
    }
  }
  function hideResumeBox() {
    if (!resumeBox) return;
    resumeBox.classList.add("hidden");
    resumeBox.innerHTML = "";
  }
  function offerResume(user) {
    hideResumeBox();
    if (!resumeBox || !user || systemPrompt) return;
    let raw = null;
    try {
      raw = localStorage.getItem(RESUME_KEY);
    } catch {
      return;
    }
    if (!raw) return;
    const saved = readResumeState(raw, user.uid);
    if (!saved) {
      // 다른 계정 것은 그대로 둔다(그 계정으로 다시 들어오면 이어 가게). 오래되거나 깨진 것만 지운다.
      try {
        if (JSON.parse(raw)?.uid === user.uid) clearResume();
      } catch {
        clearResume();
      }
      return;
    }
    if (!isFree()) return; // 지금 본인 키로 바꿔 둔 상태면 기본 면담을 이어 갈 수 없다
    resumeBox.innerHTML =
      `<p class="iv-resume-text">${esc(resumeSummary(saved))}</p>` +
      `<div class="iv-resume-btns"><button type="button" class="btn primary small js-resume">이어서 하기</button>` +
      `<button type="button" class="btn ghost small js-discard">버리기</button></div>`;
    resumeBox.classList.remove("hidden");
    resumeBox.querySelector(".js-resume").addEventListener("click", () => resumeInterview(saved));
    resumeBox.querySelector(".js-discard").addEventListener("click", () => {
      if (!confirm("끝나지 않은 면담을 버릴까요?\n평가를 받지 않은 면담은 기록에 남지 않습니다.")) return;
      clearResume();
      hideResumeBox();
    });
  }
  function resumeInterview(s) {
    if (!isFree()) {
      config.provider = "free";
      saveConfig();
      renderAiSummary();
    }
    hideResumeBox();
    mock = null; // 시작에 실패한 모의고사가 남아 있어도 이어서 하는 면담은 보통 면담이다
    voice.unlock();
    unlockChime();
    aiSessionId = s.aiSessionId;
    freeModel = s.freeModel || "";
    systemPrompt = "(server)";
    workerModel = null;
    safetySettings = null;
    topicLabel = s.topicLabel || "무작위";
    lastSpeaker = s.speaker ?? null;
    voice.setSpeaker(lastSpeaker);
    history = s.history.map((h) => ({ ...h }));
    ivStartedAt = Number(s.startedAt) || Date.now();
    sessionId = s.sessionId || crypto.randomUUID();
    sending = false;
    evalDone = false;
    lastReplySig = null;
    lastServerAudit = null;
    if (timerSelect && String(s.timerMin) !== timerSelect.value && [...timerSelect.options].some((o) => o.value === String(s.timerMin))) {
      timerSelect.value = String(s.timerMin);
      timerSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }
    chatLog.innerHTML = "";
    chatLog.classList.toggle("iv-exam", !!s.exam);
    chatTitle.innerHTML = "면담 중" + (s.exam ? ` <span class="iv-mode-chip">시험 모드</span>` : "");
    showDoor(s.door);
    hintsUsed = Number(s.hints) || 0;
    syncHintButton();
    addTopicBar();
    for (const h of history) {
      if (h.role === "user") addBubble("의사", h.text);
      else if (WALKOUT_REPLY.test(String(h.text).trim())) addBubble("__walkout", String(h.text).trim().replace(/^\(|\)$/g, ""));
      else addBubble("환자", h.text);
    }
    finishTyping?.();
    if (history.length) foldDoorOnSmallScreen();
    setWalkedOut(!!s.walkedOut);
    addBubble("__note", "끊겼던 면담을 이어서 진행합니다." + (s.pendingText ? " 답을 받지 못한 마지막 말은 입력칸에 다시 넣어 두었습니다." : ""));
    ivInput.value = s.pendingText || "";
    ivStatus.textContent = "";
    showChatPanel(ivStartedAt);
    saveResume();
    ivInput.focus();
  }
  // 본인 키 면담·모의고사는 이어 갈 수 없으니 닫거나 새로고침하기 전에 한 번 묻는다(기본 면담은 이어하기가 있어 묻지 않는다).
  window.addEventListener("beforeunload", (e) => {
    if (!systemPrompt || !history.some((h) => h.role === "user")) return;
    if (isFree() && !mock) {
      saveResume();
      unloading = true;
      return;
    }
    e.preventDefault();
    e.returnValue = "";
  });
  // 아이폰은 beforeunload 없이 pagehide 만 오기도 한다. 뒤로 가기 캐시에서 되살아나면(pageshow persisted) 다시 저장한다.
  window.addEventListener("pagehide", () => {
    saveResume();
    unloading = true;
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) unloading = false;
  });

  return {
    /**
     * 브라우저 뒤로 가기 — 면담 화면은 전체를 덮어서, 예전에는 뒤로 가면 면담이 말없이 사라져 보였다(2026-12-23 점검).
     * 떠 있는 창이 있으면 그것만 닫고, 진행 중이면 "나가기"와 같이 묻는다. 화면에 남으면 true.
     */
    handleBack() {
      if (chatPanel.classList.contains("hidden")) return false;
      if (!evalBackdrop.classList.contains("hidden")) closeEvalAsk();
      else if (!reportBackdrop.classList.contains("hidden")) closeReport();
      else if (!resultBackdrop.classList.contains("hidden")) closeResult();
      else {
        $("btnEndInterview").click();
        return !chatPanel.classList.contains("hidden");
      }
      return true;
    },
    setFeatures() {
      /* 모의고사는 홈 화면에서 시작한다 (home.js) — 면담 탭에는 따로 보일 것이 없다 */
    },
    /**
     * 홈 화면의 모의고사 버튼 — set: "icm", mode: "answer"(정답 질환으로) | "differential"(감별부터).
     * 면담이 진행 중이면 시작하지 않고 false 를 돌려준다(진행 중인 면담을 날리지 않게).
     */
    startMock(set, mode) {
      if (!EXAM_SETS[set] || !(getFeatures && getFeatures().mockExam)) return false;
      if (mock && mock.finished) mock = null;
      if (systemPrompt) {
        alert("진행 중인 면담이 있습니다. 먼저 면담을 마치거나 나간 뒤 모의고사를 시작해 주세요.");
        return false;
      }
      mock = { total: EXAM_SETS[set].count, results: [], set, mode: mode === "answer" ? "answer" : "differential" };
      topicSelect.value = pickMockTopic();
      topicSelect.dispatchEvent(new Event("change", { bubbles: true }));
      $("btnStartInterview").click();
      return true;
    },
    setAdmin(on) {
      adminOn = !!on;
      placeAdminFields(adminOn);
      backendWrap?.classList.toggle("hidden", !adminOn);
      if (!adminOn && backendSelect) backendSelect.value = "";
      loadScenarios();
      if (!adminOn) checkTester();
    },
  };
}
