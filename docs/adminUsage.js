// 관리자 화면의 AI 면담 사용량(오늘·날짜별)과 충전금(OpenRouter) 스위치.
// app.js 가 기록·제보·계정 관리까지 한 파일에 1,700줄을 넘겨 고칠 때마다 영향 범위가 넓어서 떼어 냈다(2026-11-30 점검).
import { escapeHtml } from "./markdown.js";

/**
 * @param {object} deps
 * @param {(id:string)=>HTMLElement} deps.$  문서 요소 찾기
 * @param {{currentUser:any}} deps.auth       Firebase 인증(관리자 토큰을 얻는다)
 * @param {string} deps.endpoint              면담 워커 주소
 * @param {()=>Array} deps.getUsers           계정 목록(uid → 이메일·닉네임 표시용)
 * @param {(msg:string)=>void} deps.flash     관리자 화면 위쪽 "저장됨" 알림
 */
export function initAdminUsage({ $, auth, endpoint: INTERVIEW_ENDPOINT, getUsers, flash }) {
  // ---------- 관리자: AI 면담 사용량 (오늘) ----------
  // 워커가 면담마다 모아 둔 사용량(/interview/ai/usage, 관리자 전용)과 한도(/interview/ai/status)를 보여 준다.
  // 뉴런은 Cloudflare 가 최근 24시간 합계로 막으므로 그 기준이다. 면담 목록은 오늘(UTC) 것이다.
  // 한도는 Cloudflare 뉴런 단위다. 토큰 수는 집계를 넣은 뒤의 면담부터 있다(없으면 "-").
  const nf = (n) => (typeof n === "number" ? n.toLocaleString("ko-KR") : "-");

  // 최근 24시간 시간대별 뉴런 막대 — Cloudflare 무료 한도가 직전 24시간 합계로 막히므로 어느 시간대가 몫을 차지하는지 본다.
  function windowBarsHtml(win) {
    if (!win || !Array.isArray(win.hours) || !win.hours.length) return "";
    const max = Math.max(1, ...win.hours.map((h) => h.neurons));
    const kst = (iso) => new Date(Date.parse(iso + ":00:00Z") + 9 * 3600000).getUTCHours();
    const bars = win.hours
      .map((h) => {
        const hh = kst(h.hour);
        return `<span class="uw-bar" title="${hh}시 ${nf(h.neurons)}"><i style="height:${Math.round((h.neurons / max) * 100)}%"></i><em>${hh % 6 === 0 ? hh : ""}</em></span>`;
      })
      .join("");
    const reopen = win.reopenAt
      ? `새 면담은 ${escapeHtml(new Date(win.reopenAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }))}쯤 Workers AI 로 다시 열립니다 (그 전에는 Gemini).`
      : "지금 Workers AI 로 새 면담을 시작할 수 있습니다.";
    return `<div class="uw"><div class="uw-bars" role="img" aria-label="최근 25시간 시간대별 뉴런">${bars}</div><p class="hint">시간대별 뉴런(한국 시간, 왼쪽이 25시간 전) · ${reopen}</p></div>`;
  }

  // 충전금(OpenRouter) 사용액(달러). 면담 한 번은 센트 아래라 작은 값은 소수 넷째 자리까지 보인다.
  const usd = (v) => {
    const n = Number(v) || 0;
    return `$${n >= 1 ? n.toFixed(2) : n.toFixed(4)}`;
  };
  // 이 면담·이 날이 충전금을 썼을 때만 붙이는 작은 표시 (중간에 충전금으로 넘어간 면담도 금액이 남는다).
  const costTag = (v) => (Number(v) > 0 ? ` <small>(충전금 ${usd(v)})</small>` : "");

  function renderAiUsage(status, usage) {
    const sessions = Array.isArray(usage.sessions) ? usage.sessions : [];
    const cap = status?.capNeurons || 0;
    const used = usage.usedNeurons || 0;
    const pct = cap ? Math.round((used / cap) * 100) : 0;
    const sum = (f) => sessions.reduce((n, s) => n + (typeof s[f] === "number" ? s[f] : 0), 0);
    const withTokens = sessions.filter((s) => typeof s.tokensIn === "number");
    const tin = sum("tokensIn");
    const tout = sum("tokensOut");
    const modelTurns = sum("modelTurns");
    const localTurns = sum("localTurns");
    const paid = sessions.filter((s) => Number(s.costUsd) > 0);
    const cost = sum("costUsd");
    $("aiUsageSummary").innerHTML =
      `뉴런(최근 24시간) <b>${nf(used)}</b> / ${nf(cap)} (${pct}%) · 남은 양 ${nf(Math.max(0, cap - used))}<br>` +
      // Cloudflare 가 한도 비슷한 오류를 내면 워커가 그날 뉴런을 상한으로 고정한다 — 그때의 오류 원문(진짜 하루 한도였는지 판단용).
      (usage.capPin
        ? `<b>Cloudflare 오류로 한도 고정</b> (${escapeHtml(new Date(usage.capPin.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }))}, ` +
          `그때 집계 ${nf(usage.capPin.countedBefore || 0)}) · 오류: <code>${escapeHtml(usage.capPin.detail || "")}</code><br>`
        : "") +
      `면담 ${sessions.length}회 · AI가 답한 ${nf(modelTurns)}턴 · AI 없이 서버가 답한 ${nf(localTurns)}턴 (첫 대사·진찰·퇴실 등, 뉴런 0)<br>` +
      (usage.gemini?.configured
        ? `Gemini 폴백 면담 ${nf(usage.gemini.sessions)}회 · 호출 ${nf(usage.gemini.requests)}회 (뉴런이 모자랄 때만 사용)${usage.gemini.exhausted ? " · <b>오늘 한도 도달</b>" : ""} · 연결 ` +
          (usage.probe ? (usage.probe.ok ? "<b>정상</b>" : `<b>실패</b> (${usage.probe.status} ${escapeHtml(usage.probe.detail || "")})`) : "미확인") +
          "<br>"
        : "") +
      (usage.openrouter?.configured
        ? `충전금(OpenRouter) 사용 <b>${usage.openrouter.enabled ? "켜짐" : "꺼짐"}</b> (위 스위치에서 바꿈) · ` +
          `OpenRouter 폴백 면담 ${nf(usage.openrouter.sessions)}회 (Workers AI·Gemini 가 모두 막혔을 때만)${usage.openrouter.closed ? " · <b>오늘 닫힘(충전금·키 문제)</b>" : ""} · ` +
          (usage.openrouter.probe
            ? usage.openrouter.probe.ok
              ? `잔액 <b>$${Number(usage.openrouter.probe.remaining).toFixed(2)}</b> / 충전 $${Number(usage.openrouter.probe.credits).toFixed(2)}`
              : `연결 <b>실패</b> (${usage.openrouter.probe.status} ${escapeHtml(usage.openrouter.probe.detail || "")})`
            : "연결 미확인") +
          "<br>"
        : "") +
      (paid.length
        ? `오늘 충전금 사용 <b>${usd(cost)}</b> (충전금을 쓴 면담 ${nf(paid.length)}회, 1회 평균 ${usd(cost / paid.length)})<br>`
        : "") +
      (withTokens.length
        ? `토큰 <b>${nf(tin + tout)}</b> (입력 ${nf(tin)} + 출력 ${nf(tout)}) — 토큰 집계가 있는 면담 ${withTokens.length}/${sessions.length}회 기준`
        : "토큰: 아직 집계된 면담이 없습니다(이 기능을 넣은 뒤의 면담부터 기록됩니다)");
    const winEl = $("aiUsageWindow");
    if (winEl) winEl.innerHTML = windowBarsHtml(usage.window);
    // 사용자 이름: 계정 목록(getUsers())에서 uid 로 찾는다. 사용자 기록을 넣기 전 면담은 uid 가 없다.
    const who = (uid) => {
      if (!uid) return "(기록 없음)";
      const u = getUsers().find((r) => r.uid === uid);
      return u ? u.email || u.nickname || uid.slice(0, 6) : `${uid.slice(0, 6)}…`;
    };
    const byUser = new Map();
    for (const s of sessions) {
      const k = s.uid || "";
      const a = byUser.get(k) || { n: 0, tin: 0, tout: 0, neurons: 0, gem: 0 };
      a.n += 1;
      a.tin += s.tokensIn || 0;
      a.tout += s.tokensOut || 0;
      a.neurons += s.neurons || 0;
      if (s.backend === "gemini") a.gem += 1;
      byUser.set(k, a);
    }
    const ubody = $("aiUsageUserBody");
    ubody.innerHTML = "";
    $("aiUsageUserTable").classList.toggle("hidden", sessions.length === 0);
    for (const [uid, a] of [...byUser.entries()].sort((x, y) => y[1].n - x[1].n)) {
      const tr = document.createElement("tr");
      tr.innerHTML =
        `<td>${escapeHtml(who(uid))}</td><td class="num">${nf(a.n)}</td><td class="num">${nf(a.tin)}</td>` +
        `<td class="num">${nf(a.tout)}</td><td class="num">${nf(a.neurons)}</td><td class="num">${nf(a.gem)}</td>`;
      ubody.appendChild(tr);
    }
    const body = $("aiUsageBody");
    body.innerHTML = "";
    $("aiUsageTable").classList.toggle("hidden", sessions.length === 0);
    for (const s of [...sessions].reverse()) {
      const when = s.startedAt
        ? new Date(s.startedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
        : "-";
      const tr = document.createElement("tr");
      tr.innerHTML =
        `<td>${escapeHtml(when)}</td><td>${escapeHtml(who(s.uid))}</td><td>${escapeHtml(s.topic || "-")}${s.backend === "gemini" ? " <small>(Gemini)</small>" : ""}${costTag(s.costUsd)}</td>` +
        `<td class="num">${nf(s.tokensIn)}</td><td class="num">${nf(s.tokensOut)}</td>` +
        `<td class="num">${nf(s.neurons)}</td><td class="num">${nf(s.modelTurns)} / ${nf(s.localTurns)}</td>`;
      body.appendChild(tr);
    }
  }

  async function loadAiUsage() {
    const summary = $("aiUsageSummary");
    summary.textContent = "불러오는 중…";
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const post = (path, headers) => fetch(INTERVIEW_ENDPOINT + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: path.endsWith("/usage") ? '{"probe":true}' : "{}" });
      const [st, us] = await Promise.all([post("/interview/ai/status"), post("/interview/ai/usage", { Authorization: `Bearer ${token}` })]);
      if (!us.ok) throw new Error(`HTTP ${us.status}`);
      const usage = await us.json();
      renderAiUsage(await st.json().catch(() => ({})), usage);
      showOrSwitch(usage.openrouter);
      loadAiDaily(token);
    } catch (err) {
      summary.textContent = `사용량을 불러오지 못했습니다 (${err.message || err}).`;
      $("aiUsageTable").classList.add("hidden");
    }
  }
  $("btnAiUsageRefresh").addEventListener("click", loadAiUsage);

  // ---- 날짜별 사용량 (워커가 매일 남기는 요약, usageDaily.js) ----
  const DOW = ["일", "월", "화", "수", "목", "금", "토"];
  function dayLabel(day) {
    const d = new Date(day + "T00:00:00Z");
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} (${DOW[d.getUTCDay()]})`;
  }
  function usageWho(uid) {
    if (!uid) return "(기록 없음)";
    const u = getUsers().find((r) => r.uid === uid);
    return u ? u.email || u.nickname || uid.slice(0, 6) : `${uid.slice(0, 6)}…`;
  }
  let aiDailySelected = "";
  async function aiPost(path, body) {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(INTERVIEW_ENDPOINT + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  async function loadAiDaily() {
    const body = $("aiDailyBody");
    try {
      const { today, history } = await aiPost("/interview/ai/usage/history");
      const rows = Array.isArray(history) ? history : [];
      $("aiDailyEmpty").classList.toggle("hidden", rows.length > 0);
      $("aiDailyTable").classList.toggle("hidden", rows.length === 0);
      const max = Math.max(1, ...rows.map((r) => r.sessions || 0));
      body.innerHTML = rows
        .map(
          (r) =>
            `<tr class="daily-row${r.day === aiDailySelected ? " sel" : ""}" data-day="${escapeHtml(r.day)}" tabindex="0">` +
            `<td>${escapeHtml(dayLabel(r.day))}${r.day === today ? " <small>오늘</small>" : ""}</td>` +
            `<td class="num"><span class="mini-bar" style="--w:${Math.round(((r.sessions || 0) / max) * 100)}%"></span>${nf(r.sessions || 0)}</td>` +
            `<td class="num">${nf(r.neurons || 0)}</td><td class="num">${nf((r.tokensIn || 0) + (r.tokensOut || 0))}</td>` +
            `<td class="num">${nf(r.gemini || 0)}</td><td class="num">${nf(r.openrouter || 0)}${Number(r.costUsd) > 0 ? ` <small>${usd(r.costUsd)}</small>` : ""}</td><td class="num">${nf(r.users || 0)}</td></tr>`
        )
        .join("");
    } catch (err) {
      $("aiDailyEmpty").textContent = `날짜별 사용량을 불러오지 못했습니다 (${err.message || err}).`;
      $("aiDailyEmpty").classList.remove("hidden");
    }
  }
  async function showAiDay(day) {
    aiDailySelected = day;
    document.querySelectorAll("#aiDailyBody .daily-row").forEach((tr) => tr.classList.toggle("sel", tr.dataset.day === day));
    const box = $("aiDayDetail");
    box.classList.remove("hidden");
    box.innerHTML = `<p class="hint">${escapeHtml(dayLabel(day))} 불러오는 중…</p>`;
    try {
      const { summary: s, sessions } = await aiPost("/interview/ai/usage/day", { day });
      const users = Object.entries(s.users || {}).sort((a, b) => b[1].sessions - a[1].sessions);
      const topics = Object.entries(s.topics || {}).sort((a, b) => b[1] - a[1]);
      const list = Array.isArray(sessions) ? sessions : [];
      box.innerHTML =
        `<div class="day-detail-head"><h3 class="sub-h">${escapeHtml(dayLabel(day))} 세부</h3>` +
        `<button type="button" class="btn ghost small" data-day-close>닫기</button></div>` +
        `<p class="hint">면담 ${nf(s.sessions)}회 · AI가 답한 ${nf(s.modelTurns)}턴 · 서버가 답한 ${nf(s.localTurns)}턴 · 뉴런 ${nf(s.neurons)} · ` +
        `토큰 ${nf(s.tokensIn + s.tokensOut)} (입력 ${nf(s.tokensIn)} + 출력 ${nf(s.tokensOut)}) · Gemini ${nf(s.gemini)}회 · 충전금 ${nf(s.openrouter)}회${Number(s.costUsd) > 0 ? ` · 충전금 사용 <b>${usd(s.costUsd)}</b>` : ""}</p>` +
        (users.length
          ? `<h4 class="day-h">계정별</h4><div class="table-scroll"><table><thead><tr><th>사용자</th><th class="num">면담</th><th class="num">입력 토큰</th>` +
            `<th class="num">출력 토큰</th><th class="num">뉴런</th><th class="num">Gemini</th><th class="num">충전금</th></tr></thead><tbody>` +
            users
              .map(
                ([uid, a]) =>
                  `<tr><td>${escapeHtml(usageWho(uid))}</td><td class="num">${nf(a.sessions)}</td><td class="num">${nf(a.tokensIn)}</td>` +
                  `<td class="num">${nf(a.tokensOut)}</td><td class="num">${nf(a.neurons)}</td><td class="num">${nf(a.gemini)}</td><td class="num">${nf(a.openrouter)}${Number(a.costUsd) > 0 ? ` <small>${usd(a.costUsd)}</small>` : ""}</td></tr>`
              )
              .join("") +
            `</tbody></table></div>`
          : `<p class="hint">이날은 면담이 없었습니다.</p>`) +
        (topics.length ? `<h4 class="day-h">주제별</h4><p class="hint">${topics.map(([t, n]) => `${escapeHtml(t)} ${nf(n)}`).join(" · ")}</p>` : "") +
        (list.length
          ? `<h4 class="day-h">면담 목록</h4><div class="table-scroll"><table><thead><tr><th>시각(한국)</th><th>사용자</th><th>주제</th>` +
            `<th class="num">입력 토큰</th><th class="num">출력 토큰</th><th class="num">뉴런</th><th class="num">AI / 서버 턴</th></tr></thead><tbody>` +
            [...list]
              .reverse()
              .map((x) => {
                const when = x.startedAt
                  ? new Date(x.startedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
                  : "-";
                const via = x.backend === "gemini" ? " <small>(Gemini)</small>" : x.backend === "openrouter" ? " <small>(충전금)</small>" : "";
                return (
                  `<tr><td>${escapeHtml(when)}</td><td>${escapeHtml(usageWho(x.uid))}</td><td>${escapeHtml(x.topic || "-")}${via}${costTag(x.costUsd)}</td>` +
                  `<td class="num">${nf(x.tokensIn)}</td><td class="num">${nf(x.tokensOut)}</td><td class="num">${nf(x.neurons)}</td>` +
                  `<td class="num">${nf(x.modelTurns)} / ${nf(x.localTurns)}</td></tr>`
                );
              })
              .join("") +
            `</tbody></table></div>`
          : s.sessions
            ? `<p class="hint">이날은 면담 1건씩의 목록이 남아 있지 않습니다. 위 합계와 계정별·주제별 사용량만 있습니다.</p>`
            : "");
    } catch (err) {
      box.innerHTML = `<p class="hint">불러오지 못했습니다 (${escapeHtml(err.message || String(err))}).</p>`;
    }
  }
  $("aiDailyBody").addEventListener("click", (e) => {
    const tr = e.target.closest(".daily-row");
    if (tr) showAiDay(tr.dataset.day);
  });
  $("aiDailyBody").addEventListener("keydown", (e) => {
    const tr = e.target.closest(".daily-row");
    if (tr && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      showAiDay(tr.dataset.day);
    }
  });
  $("aiDayDetail").addEventListener("click", (e) => {
    if (!e.target.closest("[data-day-close]")) return;
    aiDailySelected = "";
    $("aiDayDetail").classList.add("hidden");
    document.querySelectorAll("#aiDailyBody .daily-row").forEach((tr) => tr.classList.remove("sel"));
  });
  // 충전금(OpenRouter) 사용 스위치 — 관리자 화면 맨 위 스위치 칸. 상태는 사용량을 불러올 때 맞춘다(showOrSwitch).
  $("setOpenRouter").addEventListener("change", async (e) => {
    const sw = e.target;
    const turnOn = sw.checked;
    if (turnOn && !confirm("Workers AI·Gemini 무료 한도가 모두 찼을 때 OpenRouter 충전금으로 면담을 이어갑니다. 켤까요?")) {
      sw.checked = false;
      return;
    }
    sw.disabled = true;
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(INTERVIEW_ENDPOINT + "/interview/ai/usage", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ setOpenRouter: turnOn }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      flash(turnOn ? "충전금 사용을 켰습니다" : "충전금 사용을 껐습니다");
    } catch (err) {
      sw.checked = !turnOn;
      alert(`바꾸지 못했습니다 (${err.message || err}).`);
    }
    sw.disabled = false;
    loadAiUsage();
  });

  // 사용량 응답으로 충전금 스위치의 상태와 잔액 줄을 맞춘다. 키가 없으면 켤 수 없게 막는다.
  function showOrSwitch(or) {
    const sw = $("setOpenRouter");
    const st = $("orSwitchStatus");
    if (!sw || !st) return;
    if (!or || !or.configured) {
      sw.checked = false;
      sw.disabled = true;
      st.textContent = "OpenRouter 키가 등록되지 않아 켤 수 없습니다.";
      return;
    }
    sw.checked = !!or.enabled;
    sw.disabled = false;
    const bal = or.probe
      ? or.probe.ok
        ? `잔액 $${Number(or.probe.remaining).toFixed(2)}`
        : `연결 실패 (${or.probe.status})`
      : "잔액 확인 안 됨";
    st.textContent = `오늘 충전금 면담 ${or.sessions || 0}회 · ${bal}${or.closed ? " · 오늘 닫힘(충전금·키 문제)" : ""}`;
  }

  return { loadAiUsage };
}
