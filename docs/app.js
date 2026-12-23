// ============================================================
// 설정 — 배포 전에 아래 값을 본인 값으로 교체하세요.
//   firebaseConfig : Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹)
// firebaseConfig 는 비밀값이 아닙니다. 접근 통제는 firestore.rules 가 합니다.
// ============================================================
const firebaseConfig = {
  apiKey: "AIzaSyD1rN6_CvmmjvV40kRGD37f7TZ2ZwNZpqA",
  authDomain: "cpx-tracker.firebaseapp.com",
  projectId: "cpx-tracker",
  storageBucket: "cpx-tracker.firebasestorage.app",
  messagingSenderId: "454560324678",
  appId: "1:454560324678:web:84f872ad8d63c62d37fe47",
};

// 면담 탭이 호출하는 cpx-worker 주소. cpx-worker/wrangler.toml 의 배포 주소와 같아야 한다.
const INTERVIEW_ENDPOINT = "https://cpx-upload.raphael40402652.workers.dev";

// 이 기록판의 관리자 uid. firestore.rules 의 ownerUid() 와 반드시 같아야 한다.
const OWNER_UID = "S4b2Zqzff2XHNznL1Wcq6RiZVGv1";

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  onAuthStateChanged,
  updateProfile,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
  clearIndexedDbPersistence,
  collection,
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  getDocs,
  limit,
  getCountFromServer,
  writeBatch,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

import { renderAnalytics } from "./analytics.js";
import { isFriendRecord } from "./scoring.js";
import { initAdminUsage } from "./adminUsage.js";
import { listUserRecords, buildBackup, backupFileName, purgeRecords } from "./adminRecords.js";
import { initInterviewTab, redFlagQuestions, studyDoc } from "./interview.js";
import { recordCardHtml, talkHtml } from "./evalView.js";
import { showTurn } from "./talkJump.js";
import { splitCoaching, missedCueTurn } from "./coaching.js";
import { memoBoxHtml, bindMemo } from "./myMemo.js";
import { parseTranscript } from "./evalRecord.js";
import { initStudyTab } from "./study.js";
import { initHomeTab } from "./home.js";
import { initGameTab } from "./game.js";
import { RANK_GAMES } from "./gameRank.js";
import { initFriendTab } from "./friend.js";
import { escapeHtml, renderMarkdown } from "./markdown.js";
import { TOPICS, matchTopic, hasNoPhysicalExam } from "./topics.js";
import { downscaleImage, chunkText, joinChunks as joinImageChunks } from "./image.js";
import { writeReport, reportErrorText } from "./reportId.js";
import {
  joinChunks,
  fmtDateTime,
  detailFilename,
  recordToMarkdown,
  downloadText,
  trimTranscript,
  tabulateEvaluation,
} from "./export.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// 기록을 이 기기에 저장해 두고 다음에 열 때는 바뀐 것만 받는다 — 기록을 통째로 실시간 구독하는데 기록이 늘수록
// 첫 화면이 무거워진다(2026-11-30 점검, 151건). 사생활 보호 모드 등으로 기기 저장소를 못 쓰면 예전처럼 메모리만 쓴다.
const db = (() => {
  try {
    return initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (err) {
    console.warn("Firestore 기기 캐시를 쓸 수 없어 기본 설정으로 연다", err);
    return getFirestore(app);
  }
})();

const $ = (id) => document.getElementById(id);

// ---------- DOM ----------
const authSection = $("authSection");
const dashboardSection = $("dashboardSection");
const navAuthed = $("navAuthed");
const whoName = $("whoName");
const uploadToast = $("uploadToast");

const tabLogin = $("tabLogin");
const tabRegister = $("tabRegister");
const loginForm = $("loginForm");
const registerForm = $("registerForm");
const loginErr = $("loginErr");
const registerErr = $("registerErr");

const recordBody = $("recordBody");
const recordTable = $("recordTable");
const emptyMsg = $("emptyMsg");
const noMatchMsg = $("noMatchMsg");
const filtersBar = $("filters");
const recordCount = $("recordCount");
const avgScore = $("avgScore");

const setConsent = $("setConsent");
const settingsSaved = $("settingsSaved");

const pendingSection = $("pendingSection");
const tabAdmin = $("tabAdmin");
const viewAdmin = $("viewAdmin");
// 관리자가 아니면 관리자 UI 를 숨기는 것이 아니라 DOM 에서 통째로 떼낸다.
// 다시 붙일 수 있도록 원래 부모를 미리 기억해둔다 (둘 다 부모의 마지막 자식이다).
const adminNavHost = tabAdmin.parentElement;
const adminViewHost = viewAdmin.parentElement;
const setRequireApproval = $("setRequireApproval");
const adminSaved = $("adminSaved");

let unsubscribeRecords = null;
let currentRows = [];
let profile = null; // users/{uid} 캐시
let appConfig = { requireApproval: false }; // config/app 캐시
let unsubscribeUsers = null;
let unsubscribeMyReports = null;
let unsubscribeAllReports = null;
let allReports = []; // 관리자 화면의 제보 목록 캐시

// ---------- 로그인/회원가입 탭 ----------
tabLogin.addEventListener("click", () => {
  tabLogin.classList.add("active");
  tabRegister.classList.remove("active");
  loginForm.classList.remove("hidden");
  registerForm.classList.add("hidden");
});
tabRegister.addEventListener("click", () => {
  tabRegister.classList.add("active");
  tabLogin.classList.remove("active");
  registerForm.classList.remove("hidden");
  loginForm.classList.add("hidden");
});

// ---------- 대시보드 탭 ----------
const views = {
  home: $("viewHome"),
  records: $("viewRecords"),
  analysis: $("viewAnalysis"),
  study: $("viewStudy"),
  interview: $("viewInterview"),
  report: $("viewReport"),
  pair: $("viewPair"), // 화면 이름은 "이용 방법"
  settings: $("viewSettings"),
  game: $("viewGame"),
  friend: $("viewFriend"), // 친구 연습(관찰자 채점) — 홈·면담 시작 화면의 버튼으로 들어간다 (friend.js)
};

// 면담 탭은 가입(승인)된 계정 모두에게 열려 있고, 관리자가 계정 목록에서 끈 계정(aiInterview === false)에서만 숨긴다 (setInterviewTab).
const IS_DEV_HOST = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const tabInterview = document.querySelector('.subtab[data-view="interview"]');
function setInterviewTab(isAdmin, granted = false) {
  // granted: 관리자가 끄지 않은 계정(users/{uid}.aiInterview !== false). 본인은 이 값을 못 바꾼다(firestore.rules).
  const on = IS_DEV_HOST || isAdmin || granted;
  tabInterview?.classList.toggle("hidden", !on);
  // 관리자로 면담 탭을 보던 중 다른 계정으로 바뀌면 숨은 탭에 머물지 않게 한다.
  if (!on && tabInterview?.classList.contains("active")) activateView("home", { push: false });
}
const interviewTab = initInterviewTab({
  db,
  auth,
  endpoint: INTERVIEW_ENDPOINT,
  // 채점 결과 창의 "복습" 링크 — 공부 탭에서 같은 주제의 가이드 해당 부분을 연다. studyTab 은 아래에서 만들어지지만 클릭 때에만 쓴다.
  // section "flash" 는 놓친 항목 복습 카드(flashcards.js)를 연다.
  onStudy(topicName, section) {
    activateView("study");
    if (section === "flash") studyTab.openFlash();
    else studyTab.open(topicName, section);
  },
  getRecords: () => currentRows,
  getFeatures: () => appConfig.features || {},
  onMockLeave: () => activateView("home"),
  getConsent: () => profile?.consentTranscript === true, // 끊긴 채 기록을 저장할 때 쓰는 동의 값
});

// 공부 탭 — "이 주제로 면담 시작"은 면담 탭이 보이는 계정에서만 보인다.
const studyTab = initStudyTab({
  canInterview: () => tabInterview && !tabInterview.classList.contains("hidden"),
  // 주제 카드에 내 연습 횟수·최고 점수를 붙인다.
  getRecords: () => currentRows,
  onStartInterview: startInterviewOn,
  // 복습 카드 뒷면의 "지난번 채점 근거"·코칭 — 그 기록의 채점 원문(recordDetails)을 기록 탭과 같은 캐시로 받는다.
  loadEval: async (r) => {
    const body = await loadBody(r);
    return joinChunks(body.evaluationChunks, body.evaluationText);
  },
  getUid: () => auth.currentUser?.uid || "",
  // 주제·카드 화면도 뒤로 가기로 목록에 돌아오게 히스토리에 남긴다. 예전에는 폰에서 뒤로 가면 공부 탭을 벗어났다(2026-12-23 점검).
  onNavigate(study, { replace = false } = {}) {
    if (views.study.classList.contains("hidden")) return;
    history[replace ? "replaceState" : "pushState"]({ view: "study", ...(study ? { study } : {}) }, "", "#study");
  },
  // 복습 카드 상태를 폰·PC 가 함께 쓰는 계정 사본(flashState/{uid}, 2026-12-18). 규칙은 firestore.rules.
  flashCloud: {
    async load(uid) {
      const snap = await getDoc(doc(db, "flashState", uid));
      return snap.exists() ? snap.data().cards || {} : null;
    },
    save(uid, cards) {
      return setDoc(doc(db, "flashState", uid), { cards, updatedAt: serverTimestamp() });
    },
  },
});

// 면담 탭으로 가서 주제를 골라 둔다. topicName 이 "" 이면 무작위.
function startInterviewOn(topicName) {
  const sel = $("ivTopic");
  if (sel && [...sel.options].some((o) => o.value === topicName)) {
    sel.value = topicName;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  }
  activateView("interview");
}

// 친구 연습(관찰자 채점, 2026-12-09) — 사람이 환자를 맡고 채점표를 누른다. AI 를 쓰지 않으므로 면담 탭이 꺼진 계정도 쓴다.
const friendTab = initFriendTab({
  db,
  auth,
  endpoint: INTERVIEW_ENDPOINT,
  getRecords: () => currentRows,
  canStudy: () => true,
  getStudy: studyDoc,
  onStudy(topicName, section) {
    activateView("study");
    studyTab.open(topicName, section);
  },
});
$("btnIvFriend")?.addEventListener("click", () => activateView("friend"));

// 홈 — 사이트를 열면 처음 보는 요약 화면 (home.js).
// 게임 랭킹 저장소 — gameRanks/{게임}/scores/{uid}. 규칙은 firestore.rules 의 gameRanks, 화면은 gameRank.js.
// 순위 목록은 best 한 칸 정렬만 써서(복합 색인 없이) 받고, 같은 점수끼리 먼저 낸 순서는 gameRank.js 가 맞춘다.
const rankCol = (game) => collection(db, "gameRanks", game, "scores");
const gameTab = initGameTab($("viewGame"), $("gameNav"), {
  uid: () => auth.currentUser?.uid || null,
  nick: () => profile?.nickname || auth.currentUser?.displayName || "",
  async getMine(game) {
    const snap = await getDoc(doc(rankCol(game), auth.currentUser.uid));
    return snap.exists() ? snap.data() : null;
  },
  // 보조값(coins·tile·lines 중 그 게임 것 하나)은 gameRank.js 가 검사해 넘긴 것만 온다.
  save: (game, { nick, best, ...extra }) => setDoc(doc(rankCol(game), auth.currentUser.uid), { nick, best, ...extra, at: serverTimestamp() }),
  async top(game, n) {
    const snap = await getDocs(query(rankCol(game), orderBy("best", "desc"), limit(n)));
    return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  },
  async countAbove(game, best) {
    const snap = await getCountFromServer(query(rankCol(game), where("best", ">", best)));
    return snap.data().count;
  },
});

const homeTab = initHomeTab({
  getRecords: () => currentRows,
  canInterview: () => tabInterview && !tabInterview.classList.contains("hidden"),
  onStartInterview: startInterviewOn,
  getFeatures: () => appConfig.features || {},
  onStartMock(set, mode) {
    activateView("interview");
    interviewTab?.startMock(set, mode);
  },
  onStudySet(set) {
    activateView("study");
    studyTab.openSet(set);
  },
  onStudy(topicName) {
    activateView("study");
    studyTab.open(topicName);
  },
  onFlash() {
    activateView("study");
    studyTab.openFlash();
  },
  goto(view) {
    activateView(view);
    if (view === "study") studyTab.openList(); // "주제 보기·주제 목록" — 전에 보던 주제가 아니라 목록을 보인다
  },
  // 점수 막대·최근 기록을 누르면 그 기록을 연다. 본문이 없는 기록(예전 것)은 기록 탭으로 보낸다.
  onOpenRecord(id) {
    const r = currentRows.find((x) => x.id === id);
    if (r && (r.hasEvaluation || r.hasTranscript || hasInlineBody(r))) openDetail(r);
    else activateView("records");
  },
  endpoint: INTERVIEW_ENDPOINT,
  getToken: async () => (auth.currentUser ? auth.currentUser.getIdToken() : null),
});

// 기록 화면의 "목록 | 분석" 전환
document.querySelectorAll(".rec-switch [data-goto-view]").forEach((b) => {
  b.addEventListener("click", () => activateView(b.dataset.gotoView));
});

// 탭 전환마다 히스토리를 쌓아둔다. 안 쌓으면 "오류 제보"처럼 설정에서 들어간 화면에서
// 뒤로가기를 눌렀을 때 돌아갈 앱 내 기록이 없어서 브라우저가 사이트 진입 전 페이지로 나가버린다.
// 화면마다 보던 자리도 기억한다. 새로 여는 화면은 맨 위에서 시작하고(예전에는 앞 화면의 중간 자리에서 열렸다),
// 뒤로 가기로 돌아온 화면은 보던 자리로 돌아온다.
let shownView = "home";
const viewScroll = {};
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

function activateView(viewName, { push = true } = {}) {
  const btn = document.querySelector(`.subtab[data-view="${viewName}"]`);
  if (!btn) return;
  const moved = viewName !== shownView;
  if (moved) viewScroll[shownView] = window.scrollY;
  shownView = viewName;
  document.querySelectorAll(".subtab").forEach((b) => b.classList.remove("active"));
  // 분석은 기록 화면 안의 전환이라 위 탭에서는 "기록"을 켜 둔다.
  const tabFor = viewName === "analysis" ? document.querySelector('.subtab[data-view="records"]') : btn;
  tabFor.classList.add("active");
  // 게임은 위쪽 오른편 "게임" 버튼으로 여는 화면이라 그 버튼에 켜짐 표시를 한다.
  // 게임 화면은 창 전체가 게임으로 넘어간 것처럼: 위쪽 바는 게임 바로, 아래 줄 탭은 숨김 (style.css 의 body.game-mode).
  document.body.classList.toggle("game-mode", viewName === "game");
  for (const [name, el] of Object.entries(views)) {
    el.classList.toggle("hidden", name !== viewName);
  }
  if (viewName === "analysis") drawAnalytics();
  if (viewName === "home") homeTab.refresh();
  if (viewName === "study") studyTab.refresh();
  if (viewName === "game") gameTab.refresh();
  if (viewName === "friend") friendTab?.refresh();
  if (moved) window.scrollTo({ top: push ? 0 : viewScroll[viewName] || 0, behavior: "instant" });
  // 같은 탭을 다시 눌렀을 때는 쌓지 않는다 — 뒤로 가기를 여러 번 눌러야 했다.
  if (push && (moved || history.state?.view !== viewName)) history.pushState({ view: viewName }, "", `#${viewName}`);
}

let closingDetail = false;
window.addEventListener("popstate", (e) => {
  if (closingDetail) {
    closingDetail = false;
    return;
  }
  // 기록 창이 떠 있으면 뒤로 가기는 그 창만 닫는다. 예전에는 창은 그대로 있고 뒤의 화면만 바뀌었다(2026-12-23 점검).
  if (!backdrop.classList.contains("hidden")) {
    hideDetail();
    if ((e.state?.view || "home") === shownView) return;
  }
  // 면담 화면은 전체를 덮는다 — 창을 닫거나 나갈지 묻고, 면담에 남으면 주소도 면담으로 되돌린다.
  if (shownView === "interview" && interviewTab?.handleBack()) {
    history.pushState({ view: "interview" }, "", "#interview");
    return;
  }
  const view = e.state?.view || "home";
  activateView(view, { push: false });
  if (view === "study") studyTab.restore(e.state?.study || null);
});

document.querySelectorAll(".subtab").forEach((btn) => {
  btn.addEventListener("click", () => activateView(btn.dataset.view));
});

// 위쪽 오른편 "게임" 버튼 — 로그인해 있으면 페이지를 떠나지 않고 게임 화면(안에 MedMantle 탭)을 연다.
// 로그인 전(대시보드가 안 보일 때)에는 링크대로 /medmantle/ 로 간다 (메드맨틀은 구글 계정만으로도 할 수 있다).
document.querySelector(".sister-link")?.addEventListener("click", (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // 새 탭으로 열기는 그대로 둔다
  if (dashboardSection.classList.contains("hidden")) return;
  e.preventDefault();
  activateView("game");
});

// ---------- 좌상단 로고 — 기본 화면(내 기록)으로 이동 ----------
$("btnHome").addEventListener("click", () => {
  if (!dashboardSection.classList.contains("hidden")) activateView("home");
});

// ---------- 설정 화면의 바로가기 ----------
document.querySelectorAll("#viewSettings [data-goto]").forEach((btn) => {
  btn.addEventListener("click", () => activateView(btn.dataset.goto));
});

// ---------- 하위 탭 스크롤 표시 ----------
// 좁은 화면에서는 탭 일부가 오른쪽에 숨는다. 표시가 없으면 그런 탭이 있는 줄도 모른다.
// 아직 오른쪽에 남았을 때만 가장자리를 흐리게 한다 (style.css 의 .more-right).
const subnav = document.querySelector(".subnav");

function syncSubnavHint() {
  const more = subnav.scrollWidth - subnav.clientWidth - subnav.scrollLeft > 4;
  subnav.classList.toggle("more-right", more);
}

subnav.addEventListener("scroll", syncSubnavHint, { passive: true });
window.addEventListener("resize", syncSubnavHint);
syncSubnavHint();

// ---------- 테마 ----------
// 셋 중 하나다: light / dark / (저장값 없음 = OS 설정 따라감).
const btnTheme = $("btnTheme");

function currentTheme() {
  return document.documentElement.dataset.theme || "auto";
}
const THEME_ICONS = {
  auto: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="currentColor"/></svg>',
};
function applyTheme(next) {
  if (next === "auto") {
    delete document.documentElement.dataset.theme;
    localStorage.removeItem("cpx-theme");
  } else {
    document.documentElement.dataset.theme = next;
    localStorage.setItem("cpx-theme", next);
  }
  const label = { auto: "자동", light: "밝게", dark: "어둡게" }[next];
  // 글리프(◐☀☾)는 폰트마다 크기·모양이 달라 반쪽 점처럼 보였다 → SVG 로 그린다.
  btnTheme.innerHTML = THEME_ICONS[next];
  btnTheme.title = `화면 밝기: ${label} (눌러서 전환)`;
  btnTheme.setAttribute("aria-label", `화면 밝기: ${label}. 눌러서 전환`);
  // 설정 화면의 "화면 밝기" 고르기도 같은 상태를 보인다.
  document.querySelectorAll("[data-theme-set]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeSet === next)));
  return label;
}
// 아이콘만으로는 지금 어느 상태인지 알기 어려웠다(2026-12-08 UX 평가) — 바꿀 때 버튼 아래에 잠깐 이름을 띄운다.
let themeToastTimer = null;
function sayTheme(label) {
  let t = $("themeToast");
  if (!t) {
    t = document.createElement("span");
    t.id = "themeToast";
    t.className = "theme-toast";
    t.setAttribute("role", "status");
    document.body.appendChild(t);
  }
  const r = btnTheme.getBoundingClientRect();
  t.style.top = `${Math.round(r.bottom + 6)}px`;
  t.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
  t.textContent = `화면: ${label}`;
  t.classList.add("show");
  clearTimeout(themeToastTimer);
  themeToastTimer = setTimeout(() => t.classList.remove("show"), 1400);
}
btnTheme.addEventListener("click", () => {
  const order = ["auto", "light", "dark"];
  sayTheme(applyTheme(order[(order.indexOf(currentTheme()) + 1) % order.length]));
});
document.querySelectorAll("[data-theme-set]").forEach((b) => b.addEventListener("click", () => applyTheme(b.dataset.themeSet)));
applyTheme(currentTheme());


// ---------- 인증 ----------
// 비밀번호가 틀린 게 아닌데(인터넷 끊김, Firebase 로그인 한도 참) "비밀번호를 확인하세요"라고 나오던 것을 나눠 알린다(2026-12-23 점검).
function loginErrorText(code) {
  if (code === "auth/too-many-requests") return "로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.";
  if (code === "auth/network-request-failed") return "인터넷 연결을 확인하고 다시 시도하세요.";
  if (code === "auth/user-disabled") return "사용이 중지된 계정입니다. 관리자에게 문의하세요.";
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-email", "auth/invalid-login-credentials"].includes(code))
    return "로그인 실패: 이메일 또는 비밀번호를 확인하세요.";
  return `지금은 로그인 서버가 응답하지 않습니다. 비밀번호 문제가 아니니 잠시 후 다시 시도하세요. (${code || "알 수 없는 오류"})`;
}

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginErr.textContent = "";
  try {
    await signInWithEmailAndPassword(
      auth,
      $("loginEmail").value.trim(),
      $("loginPassword").value
    );
  } catch (err) {
    loginErr.textContent = loginErrorText(err?.code);
  }
});

// 구글로 로그인 — 메드맨틀(cpxpert.web.app/medmantle/)에서 구글로 가입한 사람, 또는 같은 이메일의 CPX 계정이
// 메드맨틀에서 구글로 로그인해 구글 계정으로 바뀐 사람이 여기서도 들어올 수 있게 한다. 승인제는 이메일 가입과 똑같이 적용된다.
$("btnGoogle").addEventListener("click", async () => {
  loginErr.textContent = "";
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    if (err?.code === "auth/popup-blocked" || err?.code === "auth/operation-not-supported-in-this-environment") {
      return signInWithRedirect(auth, provider);
    }
    if (err?.code === "auth/popup-closed-by-user" || err?.code === "auth/cancelled-popup-request") return;
    loginErr.textContent =
      err?.code === "auth/account-exists-with-different-credential"
        ? "이 이메일은 이메일·비밀번호로 가입되어 있습니다. 위에서 이메일로 로그인하세요."
        : "구글 로그인 실패: " + (err?.code || "알 수 없는 오류");
  }
});

// 비밀번호를 잊었을 때 — 입력한 이메일로 Firebase 재설정 메일을 보낸다.
// 가입 여부를 알려주지 않도록 결과 문구는 늘 같다.
$("btnResetPw").addEventListener("click", async () => {
  const email = $("loginEmail").value.trim();
  if (!email) {
    loginErr.textContent = "비밀번호를 재설정할 이메일을 위 칸에 입력하세요.";
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (err) {
    if (err?.code === "auth/invalid-email") {
      loginErr.textContent = "이메일 형식을 확인하세요.";
      return;
    }
    // 가입 여부만 숨긴다 — 끊김·한도 초과로 메일이 안 나갔는데 "보냈습니다"라고 하면 오지 않는 메일을 기다린다(2026-12-23 검수).
    if (err?.code !== "auth/user-not-found") {
      loginErr.textContent =
        err?.code === "auth/network-request-failed"
          ? "메일을 보내지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요."
          : `지금은 재설정 메일을 보내지 못했습니다. 잠시 후 다시 시도하세요. (${err?.code || "알 수 없는 오류"})`;
      return;
    }
  }
  loginErr.textContent = `${email} 로 가입된 계정이 있으면 재설정 메일을 보냈습니다. 받은편지함과 스팸함을 확인하세요.`;
});

const REGISTER_ERRORS = {
  "auth/email-already-in-use": "이미 가입된 이메일입니다. 로그인 탭에서 로그인하세요.",
  "auth/invalid-email": "이메일 형식을 확인하세요.",
  "auth/weak-password": "비밀번호는 6자 이상으로 정하세요.",
  "auth/too-many-requests": "요청이 너무 많습니다. 잠시 후 다시 시도하세요.",
  "auth/network-request-failed": "인터넷 연결을 확인하고 다시 시도하세요.",
};

// 가입 중인 정보 — 계정이 만들어지자마자 onAuthStateChanged → loadProfile 이 먼저 돌아
// 프로필 문서를 만들 수 있다. 그때 닉네임·동의가 빠지지 않게 여기 값을 쓴다.
let pendingRegistration = null;

registerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  registerErr.textContent = "";
  const nickname = $("registerNickname").value.trim();
  if (!nickname) {
    registerErr.textContent = "닉네임을 입력해주세요.";
    return;
  }
  const consent = $("registerConsent").checked;
  pendingRegistration = { nickname, consent };
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(
      auth,
      $("registerEmail").value.trim(),
      $("registerPassword").value
    );
  } catch (err) {
    pendingRegistration = null;
    registerErr.textContent = REGISTER_ERRORS[err?.code] || `가입 실패: ${err?.code || err?.message}`;
    return;
  }
  try {
    await updateProfile(cred.user, { displayName: nickname });
    whoName.textContent = nickname;
    $("setWho").textContent = `${nickname} · ${cred.user.email}`;
    // merge — loadProfile 이 먼저 문서를 만들었어도 본인이 고칠 수 있는 칸만 덮어쓴다 (firestore.rules).
    await setDoc(
      doc(db, "users", cred.user.uid),
      { nickname, email: cred.user.email, consentTranscript: consent, consentAt: serverTimestamp() },
      { merge: true }
    );
    if (profile) Object.assign(profile, { nickname, consentTranscript: consent });
    setConsent.checked = consent;
    syncConsentLabel();
  } catch {
    /* 계정은 만들어졌다 — 닉네임·동의는 설정 탭에서 다시 정할 수 있다 */
  } finally {
    pendingRegistration = null;
  }
});

// 로그아웃은 위쪽 바(넓은 화면)와 설정 화면(모든 화면) 두 곳에 있다.
let loggingOut = false;
async function logout(e) {
  e.preventDefault();
  loggingOut = true; // 아래에서 기기 사본을 지운 뒤 스스로 새로고침한다
  localStorage.removeItem("cpx-friend-session"); // 친구 연습 저장본(friend.js)에는 계정 표시가 없어 다음 사람에게 이어하기로 나온다
  await signOut(auth);
  // 같은 기기를 다른 사람이 쓸 수 있으니 이 기기에 저장해 둔 기록 사본을 지운다. 지우려면 연결을 먼저 닫아야 해서 새로 불러온다.
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch (err) {
    console.warn("기기에 저장된 기록 사본을 지우지 못했다", err);
  }
  location.reload();
}
$("btnLogout").addEventListener("click", logout);
$("btnLogout2").addEventListener("click", logout);

// ---------- 저장 링크 (Claude 정식 채팅 등 훅이 없는 환경의 보조 업로드) ----------
// 스킬이 평가 끝에 내는 링크: ?upload=1&topic=<topicId>&total=&history=&pe=&ppi=
// 한글이 인코딩 실수로 깨질 수 있어 링크에는 숫자·하이픈뿐인 topicId 와 정수 점수만
// 신는다. grade 는 total 로 이 페이지가 스스로 계산하고, summary(총평)는 링크에
// 애초에 담지 않는다 — 어차피 채팅에 이미 떠 있는 내용이다.
function gradeFromTotal(total) {
  if (typeof total !== "number") return "";
  if (total >= 90) return "우수";
  if (total >= 80) return "양호";
  if (total >= 70) return "보통 (개선 필요)";
  return "미흡";
}

function readPendingUpload() {
  const params = new URLSearchParams(location.search);
  if (params.get("upload") !== "1") return null;
  const topicId = params.get("topic");
  const topic = TOPICS.find((t) => t.num === topicId);
  if (!topic) return null;
  const toInt = (key) => {
    const v = params.get(key);
    if (v === null || !v.trim()) return null; // 빈 값은 0점이 아니라 "없음"
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : null;
  };
  return {
    topic: topic.name,
    total: toInt("total"),
    history: toInt("history"),
    pe: toInt("pe"),
    ppi: toInt("ppi"),
  };
}

async function saveLinkRecord(user, rec) {
  const docId = doc(collection(db, "records")).id;
  const data = {
    uid: user.uid,
    source: "manual",
    topic: rec.topic,
    grade: gradeFromTotal(rec.total),
    note: "",
    hasEvaluation: true,
    hasTranscript: false,
    createdAt: serverTimestamp(),
  };
  if (typeof rec.total === "number") data.totalScore = rec.total;
  if (typeof rec.history === "number") data.historyScore = rec.history;
  if (typeof rec.pe === "number") data.peScore = rec.pe;
  if (typeof rec.ppi === "number") data.ppiScore = rec.ppi;
  await setDoc(doc(db, "records", docId), data);
}

async function handlePendingUpload(user) {
  const pending = readPendingUpload();
  if (!pending) return;
  // 저장 성공 여부와 무관하게 URL 부터 정리한다 — 안 지우면 새로고침마다 중복 저장된다.
  history.replaceState(null, "", location.pathname);
  try {
    await saveLinkRecord(user, pending);
    uploadToast.textContent =
      `기록이 저장됐습니다 — ${pending.topic}` +
      (typeof pending.total === "number" ? ` · ${pending.total}점 · ${gradeFromTotal(pending.total)}` : "");
  } catch (err) {
    uploadToast.textContent = `기록 저장 실패: ${err.code || err.message}`;
  }
  uploadToast.classList.remove("hidden");
  setTimeout(() => uploadToast.classList.add("hidden"), 6000);
}

// ---------- 로그인 상태 ----------
const bootMsg = $("bootMsg");
const BOOT_TEXT = bootMsg?.textContent || "불러오는 중…";
function showBootError() {
  if (!bootMsg) return;
  bootMsg.textContent = "서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요. ";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn small";
  retry.textContent = "다시 시도";
  retry.addEventListener("click", () => location.reload());
  bootMsg.appendChild(retry);
  bootMsg.classList.remove("hidden");
}
let shownUid = null; // 이 탭 화면에 떠 있는 계정
onAuthStateChanged(auth, async (user) => {
  // 다른 탭에서 로그아웃하거나 계정을 바꾸면 이 탭에 앞사람의 기록 창·표가 남았다 — 새로 불러온다(2026-12-23 검수).
  if (shownUid && user?.uid !== shownUid && !loggingOut) {
    location.reload();
    return;
  }
  shownUid = user?.uid || null;
  if (unsubscribeRecords) {
    unsubscribeRecords();
    unsubscribeRecords = null;
  }
  if (unsubscribeUsers) {
    unsubscribeUsers();
    unsubscribeUsers = null;
  }
  if (unsubscribeMyReports) {
    unsubscribeMyReports();
    unsubscribeMyReports = null;
  }
  if (unsubscribeAllReports) {
    unsubscribeAllReports();
    unsubscribeAllReports = null;
  }
  if (!user) {
    profile = null;
    authSection.classList.remove("hidden");
    dashboardSection.classList.add("hidden");
    pendingSection.classList.add("hidden");
    navAuthed.classList.add("hidden");
    bootMsg?.classList.add("hidden");
    return;
  }

  authSection.classList.add("hidden");
  if (bootMsg) bootMsg.textContent = BOOT_TEXT;
  // 프로필·설정을 읽는 몇 초 동안 빈 화면이 보였다(2026-12-08 UX 평가) — 대시보드가 뜰 때까지 "불러오는 중"을 보인다.
  bootMsg?.classList.remove("hidden");
  navAuthed.classList.remove("hidden");
  whoName.textContent = user.displayName || user.email;
  $("setWho").textContent = user.displayName ? `${user.displayName} · ${user.email}` : user.email || "";

  // 프로필과 앱 설정은 서로 기다릴 필요가 없다 — 차례로 읽으면 서버 왕복이 한 번 더 늘어 홈이 그만큼 늦게 떴다(2026-12-09 점검).
  // 기록 서버에 못 닿으면 "불러오는 중…"에서 영영 멈춰 있었다(2026-12-23 점검) — 알리고 다시 시도하게 한다.
  try {
    [profile, appConfig] = await Promise.all([loadProfile(user), loadAppConfig()]);
  } catch (err) {
    console.warn("프로필·설정을 읽지 못했다", err?.code || err?.message);
    if (auth.currentUser?.uid === user.uid) showBootError();
    return;
  }

  const isAdmin = user.uid === OWNER_UID;
  const blocked = !isAdmin && appConfig.requireApproval && profile.approved !== true;

  // 승인 대기 중이면 대시보드 자체를 띄우지 않는다. 기록 읽기도 시작하지 않는다.
  if (blocked) {
    dashboardSection.classList.add("hidden");
    pendingSection.classList.remove("hidden");
    $("pendingWho").textContent = `${user.email} 계정으로 신청되어 있습니다.`;
    bootMsg?.classList.add("hidden");
    return;
  }

  pendingSection.classList.add("hidden");
  dashboardSection.classList.remove("hidden");
  bootMsg?.classList.add("hidden");

  setConsent.checked = profile.consentTranscript === true;
  syncConsentLabel();

  setAdminUi(isAdmin);
  setInterviewTab(isAdmin, profile.aiInterview !== false);
  interviewTab?.setAdmin(isAdmin);
  interviewTab?.setFeatures(appConfig.features || {});
  if (isAdmin) {
    setRequireApproval.checked = appConfig.requireApproval === true;
    $("setFeatCompare").checked = appConfig.features?.compare === true;
    $("setFeatMock").checked = appConfig.features?.mockExam === true;
    watchUsers();
    watchAllReports();
    loadAiUsage();
    loadAiLimits();
  }

  watchMyReports(user.uid);

  watchRecords(user.uid);

  handlePendingUpload(user);
  openViewFromHash();
});

// 새로고침하거나 "…/#study" 같은 주소로 들어오면 그 탭을 연다. 예전에는 늘 내 기록으로 돌아가
// 화면과 주소창(#settings 등)이 서로 달랐다. 숨겨진 탭(권한 없음)은 열지 않는다 — 이용 방법(pair)과
// 오류 제보(report)는 원래 숨겨 둔 채 설정의 바로가기로 들어가는 탭이라 예외로 연다.
function openViewFromHash() {
  const name = location.hash.replace(/^#/, "");
  if (!name || !views[name]) return;
  const btn = document.querySelector(`.subtab[data-view="${name}"]`);
  const viaSettings = name === "pair" || name === "report" || name === "game" || name === "friend"; // 설정 바로가기·위쪽 게임 버튼으로만 들어가는 탭
  if (!btn || !btn.isConnected || (btn.classList.contains("hidden") && !viaSettings)) {
    history.replaceState(null, "", location.pathname);
    return;
  }
  // 새로고침이면 보던 공부 주제도 다시 연다.
  const study = name === "study" && history.state?.view === "study" ? history.state.study || null : null;
  activateView(name, { push: false });
  if (study) studyTab.restore(study);
  history.replaceState({ view: name, ...(study ? { study } : {}) }, "", `#${name}`);
}

// users 문서가 없는 계정(구버전 가입자 등)은 기본값으로 만들어 준다.
async function loadProfile(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (snap.exists()) return snap.data();
  const reg = pendingRegistration; // 방금 가입 폼에서 만든 계정이면 그 닉네임·동의를 쓴다
  const fresh = {
    nickname: reg?.nickname || user.displayName || "",
    email: user.email,
    consentTranscript: reg ? reg.consent : false, // 명시적 동의가 없으면 전사를 저장하지 않는다
    tokenVersion: 1,
    createdAt: serverTimestamp(),
  };
  if (reg) fresh.consentAt = serverTimestamp();
  await setDoc(ref, fresh);
  return fresh;
}

// ---------- 설정 ----------
// 체크칸 옆 글자를 켜짐/꺼짐으로 맞춘다 — 예전에는 "저장"이라고만 적혀 저장 버튼처럼 보였다.
function syncConsentLabel() {
  const t = setConsent.closest("label")?.querySelector("span");
  if (t) t.textContent = setConsent.checked ? "켜짐" : "꺼짐";
}
setConsent.addEventListener("change", async () => {
  syncConsentLabel();
  const user = auth.currentUser;
  if (!user) return;
  await setDoc(
    doc(db, "users", user.uid),
    { consentTranscript: setConsent.checked, consentAt: serverTimestamp() },
    { merge: true }
  );
  profile.consentTranscript = setConsent.checked;
  settingsSaved.classList.remove("hidden");
  setTimeout(() => settingsSaved.classList.add("hidden"), 2000);
});

// ---------- 기록 구독 ----------
function watchRecords(uid) {
  const q = query(
    collection(db, "records"),
    where("uid", "==", uid),
    orderBy("createdAt", "desc")
  );
  unsubscribeRecords = onSnapshot(q, (snapshot) => {
    currentRows = [];
    snapshot.forEach((d) => currentRows.push({ id: d.id, ...d.data() }));
    refreshViews();
  });
}

// 기록이 바뀌면 표·필터 선택지·분석을 한꺼번에 맞춘다.
function refreshViews() {
  syncTopicFilter();
  renderRecords(applyFilters(currentRows));
  if (!views.analysis.classList.contains("hidden")) drawAnalytics();
  if (!views.study.classList.contains("hidden")) studyTab.recordsChanged();
  if (!views.home.classList.contains("hidden")) homeTab.refresh();
}

// 분석 탭은 필터를 타지 않는다 — 전체 기록으로 그린다.
// 회차별 "면담 보기" 는 기록 탭과 같은 상세 모달을 쓰므로 여는 함수를 넘겨준다.
function drawAnalytics() {
  // 분석(점수 추이·주제별 점수)은 AI 채점 기록만 — 친구 연습은 기록 목록에서 본다(2026-12-09 사용자 결정).
  renderAnalytics(currentRows.filter((r) => !isFriendRecord(r)), { onOpenRecord: openDetail, onDeleteRecord: deleteRecord });
}

// ---------- 검색 · 필터 · 정렬 ----------
const fltQuery = $("fltQuery");
const fltTopic = $("fltTopic");
const fltPeriod = $("fltPeriod");
const fltSort = $("fltSort");
const fltReset = $("fltReset");

for (const c of [fltQuery, fltTopic, fltPeriod, fltSort]) {
  c.addEventListener("input", () => renderRecords(applyFilters(currentRows), { resetPaging: true }));
}
function goRecordPage(delta) {
  recordPage += delta;
  renderRecords(lastRecordRows);
  recordTable.scrollIntoView({ block: "start" }); // 아래쪽 버튼을 눌렀을 때 표 맨 위로 돌아오게
}
$("btnRecordPrev")?.addEventListener("click", () => goRecordPage(-1));
$("btnRecordNext")?.addEventListener("click", () => goRecordPage(1));
$("recordPageSize")?.addEventListener("change", (e) => {
  recordPageSize = Number(e.target.value);
  try {
    localStorage.setItem(PAGE_SIZE_KEY, String(recordPageSize));
  } catch {
    /* 저장 못 해도 이번 화면에는 적용된다 */
  }
  renderRecords(lastRecordRows, { resetPaging: true });
});
fltReset.addEventListener("click", () => {
  fltQuery.value = "";
  fltTopic.value = "";
  fltPeriod.value = "0";
  fltSort.value = "new";
  renderRecords(applyFilters(currentRows), { resetPaging: true });
});

// 주제 드롭다운에는 실제로 기록이 있는 주제만 넣는다. 케이스 뱅크 순서를 따르고,
// 뱅크에 없는 이름(직접 입력 등)은 뒤에 따로 붙인다.
function syncTopicFilter() {
  const seen = new Set(currentRows.map((r) => (r.topic || "").trim()).filter(Boolean));
  const known = TOPICS.filter((t) => [...seen].some((s) => matchTopic(s)?.name === t.name)).map((t) => t.name);
  const extra = [...seen].filter((s) => !matchTopic(s)).sort();
  const opts = [...known, ...extra];

  const prev = fltTopic.value;
  fltTopic.innerHTML =
    '<option value="">모든 주제</option>' +
    opts.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("");
  // 고르고 있던 주제가 아직 목록에 있으면 선택을 유지한다.
  fltTopic.value = opts.includes(prev) ? prev : "";
}

function applyFilters(rows) {
  const q = fltQuery.value.trim().toLowerCase();
  const topic = fltTopic.value;
  const days = parseInt(fltPeriod.value, 10) || 0;
  const cutoff = days ? Date.now() - days * 86400000 : 0;

  let out = rows.filter((r) => {
    if (topic) {
      const raw = (r.topic || "").trim();
      const same = matchTopic(raw)?.name === matchTopic(topic)?.name;
      if (!(raw === topic || (matchTopic(topic) && same))) return false;
    }
    if (cutoff) {
      const at = r.createdAt?.seconds ? r.createdAt.seconds * 1000 : 0;
      // 서버 타임스탬프가 아직 안 붙은 새 기록은 거르지 않는다.
      if (at && at < cutoff) return false;
    }
    if (q) {
      const hay = `${r.topic || ""} ${r.note || ""} ${r.myMemo || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const at = (r) => r.createdAt?.seconds || 0;
  const sc = (r) => (typeof r.totalScore === "number" ? r.totalScore : -1);
  const sorters = {
    new: (a, b) => at(b) - at(a),
    old: (a, b) => at(a) - at(b),
    high: (a, b) => sc(b) - sc(a) || at(b) - at(a),
    low: (a, b) => sc(a) - sc(b) || at(b) - at(a),
  };
  out = [...out].sort(sorters[fltSort.value] || sorters.new);

  const filtering = Boolean(q || topic || days || fltSort.value !== "new");
  fltReset.classList.toggle("hidden", !filtering);
  return out;
}

// 기록은 한 페이지에 고른 개수만큼만 그린다(10·30·50·100). 검색·필터·정렬을 바꾸면 1쪽으로 돌아가고(resetPaging),
// 기록이 실시간으로 갱신될 때는 보던 쪽을 유지한다(범위를 벗어나면 마지막 쪽으로 당긴다).
const PAGE_SIZES = [10, 30, 50, 100];
const PAGE_SIZE_KEY = "cpx-record-page-size";
let recordPageSize = 30;
try {
  const saved = Number(localStorage.getItem(PAGE_SIZE_KEY));
  if (PAGE_SIZES.includes(saved)) recordPageSize = saved;
} catch {
  /* 저장소를 못 쓰면 기본값 */
}
let recordPage = 0; // 0부터
let lastRecordRows = [];

/** 전체 len 건을 size 씩 나눴을 때 page(0부터)의 범위. page 가 범위를 벗어나면 가까운 쪽으로 당긴다. */
function paginate(len, page, size) {
  const pages = Math.max(1, Math.ceil(len / size));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { page: p, pages, start: p * size, end: Math.min(len, (p + 1) * size) };
}

function renderRecords(rows, { resetPaging = false } = {}) {
  if (resetPaging) recordPage = 0;
  lastRecordRows = rows;
  const total = currentRows.length;
  const filtered = rows.length !== total;
  recordCount.textContent = filtered ? `${rows.length} / ${total}` : total;

  // 기록이 아예 없는 것과, 있는데 조건에 안 걸린 것은 다른 안내를 낸다.
  emptyMsg.classList.toggle("hidden", total !== 0);
  noMatchMsg.classList.toggle("hidden", !(total > 0 && rows.length === 0));
  filtersBar.classList.toggle("hidden", total === 0);

  if (rows.length === 0) {
    recordTable.classList.add("hidden");
    avgScore.textContent = "";
    recordBody.innerHTML = "";
    $("recordPager")?.classList.add("hidden");
    return;
  }

  recordTable.classList.remove("hidden");

  // 평균은 AI 채점 기록만. 친구 연습(사람 채점)은 주제별 횟수만 따로 적는다.
  const scored = rows.filter((r) => typeof r.totalScore === "number" && !isFriendRecord(r));
  renderFriendSummary(rows);
  avgScore.textContent = scored.length
    ? `${filtered ? "선택 범위 " : ""}평균 총점${rows.length > scored.length && rows.some(isFriendRecord) ? "(AI 채점)" : ""}: ${(
        scored.reduce((s, r) => s + r.totalScore, 0) / scored.length
      ).toFixed(1)}점`
    : "";

  recordBody.innerHTML = "";
  const pg = paginate(rows.length, recordPage, recordPageSize);
  recordPage = pg.page;
  const shown = rows.slice(pg.start, pg.end);
  // 옛 HTML 이 캐시에 남은 방문자는 이 요소가 없다 — 없어도 표는 그려져야 한다.
  $("recordPager")?.classList.remove("hidden");
  if ($("recordPageSize")) $("recordPageSize").value = String(recordPageSize);
  if ($("recordPageInfo")) $("recordPageInfo").textContent = `${pg.page + 1} / ${pg.pages}쪽 · ${pg.start + 1}–${pg.end} / ${rows.length}건`;
  if ($("btnRecordPrev")) $("btnRecordPrev").disabled = pg.page === 0;
  if ($("btnRecordNext")) $("btnRecordNext").disabled = pg.page >= pg.pages - 1;
  for (const r of shown) {
    const dash = (v) => (typeof v === "number" ? v : "-");
    // 총점은 점수대별 칩으로 보여 준다 (구간은 분석 탭의 band 와 같다: 90+ / 80 / 70 / 그 아래).
    const chip = (v) =>
      typeof v === "number"
        ? `<span class="score-chip b${v >= 90 ? 4 : v >= 80 ? 3 : v >= 70 ? 2 : 1}">${v}</span>`
        : "-";
    // 본문이 따로 있으면 기록에 표시만 남는다. 구버전 기록은 본문이 문서 안에 있다.
    const hasDetail = Boolean(r.hasEvaluation || r.hasTranscript) || hasInlineBody(r);
    const tr = document.createElement("tr");
    // data-label 은 좁은 화면에서 표가 카드로 접힐 때 각 칸의 이름표로 쓰인다.
    // 총평은 한 줄로 자르고 누르면 펼친다. 삭제는 실수로 누르지 않게 작고 흐린 글자 버튼으로 뒤에 둔다.
    tr.innerHTML = `
      <td data-label="날짜"><span>${fmtDateTime(r.createdAt)
        .split(" ")
        .map((x) => `<span class="rec-when">${x}</span>`)
        .join(" ")}</span></td>
      <td data-label="주제">${escapeHtml(r.topic || "")}${r.source === "plugin" ? '<span class="pill">자동</span>' : ""}${r.source === "manual" ? '<span class="pill">링크</span>' : ""}${isFriendRecord(r) ? '<span class="pill">친구</span>' : ""}</td>
      <td data-label="총점" class="score">${chip(r.totalScore)}</td>
      <td data-label="병력 /60">${dash(r.historyScore)}</td>
      <td data-label="진찰 /20">${hasNoPhysicalExam(r.topic) ? '<span class="na">해당없음</span>' : dash(r.peScore)}</td>
      <td data-label="관계 /20">${dash(r.ppiScore)}</td>
      <td data-label="총평" class="note"><span class="note-clamp" title="눌러서 펼치기">${escapeHtml(r.note || "")}</span></td>
      <td class="actions">${hasDetail ? '<button class="btn ghost small js-detail">보기</button>' : ""}<button class="btn-del js-del" aria-label="이 기록 삭제">삭제</button></td>
    `;
    const detailBtn = tr.querySelector(".js-detail");
    if (detailBtn) detailBtn.addEventListener("click", () => openDetail(r));
    tr.querySelector(".note-clamp").addEventListener("click", (e) => e.currentTarget.classList.toggle("open"));
    tr.querySelector(".js-del").addEventListener("click", () => deleteRecord(r.id));
    recordBody.appendChild(tr);
  }
}

// 친구 연습 횟수 — 주제별로 "가슴통증 2회 · 복통 1회". 점수 통계에는 넣지 않으니 연습량은 여기서 본다.
// 옛 HTML 이 캐시에 남아 자리가 없으면 표 위에 만들어 붙인다.
function renderFriendSummary(rows) {
  let el = $("friendSummary");
  if (!el) {
    const head = avgScore?.closest(".panel-header");
    if (!head) return;
    el = document.createElement("p");
    el.id = "friendSummary";
    el.className = "hint friend-summary";
    head.insertAdjacentElement("afterend", el);
  }
  const by = new Map();
  for (const r of rows || []) {
    if (!isFriendRecord(r)) continue;
    const name = matchTopic(r.topic)?.name || r.topic || "무작위";
    by.set(name, (by.get(name) || 0) + 1);
  }
  const n = [...by.values()].reduce((s, v) => s + v, 0);
  el.classList.toggle("hidden", n === 0);
  el.textContent = n
    ? `친구 연습 ${n}회 — ${[...by.entries()].sort((a, b) => b[1] - a[1]).map(([t, c]) => `${t} ${c}회`).join(" · ")} (사람이 채점해 평균·분석에는 넣지 않습니다)`
    : "";
}

// label 은 분석 탭에서 넘어온 "가슴통증 · 2026-08-29 · 78점" 같은 설명이다.
// 회차가 여러 개인 목록에서 지울 때 무엇을 지우는지 분명히 보여준다.
async function deleteRecord(id, label) {
  const what = label ? `${label}\n\n이 기록을 삭제할까요?` : "이 기록을 삭제할까요?";
  if (!confirm(`${what} 저장된 전사도 함께 지워집니다.`)) return;
  // 본문과 목록을 한 묶음으로 지운다 — 차례로 기다리면 연결이 약할 때 본문만 지워지고 목록에는 남았다(2026-12-23 검수).
  detailCache.delete(id);
  const batch = writeBatch(db);
  batch.delete(doc(db, "recordDetails", id));
  batch.delete(doc(db, "records", id));
  try {
    await batch.commit();
  } catch {
    // 본문이 아예 없는 구버전 기록 — 규칙이 새로 배포되기 전에는 묶음이 거절된다. 목록만 지운다.
    await deleteDoc(doc(db, "records", id));
  }
}

// ---------- 상세 보기 ----------
const backdrop = $("detailBackdrop");
const detailMeta = $("detailMeta");
document.querySelectorAll(".dtab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".dtab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    $("paneEval").classList.toggle("hidden", btn.dataset.pane !== "eval");
    $("paneScript").classList.toggle("hidden", btn.dataset.pane !== "script");
  });
});
$("btnCloseDetail").addEventListener("click", () => closeDetail());
backdrop.addEventListener("click", (e) => {
  if (e.target === backdrop) closeDetail();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeDetail();
});

// 기록 본문(채점 원문·문진 전사)은 recordDetails/{id} 에 따로 있고, 열 때만 가져온다.
// 목록에 딸려오면 열어보지도 않을 전사까지 전부 내려받게 된다.
// 2026-08-29 이전 기록은 본문이 records 문서 안에 그대로 있어서 그대로 읽는다.
const detailCache = new Map();

function hasInlineBody(r) {
  return Boolean(
    r?.evaluationChunks?.length || r?.transcriptChunks?.length || r?.evaluationText || r?.transcript
  );
}

async function loadBody(r) {
  if (hasInlineBody(r)) return r; // 구버전 기록
  if (!(r.hasEvaluation || r.hasTranscript)) return {};
  if (detailCache.has(r.id)) return detailCache.get(r.id);
  const snap = await getDoc(doc(db, "recordDetails", r.id));
  const body = snap.exists() ? snap.data() : {};
  detailCache.set(r.id, body);
  return body;
}

// 모달이 지금 띄우고 있는 기록과 그 본문. 내려받기 버튼이 이 둘을 쓴다.
let currentDetail = null;
let currentBody = null;
// 본문을 가져오는 동안 사용자가 다른 기록을 열 수 있다. 늦게 도착한 응답이
// 새로 연 기록의 화면을 덮어쓰지 않도록 열 때마다 번호를 매긴다.
let detailToken = 0;

async function openDetail(r) {
  currentDetail = r;
  const token = ++detailToken;
  // 날짜는 한 덩어리로 줄바꿈되게 따로 감싼다 — 폰에서 "2026-" / "12-07 07:01"로 쪼개졌다(2026-12-11 점검).
  {
    const h = $("detailTitle");
    const when = document.createElement("span");
    when.className = "detail-when";
    when.textContent = `· ${fmtDateTime(r.createdAt)}`;
    h.textContent = `${r.topic || "무작위"} `;
    h.appendChild(when);
  }
  $("paneEval").innerHTML = '<p class="muted">불러오는 중…</p>';
  $("paneScript").textContent = "불러오는 중…";

  const bits = [];
  if (typeof r.totalScore === "number") bits.push(`총점 ${r.totalScore}`);
  const sect = [
    ["병력", r.historyScore],
    ["진찰", hasNoPhysicalExam(r.topic) ? "해당없음" : r.peScore],
    ["환자-의사 관계", r.ppiScore],
  ].filter(([, v]) => typeof v === "number" || v === "해당없음");
  if (sect.length) bits.push(sect.map(([n, v]) => `${n} ${v}`).join(" · "));
  if (r.grade) bits.push(`등급 ${r.grade}`);
  detailMeta.textContent = bits.join("  |  ");
  detailMeta.classList.toggle("hidden", bits.length === 0);
  // 내 메모 — 기록 문서의 myMemo 한 칸(myMemo.js). 목록 구독이 새 값을 다시 받아 오므로 따로 고칠 것은 없다.
  $("detailMemo").innerHTML = r.id ? memoBoxHtml(r.myMemo || "", { id: r.id, fold: true }) : "";

  document.querySelectorAll(".dtab")[0].click();
  if (backdrop.classList.contains("hidden")) {
    backdrop.classList.remove("hidden");
    history.pushState({ ...(history.state || { view: shownView }), detail: true }, "", location.hash || `#${shownView}`);
  }

  let body;
  try {
    body = await loadBody(r);
  } catch {
    if (token !== detailToken) return;
    $("paneEval").innerHTML = '<p class="muted">본문을 불러오지 못했습니다. 잠시 후 다시 열어보세요.</p>';
    $("paneScript").textContent = "본문을 불러오지 못했습니다.";
    return;
  }
  // 그새 다른 기록을 열었으면 이 응답은 버린다.
  if (token !== detailToken) return;
  currentBody = body;

  const evalText = joinChunks(body.evaluationChunks, body.evaluationText);
  const script = trimTranscript(joinChunks(body.transcriptChunks, body.transcript));
  // 항목 표시(marks)가 있는 기록은 결과 창과 같은 카드로(점수표·놓친 항목만·걸린 시간·내가 한 말). 옛 기록은 채점 원문 그대로.
  let card = null;
  // 전사를 한 번만 되살려 카드의 "내가 한 말"과 문진 전사 탭의 줄(data-line)이 같은 자리를 가리키게 한다.
  const talk = script ? parseTranscript(script) : null;
  if (evalText) {
    try {
      const redFlagQs = script ? await redFlagQuestions(r.topic) : [];
      const study = r.marks ? await studyDoc(r.topic) : null;
      if (token !== detailToken) return;
      card = recordCardHtml({ r, evalText, talk, redFlagQs, study });
    } catch (err) {
      console.warn("기록 카드 그리기 실패 — 원문으로 보여 줍니다", err);
    }
  }
  $("paneEval").innerHTML = card
    ? card
    : evalText
      ? renderMarkdown(tabulateEvaluation(evalText))
      : '<p class="muted">(채점 결과 원문이 저장되지 않은 기록입니다)</p>';

  // 코칭 "놓친 단서"가 가리키는 환자 말에 🚩 (결과 창 "대화 다시 보기"와 같게)
  const lines = talk ? talkHtml(talk, { flagTurn: evalText ? missedCueTurn(splitCoaching(evalText).rows, talk) : null }) : "";
  if (lines) {
    $("paneScript").innerHTML = lines;
    if (body.transcriptTruncated) $("paneScript").append("\n— 앞부분이 길어 잘렸습니다 —");
  } else {
    $("paneScript").textContent = script
      ? script + (body.transcriptTruncated ? "\n\n— 앞부분이 길어 잘렸습니다 —" : "")
      : "(문진 전사가 저장되지 않은 기록입니다)";
  }
}

// 내 메모 저장 — 규칙은 본인 기록의 myMemo 한 칸만 고치게 연다(firestore.rules).
bindMemo($("detailMemo"), (id, text) => updateDoc(doc(db, "records", id), { myMemo: text }), (id, text) => {
  if (currentDetail && currentDetail.id === id) currentDetail.myMemo = text;
});

// 기록 카드의 "전체 / 놓친 항목만" — 결과 창(interview.js)과 같은 동작.
$("paneEval").addEventListener("click", (e) => {
  // "내가 한 말" 인용 — 문진 전사 탭으로 넘겨 그 줄을 보여 준다.
  const q = e.target.closest("[data-turn]");
  if (q) {
    document.querySelector('.dtab[data-pane="script"]')?.click();
    showTurn($("paneScript"), q.dataset.turn);
    return;
  }
  const btn = e.target.closest("[data-score-filter]");
  if (!btn) return;
  const card = btn.closest(".iv-eval-card");
  card?.querySelector(".iv-score")?.classList.toggle("only-missed", btn.dataset.scoreFilter === "missed");
  card?.querySelectorAll("[data-score-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
});

// 단추·바깥 누르기·Esc 로 닫으면, 창을 열 때 쌓은 히스토리 한 칸을 되돌린다(popstate 가 hideDetail 을 부른다).
function closeDetail() {
  if (backdrop.classList.contains("hidden")) return;
  if (history.state?.detail) {
    closingDetail = true; // 이때 오는 popstate 는 화면을 다시 그리지 않는다(분석의 펼친 줄이 접히지 않게)
    history.back();
  }
  hideDetail();
}

function hideDetail() {
  backdrop.classList.add("hidden");
  // 다음에 열 응답이 닫힌 모달을 채우지 않게 번호를 넘긴다.
  detailToken += 1;
  currentBody = null;
}



// ---------- 면담 내려받기 ----------
// .md 는 파일로 바로 저장한다. PDF 는 브라우저 인쇄로 넘긴다 —
// 만드는 쪽 설명은 export.js 와 style.css 의 @media print 에 있다.

$("btnSaveMd").addEventListener("click", async () => {
  if (!currentDetail) return;
  // 본문이 아직 안 왔으면 기다렸다 만든다 — 점수만 든 파일이 나가면 안 된다.
  const body = currentBody || (await loadBody(currentDetail).catch(() => null));
  if (!body) {
    alert("본문을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.");
    return;
  }
  downloadText(
    detailFilename(currentDetail, "md"),
    recordToMarkdown({ ...currentDetail, ...body }),
    "text/markdown"
  );
});

$("btnSavePdf").addEventListener("click", () => {
  if (!currentDetail) return;
  // 인쇄물에는 채점 결과와 문진 전사를 함께 담는다 (style.css 의 .printing 규칙).
  document.documentElement.classList.remove("printing-study"); // 공부 자료 인쇄가 끝났다는 신호를 못 받은 경우
  document.documentElement.classList.add("printing");
  // 저장되는 PDF 의 기본 파일 이름은 쪽 제목이다 — 그대로 두면 모두 "CPXpert.pdf" 가 된다(공부 자료 인쇄와 같은 방식).
  const title = document.title;
  document.title = detailFilename(currentDetail, "pdf").replace(/\.pdf$/, "");
  const done = () => {
    document.documentElement.classList.remove("printing");
    document.title = title;
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
  // afterprint 를 안 쏘는 브라우저 대비.
  // 아이폰은 인쇄 창이 떠 있는 동안에도 스크립트가 돌아, 짧으면 문진 전사가 빠진다(study.js printDoc 과 같은 이유).
  setTimeout(done, 120000);
});


// ---------- 오류 제보 ----------
// 유저는 자기 제보만, 관리자는 전부 본다. 승인 대기 중이어도 제보는 되게 규칙에서 열어뒀다 —
// 못 쓰는 사람이 제일 할 말이 많다.

// 첨부한 이미지. 줄여서 data URL 로 들고 있다가 보낼 때 조각내어 저장한다.
let pendingImage = null;

async function takeImage(file) {
  const hint = $("reportImageHint");
  hint.textContent = "이미지를 줄이는 중…";
  try {
    pendingImage = await downscaleImage(file);
    $("reportImageThumb").src = pendingImage.dataUrl;
    $("reportImageInfo").textContent =
      `${pendingImage.w}×${pendingImage.h} · ${Math.round(pendingImage.chars / 1400)}KB`;
    $("reportImagePreview").classList.remove("hidden");
    hint.textContent = "이미지 한 장을 붙일 수 있습니다.";
  } catch (err) {
    pendingImage = null;
    $("reportImagePreview").classList.add("hidden");
    hint.textContent = err.message || "이미지를 붙이지 못했습니다.";
  }
}

function clearImage() {
  pendingImage = null;
  $("reportImage").value = "";
  $("reportImageThumb").removeAttribute("src");
  $("reportImagePreview").classList.add("hidden");
  $("reportImageHint").textContent = "화면을 복사해 위 칸에 붙여넣어도 됩니다 (Ctrl+V)";
}

$("reportImage").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) takeImage(file);
});
$("reportImageClear").addEventListener("click", clearImage);

const reportForm = $("reportForm");
const reportText = $("reportText");
const reportErr = $("reportErr");
const reportSent = $("reportSent");
const reportSubmit = $("reportSubmit");


// 버그 제보는 스크린샷을 바로 붙여넣는 게 제일 자연스럽다.
reportText.addEventListener("paste", (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (!item) return;
  const file = item.getAsFile();
  if (file) {
    e.preventDefault();
    takeImage(file);
  }
});

reportText.addEventListener("input", () => {
  $("reportCount").textContent = `${reportText.value.length} / 2000`;
});

reportForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;
  if (!user) return;
  const text = reportText.value.trim();
  reportErr.textContent = "";
  if (!text) {
    reportErr.textContent = "내용을 적어주세요.";
    return;
  }

  reportSubmit.disabled = true;
  try {
    // 문서 id 는 "{uid}_{오늘}_{번호}" — 규칙이 하루 10건으로 막는다(reportId.js). 빈 번호를 찾아 쓴다.
    // 이미지가 있으면 먼저 쓴다. 반대 순서면 "이미지 있다고 표시됐는데 없는" 제보가 생긴다.
    await writeReport(user.uid, async (id) => {
      const ref = doc(db, "reports", id);
      if (pendingImage) {
        await setDoc(doc(db, "reportImages", id), {
          uid: user.uid,
          chunks: chunkText(pendingImage.dataUrl),
          w: pendingImage.w,
          h: pendingImage.h,
          createdAt: serverTimestamp(),
        });
      }
      await setDoc(ref, {
        uid: user.uid,
        // 관리자가 목록만 보고 누구인지 알 수 있게 함께 남긴다.
        nickname: profile?.nickname || user.displayName || "",
        email: user.email || "",
        text,
        // 재현에 도움이 되는 것만. 폼 아래에 무엇을 보내는지 적어뒀다.
        page: document.querySelector(".subtab.active")?.textContent?.trim() || "",
        agent: navigator.userAgent.slice(0, 300),
        status: "open",
        hasImage: Boolean(pendingImage),
        createdAt: serverTimestamp(),
      });
    });
    clearImage();
    reportForm.reset();
    $("reportCount").textContent = "0 / 2000";
    reportSent.classList.remove("hidden");
    setTimeout(() => reportSent.classList.add("hidden"), 4000);
  } catch (err) {
    reportErr.textContent = reportErrorText(err);
  } finally {
    reportSubmit.disabled = false;
  }
});

function reportItem(r, isAdmin) {
  const when = fmtDateTime(r.createdAt);
  const who = isAdmin
    ? `<span class="rp-who">${escapeHtml(r.nickname || "(닉네임 없음)")} · ${escapeHtml(r.email || "")}</span>`
    : "";
  const done = r.status === "done";
  const pill = done
    ? '<span class="status-pill on">처리됨</span>'
    : '<span class="status-pill wait">접수됨</span>';
  const where = r.page ? `<span class="rp-page">${escapeHtml(r.page)} 화면</span>` : "";
  const img = r.hasImage
    ? `<button type="button" class="btn ghost small js-rp-img">이미지 보기</button>`
    : "";
  return (
    `<li class="rp${done ? " done" : ""}" data-id="${escAttr(r.id)}">` +
    `<div class="rp-head">${who}<span class="rp-when">${when}</span>${pill}</div>` +
    `<p class="rp-text">${escapeHtml(r.text || "")}</p>` +
    `<div class="rp-img-slot"></div>` +
    `<div class="rp-foot">${where}${img}${
      isAdmin
        ? `<span class="rp-agent" title="${escAttr(r.agent || "")}">브라우저 정보</span>` +
          `<button type="button" class="btn ghost small js-rp-toggle">${done ? "다시 열기" : "처리됨으로"}</button>` +
          `<button type="button" class="btn ghost small js-rp-del">삭제</button>`
        : ""
    }</div></li>`
  );
}

// 이미지는 목록에 딸려오지 않는다. "이미지 보기" 를 누를 때만 가져온다.
const reportImageCache = new Map();

function wireReportImages(root) {
  root.querySelectorAll(".js-rp-img").forEach((b) => {
    b.addEventListener("click", async () => {
      const li = b.closest(".rp");
      const slot = li.querySelector(".rp-img-slot");
      if (slot.firstChild) {
        // 이미 펼쳐져 있으면 접는다.
        slot.innerHTML = "";
        b.textContent = "이미지 보기";
        return;
      }
      b.disabled = true;
      b.textContent = "불러오는 중…";
      try {
        let url = reportImageCache.get(li.dataset.id);
        if (!url) {
          const snap = await getDoc(doc(db, "reportImages", li.dataset.id));
          url = snap.exists() ? joinImageChunks(snap.data().chunks) : "";
          reportImageCache.set(li.dataset.id, url);
        }
        if (url) {
          const im = document.createElement("img");
          im.src = url;
          im.className = "rp-img";
          im.alt = "제보에 첨부된 이미지";
          slot.appendChild(im);
          b.textContent = "이미지 접기";
        } else {
          b.textContent = "이미지 없음";
        }
      } catch {
        b.textContent = "불러오지 못함";
      } finally {
        b.disabled = false;
      }
    });
  });
}

// 내가 보낸 제보
function watchMyReports(uid) {
  if (unsubscribeMyReports) unsubscribeMyReports();
  const q = query(collection(db, "reports"), where("uid", "==", uid), orderBy("createdAt", "desc"));
  unsubscribeMyReports = onSnapshot(
    q,
    (snap) => {
      const rows = [];
      snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
      $("myReportCount").textContent = rows.length;
      $("myReportEmpty").classList.toggle("hidden", rows.length > 0);
      $("myReportList").innerHTML = rows.map((r) => reportItem(r, false)).join("");
      wireReportImages($("myReportList"));
    },
    () => {
      // 색인이 아직 안 만들어졌거나 권한이 없으면 조용히 비운다.
      $("myReportList").innerHTML = "";
    }
  );
}

// 관리자: 전체 제보
function watchAllReports() {
  if (unsubscribeAllReports) unsubscribeAllReports();
  const q = query(collection(db, "reports"), orderBy("createdAt", "desc"));
  unsubscribeAllReports = onSnapshot(q, (snap) => {
    allReports = [];
    snap.forEach((d) => allReports.push({ id: d.id, ...d.data() }));
    renderAdminReports();
  });
}


function renderAdminReports() {
  const filter = $("reportFilter").value;
  const rows = allReports.filter((r) =>
    filter === "all" ? true : filter === "done" ? r.status === "done" : r.status !== "done"
  );
  $("reportCountAdmin").textContent = rows.length;
  $("reportEmpty").classList.toggle("hidden", rows.length > 0);
  const list = $("reportList");
  list.innerHTML = rows.map((r) => reportItem(r, true)).join("");
  wireReportImages(list);

  list.querySelectorAll(".js-rp-toggle").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = b.closest(".rp").dataset.id;
      const cur = allReports.find((r) => r.id === id);
      await setDoc(
        doc(db, "reports", id),
        { status: cur?.status === "done" ? "open" : "done", handledAt: serverTimestamp() },
        { merge: true }
      );
    });
  });
  list.querySelectorAll(".js-rp-del").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = b.closest(".rp").dataset.id;
      if (!confirm("이 제보를 삭제할까요? 첨부한 이미지도 함께 지워집니다.")) return;
      // 이미지를 먼저 지운다. 남겨두면 아무도 볼 수 없는 문서가 된다.
      try {
        await deleteDoc(doc(db, "reportImages", id));
      } catch {
        // 이미지가 없는 제보면 여기서 실패하는 것이 정상이다.
      }
      reportImageCache.delete(id);
      await deleteDoc(doc(db, "reports", id));
    });
  });
}

$("reportFilter").addEventListener("change", renderAdminReports);

// ---------- 관리자: 가입 승인제 ----------

// 관리자가 아닌 계정에서는 탭도 본문도 문서에 남지 않는다.
function setAdminUi(on) {
  if (on) {
    if (!tabAdmin.isConnected) adminNavHost.appendChild(tabAdmin);
    if (!viewAdmin.isConnected) adminViewHost.appendChild(viewAdmin);
    tabAdmin.classList.remove("hidden");
    views.admin = viewAdmin;
    return;
  }
  tabAdmin.remove();
  viewAdmin.remove();
  delete views.admin;
}
// 관리자 uid 는 firestore.rules 의 ownerUid() 와 반드시 같아야 한다.
// 규칙이 실제 통제를 하고, 여기 화면은 그 상태를 보여줄 뿐이다.

async function loadAppConfig() {
  try {
    const snap = await getDoc(doc(db, "config", "app"));
    return snap.exists() ? snap.data() : { requireApproval: false };
  } catch {
    // 못 읽으면 꺼진 것으로 본다 — 설정을 못 읽었다고 멀쩡한 유저를 잠그지 않는다.
    return { requireApproval: false };
  }
}

// 실험 기능 켜기·끄기 (config/app.features) — 관리자만 쓸 수 있다(firestore.rules: config/app 쓰기는 관리자).
for (const [id, key] of [["setFeatCompare", "compare"], ["setFeatMock", "mockExam"]]) {
  $(id)?.addEventListener("change", async (e) => {
    const on = e.target.checked;
    const features = { ...(appConfig.features || {}), [key]: on };
    try {
      await setDoc(doc(db, "config", "app"), { features, updatedAt: serverTimestamp() }, { merge: true });
      appConfig.features = features;
      interviewTab?.setFeatures(features);
      homeTab.refresh();
      adminSaved.textContent = on ? "켰습니다 · 모든 계정에 적용됩니다" : "껐습니다";
      adminSaved.classList.remove("hidden");
      setTimeout(() => adminSaved.classList.add("hidden"), 3000);
    } catch {
      e.target.checked = !on;
      alert("설정을 저장하지 못했습니다. 잠시 후 다시 시도해주세요.");
    }
  });
}

setRequireApproval.addEventListener("change", async () => {
  const on = setRequireApproval.checked;
  try {
    await setDoc(
      doc(db, "config", "app"),
      { requireApproval: on, updatedAt: serverTimestamp() },
      { merge: true }
    );
    appConfig.requireApproval = on;
    adminSaved.textContent = on
      ? "켰습니다 · 승인받지 않은 계정은 이제 기록을 남길 수 없습니다"
      : "껐습니다 · 가입한 누구나 바로 이용할 수 있습니다";
    adminSaved.classList.remove("hidden");
    setTimeout(() => adminSaved.classList.add("hidden"), 3000);
  } catch {
    setRequireApproval.checked = !on;
    alert(
      "설정을 저장하지 못했습니다.\n" +
        "Firestore 규칙이 아직 배포되지 않았을 가능성이 큽니다 — " +
        "Firebase 콘솔 > Firestore Database > 규칙 에서 firestore.rules 를 게시해주세요."
    );
  }
});

function watchUsers() {
  if (unsubscribeUsers) unsubscribeUsers();
  unsubscribeUsers = onSnapshot(collection(db, "users"), (snapshot) => {
    const rows = [];
    snapshot.forEach((d) => rows.push({ uid: d.id, ...d.data() }));
    // 대기 중인 계정을 위로, 그다음 최근 가입 순.
    rows.sort((a, b) => {
      const wait = (u) => (u.uid !== OWNER_UID && u.approved !== true ? 0 : 1);
      if (wait(a) !== wait(b)) return wait(a) - wait(b);
      return joinedAt(b) - joinedAt(a);
    });
    lastUserRows = rows;
    renderUsers(rows);
  });
}
// 가입일 — 가입 폼이 먼저 만든 프로필에는 createdAt 이 없어 동의한 시각으로 대신한다.
const joined = (u) => (typeof u.createdAt?.toDate === "function" ? u.createdAt : u.consentAt);
const joinedAt = (u) => Number(joined(u)?.seconds) || 0;
let lastUserRows = [];
let aiLimits = { defaultLimit: 2, maxLimit: 20, limits: {} }; // 서버(/interview/ai/limits)가 알려 준 계정별 하루 면담 횟수

function renderUsers(rows) {
  $("adminCount").textContent = rows.length;
  const table = $("adminTable");
  const empty = $("adminEmpty");
  const body = $("adminBody");

  empty.classList.toggle("hidden", rows.length > 0);
  table.classList.toggle("hidden", rows.length === 0);
  body.innerHTML = "";

  for (const u of rows) {
    const isAdmin = u.uid === OWNER_UID;
    const approved = isAdmin || u.approved === true;
    const pill = isAdmin
      ? '<span class="status-pill on">관리자</span>'
      : approved
      ? '<span class="status-pill on">승인됨</span>'
      : '<span class="status-pill wait">대기 중</span>';

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(u.nickname || "")}</td>
      <td>${escapeHtml(u.email || "")}</td>
      <td>${fmtDateTime(joined(u))}</td>
      <td>${pill}${!isAdmin && approved && u.aiInterview === false ? ' <span class="status-pill wait">AI 면담 꺼짐</span>' : ""}</td>
      <td class="actions">${
        isAdmin
          ? ""
          : `<button class="btn ghost small js-approve">${approved ? "승인 취소" : "승인"}</button>` +
            (approved ? ` <button class="btn ghost small js-ai">AI 면담 ${u.aiInterview !== false ? "끄기" : "켜기"}</button>` : "") +
            (approved && u.aiInterview !== false ? limitSelectHtml(u.uid) : "") +
            // 승인된 계정은 먼저 승인을 취소해야 한다 — 실수로 한 번에 지우지 않게 삭제는 취소된 뒤에만 보인다.
            (approved ? "" : ' <button class="btn ghost small js-user-del">삭제</button>')
      } <button class="btn ghost small js-rec-purge" title="이 계정의 CPX 기록을 백업 파일로 내려받은 뒤 모두 지웁니다">기록 모두 삭제</button></td>
    `;
    const btn = tr.querySelector(".js-approve");
    if (btn) btn.addEventListener("click", () => setApproved(u, !approved));
    const lim = tr.querySelector(".js-ai-limit");
    if (lim) lim.addEventListener("change", () => setAiLimit(u, lim.value));
    const ai = tr.querySelector(".js-ai");
    if (ai) ai.addEventListener("click", () => setAiInterview(u, u.aiInterview === false));
    const del = tr.querySelector(".js-user-del");
    if (del) del.addEventListener("click", () => deleteUserAccount(u));
    tr.querySelector(".js-rec-purge").addEventListener("click", (e) => purgeUserRecords(u, e.currentTarget));
    body.appendChild(tr);
  }
}

// ---------- 관리자: AI 면담 사용량 — adminUsage.js ----------
const adminUsage = initAdminUsage({
  $,
  auth,
  endpoint: INTERVIEW_ENDPOINT,
  getUsers: () => lastUserRows,
  flash: (msg) => {
    adminSaved.textContent = msg;
    adminSaved.classList.remove("hidden");
    setTimeout(() => adminSaved.classList.add("hidden"), 3000);
  },
});
const loadAiUsage = () => adminUsage.loadAiUsage();

// 계정별 하루 면담 횟수 — 무료 뉴런 전체 한도는 그대로 적용된다(남아 있는 한에서만 늘어난다).
function limitSelectHtml(uid) {
  const def = aiLimits.defaultLimit;
  const cur = aiLimits.limits[uid];
  const opts = [...new Set([3, 5, 10, cur].filter((n) => Number.isInteger(n) && n > def))].sort((a, b) => a - b);
  return (
    ` <label class="ai-limit" title="이 계정의 하루 면담 횟수 (무료 뉴런이 남아 있는 한)">하루 ` +
    `<select class="js-ai-limit"><option value=""${cur ? "" : " selected"}>기본 ${def}회</option>` +
    opts.map((n) => `<option value="${n}"${cur === n ? " selected" : ""}>${n}회</option>`).join("") +
    `</select></label>`
  );
}

async function adminWorker(action, extra) {
  const user = auth.currentUser;
  if (!user) throw new Error("login_required");
  const res = await fetch(INTERVIEW_ENDPOINT + "/interview/ai/limits", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ action, ...extra }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadAiLimits() {
  try {
    aiLimits = await adminWorker("list");
    renderUsers(lastUserRows);
  } catch {
    /* 못 불러와도 계정 목록은 그대로 쓴다 — 기본 횟수로 표시된다 */
  }
}

async function setAiLimit(u, value) {
  const who = u.nickname || u.email || u.uid;
  try {
    await adminWorker("set", { uid: u.uid, limit: value === "" ? null : Number(value) });
    await loadAiLimits();
  } catch (err) {
    alert(`${who} 계정의 하루 면담 횟수를 바꾸지 못했습니다.
(${err.message})`);
    await loadAiLimits();
  }
}

// 면담 탭을 이 계정에게 열거나 닫는다 (기본은 열림). 바뀐 값은 그 계정이 다음에 사이트를 열 때(새로고침) 반영된다.
async function setAiInterview(u, next) {
  const who = u.nickname || u.email || u.uid;
  try {
    await setDoc(doc(db, "users", u.uid), { aiInterview: next }, { merge: true });
  } catch {
    alert(`${who} 계정의 AI 면담 설정을 바꾸지 못했습니다.
관리자 계정으로 로그인했는지 확인해주세요.`);
  }
}

async function setApproved(u, next) {
  const who = u.nickname || u.email || u.uid;
  if (!next && !confirm(`${who} 계정의 승인을 취소할까요? 이후 업로드가 막힙니다.`)) return;
  try {
    await setDoc(
      doc(db, "users", u.uid),
      { approved: next, approvedAt: next ? serverTimestamp() : null },
      { merge: true }
    );
  } catch {
    alert(
      "변경하지 못했습니다.\n" +
        "Firestore 규칙이 아직 배포되지 않았을 가능성이 큽니다."
    );
  }
}

// 승인이 취소된(또는 대기 중인) 계정을 목록에서 지운다. 지우는 것은 users/{uid} 문서(프로필·승인 상태·동의 설정)다.
// 브라우저에서는 다른 사람의 로그인(Firebase Auth) 계정 자체를 지울 수 없고, 그 사람의 기록(records)은
// 여기서 지우지 않아 남는다(기록은 같은 줄의 "기록 모두 삭제"로 먼저 지운다). 같은 계정으로 다시 로그인하면 loadProfile 이 빈 프로필을 새로 만들어
// 승인 대기로 돌아간다 — 완전히 막으려면 Firebase 콘솔에서 Authentication 사용자도 지워야 한다.
async function deleteUserAccount(u) {
  if (u.uid === OWNER_UID || u.approved === true) return; // 관리자·승인된 계정은 지우지 않는다
  const who = u.nickname || u.email || u.uid;
  if (
    !confirm(
      `${who} 계정을 목록에서 삭제할까요?\n\n` +
        "프로필·승인 상태·동의 설정·복습 카드 상태·게임 랭킹이 지워집니다. 이 계정이 남긴 기록은 그대로 남고(먼저 \"기록 모두 삭제\"로 지울 수 있습니다), " +
        "같은 계정으로 다시 로그인하면 새 가입처럼 승인 대기로 나타납니다."
    )
  )
    return;
  try {
    await deleteDoc(doc(db, "users", u.uid));
  } catch {
    alert("삭제하지 못했습니다.\n관리자 계정으로 로그인했는지, Firestore 규칙이 배포됐는지 확인해주세요.");
    return;
  }
  // 닉네임이 남에게 보이는 랭킹과 복습 카드 상태도 함께 지운다. 남는 것(로그인 계정·제보·서버에 저장한 키)은 README 5장.
  const rest = [doc(db, "flashState", u.uid), ...Object.keys(RANK_GAMES).map((g) => doc(rankCol(g), u.uid))];
  const results = await Promise.allSettled(rest.map((ref) => deleteDoc(ref)));
  if (results.some((r) => r.status === "rejected")) {
    alert("계정은 삭제했지만 복습 카드 상태나 게임 랭킹 일부를 지우지 못했습니다. Firebase 콘솔에서 확인해주세요.");
  }
}

// 계정 하나의 CPX 기록을 모두 지운다(docs/adminRecords.js). 순서: 건수 확인 → 백업 파일 내려받기 → 건수를 직접 입력해 확인 → 삭제.
// 다른 계정의 전사·채점 원문은 규칙상 관리자도 못 읽어서 백업에는 목록 값(날짜·주제·점수·메모)만 남는다.
// 계정(로그인)·프로필·게임 랭킹·메드맨틀 기록은 건드리지 않는다.
const FS = { getDocs, getDoc, query, collection, where, doc, writeBatch };
async function purgeUserRecords(u, btn) {
  const who = u.nickname || u.email || u.uid;
  const own = u.uid === auth.currentUser?.uid;
  btn.disabled = true;
  try {
    let rows;
    try {
      rows = await listUserRecords(FS, db, u.uid);
    } catch {
      alert("기록을 불러오지 못했습니다.\n관리자 계정으로 로그인했는지, Firestore 규칙이 배포됐는지 확인해주세요.");
      return;
    }
    const n = rows.length;
    if (!n) {
      alert(`${who} 계정에는 지울 기록이 없습니다.`);
      return;
    }
    if (
      !confirm(
        `${who} 계정의 CPX 기록 ${n}건을 모두 지웁니다.\n\n` +
          "먼저 백업 파일(JSON)을 내려받습니다. " +
          (own
            ? "관리자 본인 계정이라 대화 전사·채점 원문까지 백업에 들어갑니다."
            : "다른 계정의 대화 전사·채점 원문은 관리자도 읽을 수 없어 백업에 들어가지 않고, 날짜·주제·점수·메모만 남습니다.") +
          "\n\n계정·프로필·게임 랭킹은 그대로 둡니다."
      )
    )
      return;
    const backup = await buildBackup(FS, db, u, rows, { withDetails: own });
    const name = backupFileName(u);
    downloadText(name, JSON.stringify(backup, null, 2), "application/json");
    const typed = prompt(
      `백업 파일(${name})이 저장됐는지 확인한 뒤, 지우려면 기록 건수 ${n} 을(를) 입력하세요.\n지운 기록은 되돌릴 수 없습니다.`
    );
    if (typed == null || typed.trim() !== String(n)) {
      if (typed != null) alert("건수가 맞지 않아 지우지 않았습니다.");
      return;
    }
    try {
      const done = await purgeRecords(FS, db, rows.map((r) => r.id), (k, total) => {
        btn.textContent = `지우는 중 ${k}/${total}`;
      });
      adminSaved.textContent = `${who} 계정의 기록 ${done}건을 지웠습니다`;
      adminSaved.classList.remove("hidden");
      setTimeout(() => adminSaved.classList.add("hidden"), 4000);
    } catch (e) {
      alert(`지우다가 멈췄습니다. ${e.deleted || 0}건을 지웠고 나머지는 남아 있습니다.\n다시 누르면 남은 기록을 이어서 지웁니다.`);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "기록 모두 삭제";
  }
}

// escapeHtml 은 텍스트 노드 직렬화라 & < > 만 바꾸고 따옴표는 그대로 남긴다.
// 그래서 속성값 자리에는 반드시 이쪽을 써야 한다 — 안 그러면 제보에 담긴
// 따옴표 하나로 속성을 빠져나와 관리자 화면에서 스크립트가 실행된다.
function escAttr(str) {
  return escapeHtml(str).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}


// 홈 화면에 추가했을 때 인터넷이 약해도 열리게 (sw.js). 지원하지 않는 브라우저는 그냥 넘어간다.
if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
