// 면담 음성 — 말로 묻기(음성 인식)와 환자 답 읽어 주기(음성 합성).
// 브라우저 내장 Web Speech API 만 쓴다. 소리는 학생 기기에서 처리되고 서버·AI 한도와 무관하다.
//   음성 인식: 크롬·엣지·안드로이드·사파리(webkit 접두사). 파이어폭스는 없다 → 마이크 버튼을 숨긴다.
//   음성 합성: 대부분의 브라우저. 한국어 목소리가 없는 기기에서는 켜기 칸을 숨긴다.
// 인식 결과는 바로 보내지 않고 입력창에 넣는다 — 의학 용어를 잘못 받아 적을 수 있어 학생이 확인하고 보낸다.
// 단, "말로만 면담"(손 안 쓰기, 2026-12-11)을 켜면 말이 끊기고 잠시 뒤 자동으로 보내고, 환자 답(읽어 주기가 켜져 있으면
// 다 읽은 뒤)이 끝나면 다시 듣는다. 자동으로 보내기 전에 입력창을 누르면 그 말은 보내지 않고 고칠 수 있게 멈춘다.

import { neuralState, hasWebGPU, neuralCached, loadNeural, synthNeural, pickNeuralVoice, neuralSpeed, NEURAL_MB } from "./neuralVoice.js";

const TTS_KEY = "cpx.iv.tts";
const HANDS_KEY = "cpx.iv.handsfree"; // 말로만 면담 — 말이 끝나면 자동으로 보내고 환자 답 뒤 다시 듣는다
export const AUTO_SEND_MS = 1800; // 마지막 인식 결과 뒤 이만큼 조용하면 보낸다
const SLOW_KEY = "cpx.iv.tts.slow"; // 이 기기에서 고품질 목소리가 너무 느렸다 — 기기 목소리로 읽는다
// 아주 짧은 무음 — 아이폰은 사용자가 누른 순간에 한 번 재생해 둬야 나중에 소리를 낼 수 있다.
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";

function readFlag(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function writeFlag(key, on) {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    /* 무시 */
  }
}
// 휴대폰 데이터로 연결돼 있거나 데이터 절약을 켰으면 263MB 를 알아서 받지 않는다 (안드로이드 크롬만 알려 준다).
function metered() {
  const c = navigator.connection;
  return !!(c && (c.saveData || c.type === "cellular"));
}

function loadPref() {
  try {
    return localStorage.getItem(TTS_KEY) === "1";
  } catch {
    return false;
  }
}
function savePref(on) {
  try {
    localStorage.setItem(TTS_KEY, on ? "1" : "0");
  } catch {
    /* 저장 못 해도 이번 화면에서는 동작한다 */
  }
}

// 환자 말만 읽는다. 진찰 소견·행동 묘사처럼 괄호로 쓴 서술과 이모지는 소리로 내지 않는다.
export function speakableText(text) {
  return String(text || "")
    .replace(/\([^()]*\)/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

// 환자 답을 문장 단위로 나눈다 — 고품질 목소리는 첫 문장부터 만들어 바로 읽고, 나머지는 읽는 동안 만든다.
// 문장 끝 부호 뒤 띄어쓰기에서만 자르니 "37.8도" 같은 수는 갈라지지 않는다. "네." 같은 짧은 조각은 뒤 문장과 붙인다.
export function speechChunks(text, min = 8) {
  const out = [];
  for (const p of String(text || "").split(/(?<=[.?!…~])\s+/).map((x) => x.trim()).filter(Boolean)) {
    if (out.length && out[out.length - 1].length < min) out[out.length - 1] += " " + p;
    else out.push(p);
  }
  return out;
}

// 음성 인식이 자주 틀리게 받아 적는 진찰·검사 말을 바로잡는다 — 채점 확인(scoring.js)이 진찰 말을 알아보고,
// 학생이 입력창에서 덜 고치게. 띄어쓰기가 갈라진 낱말과 소리 나는 대로 적힌 영어 약어만 고친다.
const TERM_FIXES = [
  [/롬\s+버그|롬버\s+그|롬\s*베르크/g, "롬버그"],
  [/딕스\s*-?\s*홀\s*-?\s*파이크/g, "딕스-홀파이크"],
  [/바빈\s+스키|바빈스\s+키/g, "바빈스키"],
  [/반발\s+통/g, "반발통"],
  [/(?<![가-힣])압\s+통(?=[이을은도과와]|\s|$)/g, "압통"],
  [/(?<![가-힣])(청|촉|타|시)\s+진(?=[을를이은도하할해]|\s|$)/g, "$1진"],
  [/심\s+전도/g, "심전도"],
  [/내\s+시경/g, "내시경"],
  [/초\s+음파/g, "초음파"],
  [/갑상\s+선/g, "갑상선"],
  [/림프\s+절/g, "림프절"],
  [/생년\s+월일/g, "생년월일"],
  [/엑스\s+레이/g, "엑스레이"],
  [/(?<![가-힣a-z])(?:씨\s*티|시티)(?=\s*(?:를|도|촬영|검사|찍|사진))/gi, "CT"],
  [/엠\s*알\s*아이/g, "MRI"],
  [/(?<![가-힣a-z])이\s*씨\s*지(?![가-힣])/gi, "ECG"],
];
// 인식 결과 목록을 한 줄로. 안드로이드 크롬은 continuous 모드에서 앞 결과를 다음 결과에 다시 넣어 주는 일이 있어
// ("안녕하세요" / "안녕하세요 저는 의사"), 앞 내용을 그대로 품은 결과는 이어 붙이지 않고 바꿔 쓴다.
export function joinResults(results) {
  let text = "";
  for (let i = 0; i < results.length; i++) {
    const seg = String(results[i][0].transcript || "");
    const bare = (t) => t.replace(/\s+/g, ""); // "언제 부터" → "언제부터 그러셨어요"처럼 띄어쓰기만 고쳐 다시 주기도 한다
    if (text.trim() && bare(seg).startsWith(bare(text))) text = seg;
    else text += seg;
  }
  return text;
}

export function fixMedTerms(text) {
  let t = String(text || "");
  for (const [re, to] of TERM_FIXES) t = t.replace(re, to);
  return t;
}

// 브라우저는 목소리의 성별을 알려 주지 않는다 — 알려진 한국어 목소리 이름으로 가른다.
//   Windows·Edge: Heami·SunHi·JiMin·SeoHyeon·SoonBok·YuJin(여) / InJoon·Hyunsu·BongJin·GookMin(남)
//   크롬: "Google 한국의"(여) · 애플: Yuna·Sora·Suhyun·Narae(여) / Minsu·Jian(남)
//   안드로이드 구글 TTS: ko-kr-x-ism·kob(여) / koc·kod(남)
const FEMALE_VOICE = /heami|sunhi|jimin|seohyeon|soonbok|yujin|yuna|sora|suhyun|narae|google|x-ism|x-kob|female|여성|여자/i;
const MALE_VOICE = /injoon|hyunsu|bongjin|gookmin|minsu|jian|x-koc|x-kod|(?<!fe)male|남성|남자/i;

export function voiceSex(v) {
  const id = `${v.name || ""} ${v.voiceURI || ""}`;
  if (MALE_VOICE.test(id)) return "male";
  if (FEMALE_VOICE.test(id)) return "female";
  return null;
}

const NATURAL = /natural|neural|online|enhanced|premium/i;

/**
 * 말하는 사람에 맞는 목소리와 높낮이·빠르기를 고른다. 같은 성별 목소리가 여럿이면 면담마다 무작위로.
 * 맞는 성별 목소리가 기기에 없으면 있는 목소리의 높낮이를 바꿔 비슷하게 낸다 (여 → 남: 낮게).
 * rand 는 시험용.
 */
export function chooseVoice(voices, speaker, rand = Math.random) {
  if (!voices || !voices.length) return null;
  const sex = speaker && speaker.sex;
  const age = speaker && Number(speaker.age);
  const same = sex ? voices.filter((v) => voiceSex(v) === sex) : [];
  const pool = same.length ? same : voices;
  // 자연스러운 목소리(Natural·Online 등)가 있으면 그중에서 고른다.
  const nice = pool.filter((v) => NATURAL.test(v.name));
  const from = nice.length ? nice : pool;
  const voice = from[Math.floor(rand() * from.length) % from.length];

  let pitch = 1;
  const actual = voiceSex(voice);
  if (sex && actual && actual !== sex) pitch = sex === "male" ? 0.6 : 1.3; // 맞는 성별이 없을 때
  else if (sex && !actual) pitch = sex === "male" ? 0.75 : 1.1;
  let rate = 1;
  if (age >= 70) { pitch -= 0.1; rate = 0.88; }
  else if (age >= 60) { pitch -= 0.05; rate = 0.94; }
  else if (age > 0 && age < 13) pitch += 0.25;
  // 같은 목소리라도 사람마다 조금씩 다르게 들리도록
  pitch += (rand() - 0.5) * 0.12;
  rate += (rand() - 0.5) * 0.08;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.round(x * 100) / 100));
  return { voice, pitch: clamp(pitch, 0.5, 1.6), rate: clamp(rate, 0.8, 1.15) };
}

export function initVoice({ input, micButton, ttsToggle, ttsWrap, ttsNote, onStatus, handsToggle = null, handsWrap = null, onAutoSend = null }) {
  const status = (msg) => onStatus && onStatus(msg);
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;

  // ---------------- 음성 합성 ----------------
  let voices = []; // 기기에 있는 한국어 목소리
  let speaker = null; // 이번 면담에서 말하는 사람 { sex, age } — 서버가 준다
  let tone = null; // 이번 면담의 목소리 { voice, pitch, rate }
  let ttsOn = false;
  function refreshVoices() {
    voices = synth ? synth.getVoices().filter((v) => /^ko(-|_|$)/i.test(v.lang)) : [];
    // 면담 중에 목록이 다시 채워져도 고른 목소리는 그대로 둔다 (중간에 목소리가 바뀌지 않게).
    if (!tone || !voices.includes(tone.voice)) tone = voices.length ? chooseVoice(voices, speaker) : null;
    showWrap();
  }
  let gpuOk = false; // 고품질 목소리를 쓸 수 있는 기기인지 (아래에서 비동기로 확인)
  function showWrap() {
    if (ttsWrap) ttsWrap.classList.toggle("hidden", !voices.length && !gpuOk);
  }

  // ---------- 고품질 목소리 (Supertonic, neuralVoice.js) ----------
  let neuralVoice = null; // 이번 면담의 목소리 id (F1~M5)
  let neuralRate = 1.05;
  let slowHits = 0;
  let audio = null;
  let unlocked = false;
  let speakSeq = 0; // 새로 말하거나 멈추면 늘린다 — 늦게 만들어진 소리가 끼어들지 않게
  function note(text, html) {
    if (!ttsNote) return;
    if (html) ttsNote.innerHTML = html;
    else ttsNote.textContent = text || "";
    ttsNote.classList.toggle("hidden", !text && !html);
  }
  function neuralUsable() {
    return gpuOk && !readFlag(SLOW_KEY);
  }
  function startNeural() {
    note(`고품질 목소리 받는 중 0%`);
    loadNeural((f) => note(`고품질 목소리 받는 중 ${Math.round(f * 100)}%`)).then((ok) => {
      if (ok) note("AI 합성 음성");
      else note("고품질 목소리를 받지 못해 기본 목소리로 읽습니다");
    });
  }
  async function maybeNeural() {
    if (!ttsOn || !neuralUsable()) return;
    const st = neuralState();
    if (st === "ready") return note("AI 합성 음성");
    if (st === "loading") return;
    if (!metered() || (await neuralCached())) return startNeural();
    note("", `<button type="button" class="link-btn" data-tts-get>고품질 목소리 받기 (${NEURAL_MB}MB)</button>`);
  }
  ttsNote?.addEventListener("click", (e) => {
    if (e.target.closest("[data-tts-get]")) startNeural();
  });
  hasWebGPU().then((ok) => {
    gpuOk = ok;
    showWrap();
    maybeNeural();
  });
  if (synth && ttsToggle) {
    refreshVoices();
    // 크롬은 목소리 목록을 나중에 채운다.
    synth.addEventListener?.("voiceschanged", refreshVoices);
    ttsOn = loadPref();
    ttsToggle.checked = ttsOn;
    ttsToggle.addEventListener("change", () => {
      ttsOn = ttsToggle.checked;
      savePref(ttsOn);
      if (!ttsOn) {
        stopSpeaking();
        note("");
      } else {
        unlockAudio();
        maybeNeural();
      }
    });
  } else if (ttsWrap) {
    ttsWrap.classList.add("hidden");
  }

  // 아이폰 사파리는 사용자가 누른 순간에 한 번 말해 본 적이 없으면 나중의 speechSynthesis.speak 를 소리 없이 무시한다.
  // 누른 순간(체크·보내기)에 소리 없는 말을 한 번 넣어 둔다. 누른 순간인지 모르는 브라우저에서는 매번 시도해도 해가 없다.
  let synthPrimed = false;
  function primeSynth() {
    if (synthPrimed || !synth || typeof SpeechSynthesisUtterance === "undefined") return;
    const ua = typeof navigator !== "undefined" ? navigator.userActivation : null;
    if (ua && !ua.isActive) return; // 누른 순간이 아니면(자동 보내기) 효과가 없다
    try {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      synth.speak(u);
      if (ua) synthPrimed = true;
    } catch {
      /* 무시 */
    }
  }
  function unlockAudio() {
    primeSynth();
    if (unlocked || !gpuOk) return;
    unlocked = true; // 한 번이면 된다
    try {
      audio = audio || new Audio();
      audio.src = SILENT_WAV;
      audio.play().catch(() => (unlocked = false));
    } catch {
      /* 무시 */
    }
  }
  function stopSpeaking() {
    speakSeq++;
    speechDone = null; // 멈춘 말 뒤에는 다시 듣지 않는다(학생이 말을 보냈거나 면담을 나갔다)
    try {
      synth?.cancel();
    } catch {
      /* 무시 */
    }
    try {
      audio?.pause();
    } catch {
      /* 무시 */
    }
  }
  let synthChain = Promise.resolve(); // 모델은 한 번에 한 문장만 — 겹쳐 돌리면 뒤의 것이 실패한다
  // 문장마다 만들어 바로 읽는다 — 첫 문장을 읽는 동안 다음 문장을 만든다(답이 길어도 첫 소리가 빨리 나게).
  async function speakNeural(parts, seq) {
    const prev = synthChain;
    let release;
    synthChain = new Promise((r) => (release = r));
    const queue = []; // 만들어 두고 아직 안 읽은 문장 [{ blob, i }]
    let made = 0;
    let playing = false;
    let fallbackFrom = -1; // 이 문장부터는 기기 목소리로 읽는다(실패했을 때)
    let failedAt = -1; // 이 문장을 만들지 못했다 — 앞의 것을 다 읽으면 여기부터 기기 목소리로
    let slowCounted = false;
    const live = () => seq === speakSeq && fallbackFrom < 0;
    const toDevice = (i) => {
      if (seq !== speakSeq || fallbackFrom >= 0) return;
      fallbackFrom = i;
      queue.length = 0;
      speakDevice(parts.slice(i));
    };
    const playNext = () => {
      if (!live()) return;
      const item = queue.shift();
      if (!item) {
        playing = false;
        if (failedAt >= 0) toDevice(failedAt);
        else if (made >= parts.length) finishSpeech();
        return;
      }
      playing = true;
      audio = audio || new Audio();
      if (audio.src.startsWith("blob:")) URL.revokeObjectURL(audio.src);
      audio.src = URL.createObjectURL(item.blob);
      audio.onended = playNext;
      audio.play().catch((err) => {
        console.warn("고품질 목소리 재생 실패", err);
        playing = false;
        toDevice(item.i);
      });
    };
    try {
      await prev;
      for (let i = 0; i < parts.length; i++) {
        if (!live()) return; // 기다리는 사이 다음 말이 왔다 — 만들 필요 없음
        const r = await synthNeural(parts[i], neuralVoice || pickNeuralVoice(speaker), neuralRate);
        // 문장을 읽는 속도보다 만드는 데 더 걸리는 기기면 두 번째 답부터는 기기 목소리로 읽는다.
        if (!slowCounted && r.genSec > 1.5 && r.genSec > r.audioSec * 0.6) {
          slowCounted = true;
          if (++slowHits >= 2) {
            writeFlag(SLOW_KEY, true);
            note("이 기기에서는 고품질 목소리가 느려 기본 목소리로 읽습니다");
          }
        }
        if (!live()) return; // 그사이 학생이 다음 말을 보냈다
        queue.push({ blob: r.blob, i });
        made = i + 1;
        if (!playing) playNext();
      }
    } catch (err) {
      console.warn("고품질 목소리 만들기 실패", err);
      // 이미 만든 문장은 읽고, 못 만든 문장부터 기기 목소리로.
      failedAt = made;
      if (!playing) playNext();
    } finally {
      release();
    }
  }
  // 다 읽으면(또는 읽을 것이 없으면) 풀리는 Promise 를 돌려준다 — 말로만 면담이 그 뒤에 다시 듣는다.
  let speechDone = null;
  function finishSpeech() {
    const d = speechDone;
    speechDone = null;
    d?.();
  }
  function speak(text) {
    finishSpeech();
    if (!ttsOn) return Promise.resolve();
    const parts = speechChunks(speakableText(text));
    if (!parts.length) return Promise.resolve();
    dropListening(); // 환자 목소리를 마이크가 받아 적지 않게
    stopSpeaking();
    const done = new Promise((r) => (speechDone = r));
    if (neuralUsable() && neuralState() === "ready") speakNeural(parts, speakSeq);
    else speakDevice(parts);
    return done;
  }
  // 기기 목소리 — 문장마다 따로 넣는다(크롬은 긴 글 하나를 15초쯤에서 끊는다). 마지막 문장이 끝나면 다 읽은 것.
  // 크롬은 말 객체가 메모리에서 치워지면 onend 를 부르지 않는다 — 붙잡아 두고, 그래도 안 오면 예상 시간 뒤 끝난 것으로 본다
  // (말로만 면담이 다시 듣기를 못 하고 멈추지 않게). 그때 아직 읽고 있으면 조금 더 기다린다.
  let liveUtts = [];
  let watchdog = null;
  function speakDevice(parts) {
    if (!synth || !tone || !parts.length) return finishSpeech();
    clearTimeout(watchdog);
    const seq = speakSeq;
    const chars = parts.join(" ").length;
    const guard = (ms) => {
      watchdog = setTimeout(() => {
        if (seq !== speakSeq || !speechDone) return;
        if (synth.speaking) return guard(2000);
        finishSpeech();
      }, ms);
      watchdog?.unref?.(); // 테스트(node)에서 끝을 붙잡지 않게 — 브라우저에는 없다
    };
    guard(Math.round((chars * 250) / (tone.rate || 1)) + 4000);
    liveUtts = parts.map((t) => t);
    parts.forEach((t, i) => {
      const u = new SpeechSynthesisUtterance(t);
      u.voice = tone.voice;
      u.lang = tone.voice.lang;
      u.pitch = tone.pitch;
      u.rate = tone.rate;
      if (i === parts.length - 1) {
        const end = () => {
          clearTimeout(watchdog);
          finishSpeech();
        };
        u.onend = end;
        u.onerror = end;
      }
      liveUtts[i] = u;
      synth.speak(u);
    });
  }

  // ---------------- 음성 인식 ----------------
  let rec = null;
  let listening = false;
  let base = "";
  if (!Rec || !micButton) {
    micButton?.classList.add("hidden");
  } else {
    micButton.addEventListener("click", () => (listening ? stopListening() : startListening()));
  }

  function setMic(on) {
    listening = on;
    micButton.classList.toggle("listening", on);
    micButton.setAttribute("aria-pressed", on ? "true" : "false");
    micButton.title = on ? "말하기 끝내기" : "말로 입력하기";
  }

  // ---------- 말로만 면담(손 안 쓰기) ----------
  let handsFree = Rec ? readFlag(HANDS_KEY) : false;
  let silenceTimer = null;
  let autoSending = false; // 조용해져서 보내려고 인식을 멈추는 중
  let restarts = 0; // 말없이 인식이 끝나 다시 켠 횟수 — 끝없이 돌지 않게
  function clearSilence() {
    clearTimeout(silenceTimer);
    silenceTimer = null;
  }
  if (!Rec) handsWrap?.classList.add("hidden");
  else if (handsToggle) {
    handsWrap?.classList.remove("hidden");
    handsToggle.checked = handsFree;
    handsToggle.addEventListener("change", () => {
      handsFree = handsToggle.checked;
      writeFlag(HANDS_KEY, handsFree);
      if (handsFree) {
        if (ttsOn) unlockAudio();
        // 말로만 면담은 환자 답도 귀로 듣는 것 — 환자 목소리가 꺼져 있으면 함께 켠다(누른 순간이라 아이폰에서도 소리가 열린다).
        const withTts = ttsToggle && !ttsOn && ttsWrap && !ttsWrap.classList.contains("hidden");
        if (withTts) {
          ttsToggle.checked = true;
          ttsToggle.dispatchEvent(new Event("change"));
        }
        status(withTts ? "말로만 면담을 켰습니다. 환자 목소리도 켰습니다. 말을 마치고 잠시 조용하면 자동으로 보냅니다." : "말로만 면담을 켰습니다. 말을 마치고 잠시 조용하면 자동으로 보냅니다.");
        wantListen = true;
        restarts = 0;
        if (!listening) startListening(); // 누른 순간에 켜야 아이폰에서도 마이크가 열린다
      } else {
        clearSilence();
        wantListen = false;
        if (listening) stopListening();
        status("");
      }
    });
  }
  // 자동으로 보내기 전에 입력창을 누르거나 고치면 그 말은 보내지 않는다 — 잘못 받아 적은 의학 용어를 고칠 수 있게.
  let held = false; // 학생이 입력창을 눌러 자동 보내기를 멈췄다
  let recError = ""; // 이번 듣기에서 난 오류(있으면 받아 적은 말을 자동으로 보내지 않는다)
  const holdAutoSend = () => {
    if (!silenceTimer && !listening) return;
    held = true;
    clearSilence();
    if (listening) stopListening();
    status("자동 보내기를 멈췄습니다. 고친 뒤 보내기를 누르세요.");
  };
  input.addEventListener("pointerdown", () => handsFree && holdAutoSend());
  input.addEventListener("keydown", () => handsFree && holdAutoSend());

  function startListening({ auto = false } = {}) {
    stopSpeaking(); // 환자 목소리가 마이크로 다시 들어가지 않게
    clearSilence();
    autoSending = false;
    held = false;
    recError = "";
    base = input.value ? input.value.replace(/\s*$/, " ") : "";
    rec = new Rec();
    rec.lang = "ko-KR";
    rec.interimResults = true;
    rec.continuous = true;
    rec.onresult = (e) => {
      const text = joinResults(e.results);
      input.value = fixMedTerms((base + text).replace(/\s+/g, " ").trimStart());
      if (handsFree && onAutoSend) {
        // 마지막 말소리 뒤 잠시 조용하면 보낸다.
        restarts = 0;
        clearSilence();
        silenceTimer = setTimeout(() => {
          silenceTimer = null;
          if (!input.value.trim()) return;
          autoSending = true;
          stopListening();
        }, AUTO_SEND_MS);
      }
    };
    rec.onerror = (e) => {
      recError = e.error || "error";
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        status(auto ? "자동으로 마이크를 열지 못했습니다. 🎤를 눌러 말해 주세요." : "마이크 사용이 허용되지 않았습니다. 브라우저 주소창의 마이크 권한을 확인해주세요.");
        restarts = 99; // 권한이 없으면 다시 켜지 않는다
      } else if (e.error === "no-speech") {
        if (!handsFree) status("말소리가 들리지 않았습니다. 다시 눌러 말해 주세요.");
      } else if (e.error !== "aborted") status("음성 인식에 실패했습니다 (" + e.error + "). 글자로 입력해 주세요.");
    };
    rec.onend = () => {
      setMic(false);
      rec = null;
      clearSilence();
      const text = input.value.trim();
      if (autoSending && text && onAutoSend) {
        autoSending = false;
        status("");
        onAutoSend(text);
        return;
      }
      autoSending = false;
      // 말로만 면담 중 브라우저가 말 끝을 스스로 알아채고 듣기를 끝냈다(안드로이드·아이폰은 continuous 여도 그렇다).
      // 1.8초를 기다리지 않고 바로 보낸다 — 학생이 입력창을 눌렀거나 인식 오류가 났으면 보내지 않는다.
      if (text && handsFree && wantListen && onAutoSend && !held && (!recError || recError === "no-speech")) {
        status("");
        onAutoSend(text);
        return;
      }
      if (text) {
        status("말한 내용을 확인하고 보내기를 누르세요.");
        if (!handsFree) input.focus();
        return;
      }
      // 말로만 면담인데 아무 말 없이 인식이 끝났다(브라우저가 몇 초 조용하면 스스로 끊는다) — 몇 번까지는 다시 듣는다.
      // 다른 앱이 잠깐 끊은 것(aborted)도 다시 듣는다. 권한·장치 오류면 오류 안내를 그대로 둔다.
      const quiet = !recError || recError === "no-speech" || recError === "aborted";
      if (handsFree && wantListen && restarts < 3 && quiet) {
        restarts++;
        startListening({ auto: true });
      } else if (handsFree && wantListen && quiet) {
        status("말소리가 들리지 않아 듣기를 멈췄습니다. 🎤를 눌러 다시 말해 주세요.");
      }
    };
    try {
      rec.start();
      setMic(true);
      status(handsFree ? "듣고 있습니다… 말을 마치고 잠시 조용하면 자동으로 보냅니다." : "듣고 있습니다… 말을 마치면 마이크를 다시 누르세요.");
    } catch (err) {
      setMic(false);
      status("음성 인식을 시작하지 못했습니다. 글자로 입력해 주세요.");
      console.warn("음성 인식 시작 실패", err);
    }
  }
  // 듣던 것을 버린다 — 이미 보낸 말이나 환자 목소리가 입력칸에 다시 들어오지 않게.
  function dropListening() {
    const r = rec;
    rec = null;
    clearSilence();
    if (r) {
      r.onresult = r.onerror = r.onend = null;
      try {
        r.abort();
      } catch {
        /* 무시 */
      }
    }
    if (listening) setMic(false);
  }
  function stopListening() {
    try {
      rec?.stop();
    } catch {
      /* 무시 */
    }
  }
  // 면담 중일 때만 다시 듣는다 — 평가가 끝났거나 나갔으면 stop()/endSession() 이 끈다.
  let wantListen = false;

  return {
    speak,
    // 면담을 시작할 때 — 말하는 사람의 성별·나이에 맞춰 이번 면담의 목소리를 새로 고른다.
    setSpeaker(next) {
      speaker = next && (next.sex === "male" || next.sex === "female") ? next : null;
      tone = voices.length ? chooseVoice(voices, speaker) : null;
      neuralVoice = pickNeuralVoice(speaker);
      neuralRate = neuralSpeed(speaker);
    },
    // 면담 시작처럼 학생이 누른 순간 — 환자 목소리가 켜져 있으면 소리를 열어 둔다.
    unlock() {
      if (ttsOn) unlockAudio();
    },
    // 학생이 말을 보내거나 면담을 나갈 때 — 읽던 것과 듣던 것을 모두 멈춘다.
    stop() {
      stopSpeaking();
      clearSilence();
      autoSending = false;
      wantListen = false;
      if (ttsOn) unlockAudio(); // 보내기를 누른 순간 — 아이폰에서 이어질 환자 목소리를 낼 수 있게
      dropListening();
    },
    // 환자 답이 끝난 뒤(읽어 주기가 켜져 있으면 다 읽은 뒤) — 말로만 면담이면 다시 듣는다.
    listenIfHandsFree() {
      if (!handsFree || !Rec || listening) return;
      wantListen = true;
      restarts = 0;
      startListening({ auto: true });
    },
    get handsFree() {
      return handsFree;
    },
  };
}
