// 기록마다 "내 메모"(2026-12-14) — 학생이 면담을 마치고 다음에 기억할 것·헷갈린 점을 적어 둔다.
// 기록 문서(records/{id})의 myMemo 한 칸에 저장해 폰·PC 어디서나 보인다. 규칙(firestore.rules)은 본인이 이 칸만 고치게 연다.
// AI 총평(note)·친구 연습 관찰자 메모와는 다른 칸이다. 화면을 모르는 부분은 test/myMemo.test.mjs 가 본다.
import { escapeHtml as esc } from "./markdown.js";

export const MEMO_MAX = 1000;

/** 저장할 값 — 앞뒤 공백을 떼고 길이를 자른다. */
export function cleanMemo(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").trim().slice(0, MEMO_MAX);
}

/**
 * 메모 칸 HTML. id 가 없으면(아직 저장 전) 칸은 보이되 저장 단추를 막는다.
 * fold — 메모가 비어 있으면 "내 메모 쓰기" 한 줄로 접어 둔다. 폰 기록 상세에서 빈 칸이 채점 결과 위를
 * 크게 차지했다(2026-12-18 재점검). 누르면 펼친다(bindMemo).
 */
export function memoBoxHtml(text = "", { id = "", fold = false } = {}) {
  const ready = !!id;
  const folded = fold && !String(text || "").trim();
  return (
    `<div class="my-memo${folded ? " is-folded" : ""}" data-memo-id="${esc(id)}">` +
    (folded ? `<button type="button" class="btn ghost small my-memo-open" data-memo-open aria-expanded="false">✎ 내 메모 쓰기</button>` : "") +
    `<label class="my-memo-label" for="myMemo-${esc(id || "new")}">내 메모</label>` +
    `<textarea id="myMemo-${esc(id || "new")}" rows="2" maxlength="${MEMO_MAX}" ` +
    `placeholder="다음 면담 때 기억할 것, 헷갈린 점을 적어 두세요. 기록과 놓친 항목 카드에 함께 보입니다.">${esc(text || "")}</textarea>` +
    `<div class="my-memo-row"><button type="button" class="btn small" data-memo-save${ready ? "" : " disabled"}>메모 저장</button>` +
    `<span class="hint" data-memo-status>${ready ? "" : "기록을 저장하는 중…"}</span></div>` +
    `</div>`
  );
}

/** 결과 창에서 기록이 저장된 뒤 칸에 id 를 달고 저장 단추를 연다. */
export function activateMemoBox(root, id) {
  const box = root && root.querySelector(".my-memo");
  if (!box || !id) return;
  box.dataset.memoId = id;
  box.querySelector("[data-memo-save]")?.removeAttribute("disabled");
  const st = box.querySelector("[data-memo-status]");
  if (st) st.textContent = "";
}

/**
 * root 안의 메모 칸 저장 단추를 잇는다(한 번만). save(id, text) 는 Promise — 실패하면 던진다.
 * onSaved(id, text) 는 저장 뒤 화면에 들고 있는 기록 값을 맞출 때 쓴다.
 */
export function bindMemo(root, save, onSaved) {
  if (!root || root.dataset.memoBound) return;
  root.dataset.memoBound = "1";
  root.addEventListener("click", async (e) => {
    const open = e.target.closest("[data-memo-open]");
    if (open && root.contains(open)) {
      const box = open.closest(".my-memo");
      box?.classList.remove("is-folded");
      open.setAttribute("aria-expanded", "true");
      box?.querySelector("textarea")?.focus();
      return;
    }
    const btn = e.target.closest("[data-memo-save]");
    if (!btn || !root.contains(btn)) return;
    const box = btn.closest(".my-memo");
    const id = box?.dataset.memoId;
    if (!id) return;
    const st = box.querySelector("[data-memo-status]");
    const text = cleanMemo(box.querySelector("textarea")?.value);
    btn.disabled = true;
    if (st) st.textContent = "저장하는 중…";
    try {
      await save(id, text);
      if (st) st.textContent = text ? "저장했어요" : "메모를 비웠어요";
      onSaved && onSaved(id, text);
    } catch (err) {
      console.warn("메모 저장 실패", err);
      if (st) st.textContent = "저장하지 못했어요. 잠시 후 다시 눌러 주세요.";
    } finally {
      btn.disabled = false;
    }
  });
  // 고치기 시작하면 "저장했어요"를 지워 저장 전인지 알 수 있게 한다.
  root.addEventListener("input", (e) => {
    const box = e.target.closest && e.target.closest(".my-memo");
    const st = box && box.querySelector("[data-memo-status]");
    if (st && box.dataset.memoId) st.textContent = "저장 전";
  });
}
