import { test } from "node:test";
import assert from "node:assert/strict";
import { speakableText, speechChunks, fixMedTerms, joinResults } from "../docs/voice.js";

test("환자 목소리는 환자 말만 읽는다 — 괄호 서술·진찰 소견·이모지는 빼고", () => {
  assert.equal(speakableText("어제부터 배가 아파요."), "어제부터 배가 아파요.");
  assert.equal(speakableText("(배를 움켜쥐며) 여기가 제일 아파요."), "여기가 제일 아파요.");
  assert.equal(speakableText("(복부 촉진: 우하복부 압통이 있다)"), "");
  assert.equal(speakableText("(혈압 124/70 mmHg, 맥박 79회/분)"), "");
  assert.equal(speakableText("🚪 환자가 나갔습니다"), "환자가 나갔습니다");
  assert.equal(speakableText("네,\n맞아요.  "), "네, 맞아요.");
});

import { voiceSex, chooseVoice } from "../docs/voice.js";

const V = (name) => ({ name, lang: "ko-KR", voiceURI: name });
const heami = V("Microsoft Heami - Korean (Korean)");
const sunhi = V("Microsoft SunHi Online (Natural) - Korean (Korea)");
const injoon = V("Microsoft InJoon Online (Natural) - Korean (Korea)");
const hyunsu = V("Microsoft Hyunsu Multilingual Online (Natural) - Korean (Korea)");
const googleKo = V("Google 한국의");

test("voiceSex: 알려진 이름으로 성별을 가른다", () => {
  assert.equal(voiceSex(heami), "female");
  assert.equal(voiceSex(googleKo), "female");
  assert.equal(voiceSex(injoon), "male");
  assert.equal(voiceSex(hyunsu), "male");
  assert.equal(voiceSex(V("ko-kr-x-kod-local")), "male");
  assert.equal(voiceSex(V("ko-kr-x-ism-local")), "female");
  assert.equal(voiceSex(V("한국어 대한민국")), null);
});

test("chooseVoice: 같은 성별 목소리를 고르고, 여럿이면 돌아가며", () => {
  const all = [heami, sunhi, injoon, hyunsu, googleKo];
  const r0 = () => 0, r9 = () => 0.99;
  assert.equal(chooseVoice(all, { sex: "male", age: 40 }, r0).voice, injoon);
  assert.equal(chooseVoice(all, { sex: "male", age: 40 }, r9).voice, hyunsu);
  assert.equal(chooseVoice(all, { sex: "female", age: 40 }, r0).voice, sunhi); // Natural 우선
  const t = chooseVoice(all, { sex: "male", age: 40 }, () => 0.5);
  assert.equal(t.pitch, 1);
  assert.equal(t.rate, 1);
});

test("chooseVoice: 남성 목소리가 없으면 여성 목소리를 낮춰 쓴다", () => {
  const t = chooseVoice([heami], { sex: "male", age: 45 }, () => 0.5);
  assert.equal(t.voice, heami);
  assert.ok(t.pitch <= 0.65, String(t.pitch));
  const f = chooseVoice([heami], { sex: "female", age: 45 }, () => 0.5);
  assert.equal(f.pitch, 1);
});

test("chooseVoice: 노인은 조금 낮고 느리게, 정보가 없으면 기본", () => {
  const old = chooseVoice([heami], { sex: "female", age: 78 }, () => 0.5);
  assert.ok(old.pitch < 1 && old.rate < 1);
  const none = chooseVoice([heami], null, () => 0.5);
  assert.deepEqual([none.voice, none.pitch, none.rate], [heami, 1, 1]);
  assert.equal(chooseVoice([], { sex: "male" }), null);
});

import { pickNeuralVoice, neuralSpeed, NEURAL_VOICES } from "../docs/neuralVoice.js";

test("고품질 목소리: 성별에 맞는 5개 중 하나, 노인은 느리게", () => {
  assert.equal(pickNeuralVoice({ sex: "male" }, () => 0), "M1");
  assert.equal(pickNeuralVoice({ sex: "male" }, () => 0.99), "M5");
  assert.equal(pickNeuralVoice({ sex: "female" }, () => 0.5), "F3");
  assert.ok([...NEURAL_VOICES.female, ...NEURAL_VOICES.male].includes(pickNeuralVoice(null)));
  assert.equal(neuralSpeed({ age: 40 }, () => 0.5), 1.05);
  assert.equal(neuralSpeed({ age: 78 }, () => 0.5), 0.92);
});

// ---- 말로만 면담(손 안 쓰기, 2026-12-11) — 가짜 음성 인식으로 자동 보내기·다시 듣기·입력창 누르면 멈춤을 본다 ----
import { mock } from "node:test";
import { initVoice as initVoice2, AUTO_SEND_MS } from "../docs/voice.js";

function fakeEnv() {
  const recs = [];
  class FakeRec {
    constructor() { recs.push(this); this.started = false; }
    start() { this.started = true; }
    stop() { this.started = false; this.onend?.(); }
    say(text) { this.onresult?.({ results: [[{ transcript: text }]] }); }
  }
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  globalThis.window = { SpeechRecognition: FakeRec };
  globalThis.navigator ??= {};
  const el = () => { const t = new EventTarget(); t.classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; t.setAttribute = () => {}; return t; };
  const input = el(); input.value = ""; input.focus = () => {};
  const toggle = el(); toggle.checked = false;
  return { recs, input, toggle, mic: el(), wrap: el() };
}

test("말로만 면담: 조용해지면 자동으로 보내고, 환자 답 뒤 다시 듣는다", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const env = fakeEnv();
    const sent = [];
    const v = initVoice2({ input: env.input, micButton: env.mic, handsToggle: env.toggle, handsWrap: env.wrap, onAutoSend: (t) => { sent.push(t); env.input.value = ""; v.stop(); }, onStatus: () => {} });
    env.toggle.checked = true;
    env.toggle.dispatchEvent(new Event("change"));
    assert.equal(env.recs.length, 1, "켜는 순간 듣기 시작");
    env.recs[0].say("언제부터 아프셨어요?");
    mock.timers.tick(AUTO_SEND_MS - 100);
    assert.deepEqual(sent, [], "아직 말하는 중일 수 있다");
    mock.timers.tick(200);
    assert.deepEqual(sent, ["언제부터 아프셨어요?"]);
    v.listenIfHandsFree();
    assert.equal(env.recs.length, 2, "환자 답 뒤 다시 듣는다");
    // 보내기 전에 입력창을 누르면 보내지 않는다(잘못 받아 적은 말을 고치게)
    env.recs[1].say("복부 압통이");
    env.input.dispatchEvent(new Event("pointerdown"));
    mock.timers.tick(AUTO_SEND_MS * 2);
    assert.equal(sent.length, 1);
    assert.equal(env.input.value, "복부 압통이");
  } finally {
    mock.timers.reset();
  }
});

test("말로만 면담을 끄면 예전처럼 입력창에만 넣고 보내지 않는다", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const env = fakeEnv();
    const sent = [];
    const v = initVoice2({ input: env.input, micButton: env.mic, handsToggle: env.toggle, handsWrap: env.wrap, onAutoSend: (t) => sent.push(t), onStatus: () => {} });
    env.mic.dispatchEvent(new Event("click"));
    env.recs[0].say("어디가 불편하세요?");
    mock.timers.tick(AUTO_SEND_MS * 3);
    assert.deepEqual(sent, []);
    assert.equal(env.input.value, "어디가 불편하세요?");
    v.listenIfHandsFree();
    assert.equal(env.recs.length, 1, "꺼져 있으면 다시 듣지 않는다");
  } finally {
    mock.timers.reset();
  }
});

// ---- 무료 음성 개선(2026-12-11): 문장 단위로 바로 읽기, 진찰 말 받아쓰기 교정, 말로만 면담이면 환자 목소리도 켜기 ----
test("speechChunks: 문장 끝 부호 뒤에서 자르고, 짧은 조각은 붙이고, 소수점은 자르지 않는다", () => {
  assert.deepEqual(speechChunks("네. 어제 저녁부터 배가 아파요. 열은 37.8도까지 났어요! 토는 안 했고요?"), ["네. 어제 저녁부터 배가 아파요.", "열은 37.8도까지 났어요!", "토는 안 했고요?"]);
  assert.deepEqual(speechChunks("아파요"), ["아파요"]);
  assert.deepEqual(speechChunks(""), []);
});

test("fixMedTerms: 갈라 적힌 진찰·검사 말을 붙이고, 일반 말은 그대로 둔다", () => {
  assert.equal(fixMedTerms("롬 버그 검사와 딕스 홀 파이크 하겠습니다"), "롬버그 검사와 딕스-홀파이크 하겠습니다");
  assert.equal(fixMedTerms("반발 통 있는지 보고 청 진하겠습니다"), "반발통 있는지 보고 청진하겠습니다");
  assert.equal(fixMedTerms("심 전도랑 씨티 찍고 엠알아이도"), "심전도랑 CT 찍고 MRI도");
  assert.equal(fixMedTerms("생년 월일 말씀해 주세요"), "생년월일 말씀해 주세요");
  for (const t of ["혈압 통제가 잘 되세요?", "시티에 사세요?", "시진 씨 맞으세요?", "오늘 진료 보겠습니다"]) assert.equal(fixMedTerms(t), t);
});

function fakeSynth() {
  const spoken = [];
  const ko = { name: "Google 한국의", lang: "ko-KR", voiceURI: "Google 한국의" };
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  const synth = Object.assign(new EventTarget(), { getVoices: () => [ko], speak: (u) => spoken.push(u), cancel: () => {} });
  globalThis.window.speechSynthesis = synth;
  return spoken;
}

test("기기 목소리: 문장마다 따로 읽고, 마지막 문장이 끝나야 다 읽은 것으로 본다", async () => {
  const env = fakeEnv();
  const spoken = fakeSynth();
  const tts = env.toggle; // 읽어 주기 칸
  tts.checked = true;
  globalThis.localStorage.setItem("cpx.iv.tts", "1");
  const v = initVoice2({ input: env.input, micButton: env.mic, ttsToggle: tts, ttsWrap: env.wrap, onStatus: () => {} });
  let done = false;
  v.speak("(배를 움켜쥐며) 어제부터 아파요. 오른쪽 아래가 제일 아파요.").then(() => (done = true));
  assert.deepEqual(spoken.map((u) => u.text), ["어제부터 아파요.", "오른쪽 아래가 제일 아파요."]);
  spoken[0].onend?.();
  await new Promise((r) => setImmediate(r));
  assert.equal(done, false, "첫 문장만 끝났다");
  spoken[1].onend();
  await new Promise((r) => setImmediate(r));
  assert.equal(done, true);
});

test("말로만 면담을 켜면 꺼져 있던 환자 목소리도 함께 켠다", () => {
  const env = fakeEnv();
  fakeSynth();
  const tts = Object.assign(new EventTarget(), { checked: false });
  const hands = env.toggle;
  initVoice2({ input: env.input, micButton: env.mic, ttsToggle: tts, ttsWrap: env.wrap, handsToggle: hands, handsWrap: env.wrap, onAutoSend: () => {}, onStatus: () => {} });
  hands.checked = true;
  hands.dispatchEvent(new Event("change"));
  assert.equal(tts.checked, true);
  assert.equal(globalThis.localStorage.getItem("cpx.iv.tts"), "1");
});

// ---- 실기기 제약 대응(2026-12-11): 안드로이드 중복 결과, 브라우저가 스스로 끝낸 듣기, onend 안 오는 크롬, 아이폰 첫 말 ----
test("joinResults: 앞 결과를 다시 품은 결과(안드로이드)는 바꿔 쓰고, 이어지는 결과는 붙인다", () => {
  const R = (...xs) => xs.map((t) => [{ transcript: t }]);
  assert.equal(joinResults(R("안녕하세요", " 저는 의사입니다")), "안녕하세요 저는 의사입니다");
  assert.equal(joinResults(R("안녕하세요", "안녕하세요 저는 의사", "안녕하세요 저는 의사입니다")), "안녕하세요 저는 의사입니다");
  assert.equal(joinResults([]), "");
});

test("말로만 면담: 브라우저가 말 끝에서 듣기를 스스로 끝내면 바로 보낸다, 입력창을 눌렀거나 오류면 안 보낸다", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const env = fakeEnv();
    const sent = [];
    const v = initVoice2({ input: env.input, micButton: env.mic, handsToggle: env.toggle, handsWrap: env.wrap, onAutoSend: (t) => { sent.push(t); env.input.value = ""; }, onStatus: () => {} });
    env.toggle.checked = true;
    env.toggle.dispatchEvent(new Event("change"));
    env.recs[0].say("어디가 불편하세요?");
    env.recs[0].onend(); // 안드로이드: 1.8초 전에 스스로 끝남
    assert.deepEqual(sent, ["어디가 불편하세요?"]);
    v.listenIfHandsFree();
    env.recs[1].say("언제부터");
    env.recs[1].onerror({ error: "network" });
    env.recs[1].onend();
    assert.equal(sent.length, 1, "오류가 나면 보내지 않는다");
    env.input.value = "";
    v.listenIfHandsFree();
    const r = env.recs.at(-1);
    r.say("복부 압통");
    env.input.dispatchEvent(new Event("pointerdown")); // 고치려고 누름 → stop → onend
    assert.equal(sent.length, 1, "입력창을 누르면 보내지 않는다");
    assert.equal(env.input.value, "복부 압통");
  } finally {
    mock.timers.reset();
  }
});

test("기기 목소리: onend 가 끝내 오지 않아도 예상 시간 뒤 다 읽은 것으로 본다(읽는 중이면 더 기다림)", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const env = fakeEnv();
    fakeSynth();
    const synth = globalThis.window.speechSynthesis;
    synth.speaking = true;
    const tts = Object.assign(new EventTarget(), { checked: true });
    globalThis.localStorage.setItem("cpx.iv.tts", "1");
    const v = initVoice2({ input: env.input, micButton: env.mic, ttsToggle: tts, ttsWrap: env.wrap, onStatus: () => {} });
    let done = false;
    v.speak("네 맞아요.").then(() => (done = true));
    mock.timers.tick(20000);
    await Promise.resolve();
    assert.equal(done, false, "아직 읽는 중");
    synth.speaking = false;
    mock.timers.tick(2000);
    await Promise.resolve();
    assert.equal(done, true);
  } finally {
    mock.timers.reset();
  }
});

test("아이폰 대비: 환자 목소리를 켜는 순간 소리 없는 말을 한 번 넣는다", () => {
  const env = fakeEnv();
  const spoken = fakeSynth();
  globalThis.navigator.userActivation = { isActive: true };
  const tts = Object.assign(new EventTarget(), { checked: false });
  initVoice2({ input: env.input, micButton: env.mic, ttsToggle: tts, ttsWrap: env.wrap, onStatus: () => {} });
  tts.checked = true;
  tts.dispatchEvent(new Event("change"));
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].volume, 0);
  delete globalThis.navigator.userActivation;
});
