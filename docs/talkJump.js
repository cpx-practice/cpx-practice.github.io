// "내가 한 말" 인용 단추(data-turn)를 누르면 대화의 그 줄(data-line, evalView talkHtml)로 스크롤하고 잠깐 빛나게 한다.
// 결과 창(interview.js)과 기록 상세(app.js)가 함께 쓴다.

/** root 안에서 turn 번째 대화 줄을 찾아 보여 준다. 접힌 <details> 안이면 펼친다. 찾으면 true. */
export function showTurn(root, turn) {
  if (!root) return false;
  const el = root.querySelector(`[data-line="${Number(turn)}"]`);
  if (!el) return false;
  const det = el.closest("details");
  if (det && !det.open) det.open = true;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  el.classList.remove("hit");
  void el.offsetWidth; // 같은 줄을 다시 눌러도 빛나게
  el.classList.add("hit");
  clearTimeout(el._hitTimer);
  el._hitTimer = setTimeout(() => el.classList.remove("hit"), 2600);
  return true;
}
