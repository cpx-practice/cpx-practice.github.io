// 시간 알림 소리 — 면담·친구 연습 타이머가 끝나기 2분 전(n=1)과 끝날 때(n=2) 짧은 "띵"을 n번 낸다.
// 브라우저가 소리를 막으면(아직 화면을 한 번도 누르지 않았을 때 등) 진동만 한다. 진동이 없는 기기는 조용히 넘어간다.
let ctx = null;
/** 단추를 누른 순간에 부른다 — 아이폰은 누른 순간 밖에서 만든 소리 장치를 멈춘 채로 둬서, 타이머가 울릴 때 처음 만들면 소리가 안 난다. */
export function unlockChime() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    ctx.resume?.();
  } catch {
    /* 소리를 못 쓰는 브라우저 */
  }
}
export function timeChime(n = 1) {
  try {
    navigator.vibrate?.(n === 1 ? 200 : [200, 120, 200]);
  } catch {
    /* 진동 없는 기기 */
  }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    ctx.resume?.();
    for (let i = 0; i < n; i++) {
      const t = ctx.currentTime + i * 0.35;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.32);
    }
  } catch (err) {
    console.warn("시간 알림 소리 실패", err);
  }
}
