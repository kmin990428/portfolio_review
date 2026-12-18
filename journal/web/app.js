// 롱숏 복기 대시보드 (순수 JavaScript, 외부 라이브러리 없음)
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const S = { page: "portfolio", meta: null, day: null, filter: "all", range: 0, kospi: false, onlyEmpty: false, onlyTodo: false, open: new Set(), stats: null };
const SIDE = { L: "롱", S: "숏" };
const WD = ["일", "월", "화", "수", "목", "금", "토"];

// ---------------------------------------------------------------- 숫자 표시
const krw = (n) => {
  if (n == null || isNaN(n)) return "-";
  const a = Math.abs(n), s = n < 0 ? "-" : "";
  if (a >= 1e8) return s + (a / 1e8).toFixed(2) + "억";
  if (a >= 1e4) return s + Math.round(a / 1e4).toLocaleString() + "만";
  return s + Math.round(a).toLocaleString();
};
const sKrw = (n) => (n > 0 ? "+" : "") + krw(n);
const pct = (v, d = 2, sign = true) => (v == null || isNaN(v) ? "-" : (sign && v > 0 ? "+" : "") + v.toFixed(d) + "%");
const cls = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
const num = (n) => (n == null ? "-" : Math.round(n).toLocaleString());
const wd = (d) => WD[new Date(d + "T00:00:00").getDay()];
const md = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8)}일`;

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const isNoted = (t) => !!(t.category || t.techniques || (t.thought || "").trim());

// ---------------------------------------------------------------- 라우팅: #/페이지?date=YYYY-MM-DD
function parseHash() {
  const m = location.hash.match(/^#\/(\w+)(?:\?date=([\d-]+))?/);
  return { page: m ? m[1] : "portfolio", date: m && m[2] };
}
function nav(page, date) {
  const h = `#/${page}` + (date && page !== "stats" ? `?date=${date}` : "");
  if (location.hash !== h) location.hash = h; else route();
}
async function route() {
  const { page, date } = parseHash();
  S.page = ["portfolio", "annotate", "review", "stats"].includes(page) ? page : "portfolio";
  $$(".tabs a").forEach((a) => {
    a.classList.toggle("on", a.dataset.page === S.page);
    a.href = `#/${a.dataset.page}` + (S.day && a.dataset.page !== "stats" ? `?date=${S.day.date}` : "");
  });
  $$(".page").forEach((p) => p.classList.toggle("hidden", p.id !== "page-" + S.page));
  $("#datenav").style.visibility = S.page === "stats" ? "hidden" : "visible";
  if (S.page === "stats") return loadStats();
  const want = date || S.day?.date || defaultDate();
  if (!S.day || S.day.date !== want) await loadDay(want);
  render();
}
const defaultDate = () => S.meta.trade_dates.at(-1) || S.meta.dates.at(-1);

async function loadDay(date) {
  S.day = await api("/api/day?date=" + date);
  S.open.clear();
  if (S.day.date !== date) history.replaceState(null, "", `#/${S.page}?date=${S.day.date}`);
  $$(".tabs a").forEach((a) => (a.href = `#/${a.dataset.page}` + (a.dataset.page !== "stats" ? `?date=${S.day.date}` : "")));
  $("#date").value = S.day.date;
  $("#prev").disabled = !S.day.prev; $("#next").disabled = !S.day.next;
}
function render() {
  if (S.page === "portfolio") { renderKPIs(); drawChart(); renderPortfolio(); }
  if (S.page === "annotate") renderAnnotate();
  if (S.page === "review") renderReview();
}

// ---------------------------------------------------------------- 시작
async function init() {
  S.meta = await api("/api/meta");
  fillTechList();
  const di = $("#date");
  di.min = S.meta.dates[0]; di.max = S.meta.dates.at(-1);
  di.addEventListener("change", () => di.value && nav(S.page, di.value));
  $("#prev").onclick = () => S.day?.prev && nav(S.page, S.day.prev);
  $("#next").onclick = () => S.day?.next && nav(S.page, S.day.next);
  $("#latest").onclick = () => nav(S.page, S.page === "portfolio" ? S.meta.dates.at(-1) : defaultDate());
  $$("#pf-filter button").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; seg("#pf-filter", b); renderPortfolio(); }));
  $("#kospi-tg").onclick = (e) => { S.kospi = !S.kospi; e.currentTarget.classList.toggle("on", S.kospi); $("#leg-k").classList.toggle("hidden", !S.kospi); drawChart(); };
  $$("#range button").forEach((b) => (b.onclick = () => { S.range = +b.dataset.r; seg("#range", b); drawChart(); }));
  $("#only-empty").onchange = (e) => { S.onlyEmpty = e.target.checked; renderTrades(); };
  $("#only-todo").onchange = (e) => { S.onlyTodo = e.target.checked; renderDayList(); };
  $("#memo").addEventListener("input", debounce(saveMemo, 700));
  $("#next-todo").onclick = nextTodo;
  $("#dr-close").onclick = () => $("#drawer").classList.add("hidden");
  const chart = $("#chart");
  chart.addEventListener("mousemove", chartHover);
  chart.addEventListener("mouseleave", () => $("#tip").classList.add("hidden"));
  chart.addEventListener("click", (e) => { const p = chartPoint(e); if (p) nav("portfolio", p.d); });
  window.addEventListener("resize", debounce(() => { if (S.page === "portfolio") drawChart(); if (S.page === "stats" && S.stats) drawRolling(); }, 150));
  window.addEventListener("hashchange", route);
  document.addEventListener("keydown", (e) => {
    if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === "ArrowLeft") $("#prev").click();
    if (e.key === "ArrowRight") $("#next").click();
    if (e.key === "Escape") $("#drawer").classList.add("hidden");
  });
  if (S.meta.warnings.length) console.warn("데이터 확인 필요:", S.meta.warnings);
  await route();
}
const seg = (sel, b) => $$(sel + " button").forEach((x) => x.classList.toggle("on", x === b));

// ================================================================ 1. 포트폴리오
function renderKPIs() {
  const p = S.day.perf;
  const k = (l, v, s = "", c = "", x = "") => `<div class="kpi ${x}"><div class="l">${l}</div><div class="v ${c}">${v}</div><div class="s">${s}</div></div>`;
  if (!p) { $("#kpis").innerHTML = k("성과", "-", "이 날짜의 성과 데이터가 없습니다"); return; }
  const ex = p.ret_cum - p.kospi_cum;
  const nL = S.day.holdings.filter((h) => h.side === "L").length, nS = S.day.holdings.length - nL;
  $("#kpis").innerHTML =
    k(`NAV · ${md(S.day.date)}(${wd(S.day.date)})`, krw(p.nav), "누적손익 " + sKrw(p.pnl_cum), "", "main") +
    k("일간 수익률", pct(p.ret_d), "", cls(p.ret_d)) +
    k("누적 수익률", pct(p.ret_cum), `KOSPI ${pct(p.kospi_cum)} · 초과 <b class="${cls(ex)}">${pct(ex)}</b>`, cls(p.ret_cum)) +
    k("Long", pct(p.long, 2, false), `${nL}종목`) +
    k("Short", pct(p.short, 2, false), `${nS}종목`) +
    k("Gross", pct(p.gross, 1, false), "Net " + pct(p.net));
}

function chartData() {
  const P = S.meta.perf;
  return S.range ? P.slice(-S.range) : P;
}
function drawChart() {
  const svg = $("#chart"), P = chartData();
  const W = svg.clientWidth || 1000, H = svg.clientHeight || 440, pl = 52, pr = 70, pt = 18, pb = 30;
  if (!P.length) { svg.innerHTML = ""; return; }
  // 범위 안에서 0% 기준으로 다시 맞추지 않고 원래 누적수익률 그대로 표시
  const vals = P.flatMap((p) => (S.kospi ? [p.r, p.k] : [p.r]));
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const step = niceStep((hi - lo) / 6);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const x = (i) => pl + (i / Math.max(1, P.length - 1)) * (W - pl - pr);
  const y = (v) => pt + (1 - (v - lo) / (hi - lo || 1)) * (H - pt - pb);
  const path = (k) => P.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + "," + y(p[k]).toFixed(1)).join("");
  let g = `<defs><linearGradient id="gf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d1352b" stop-opacity=".16"/><stop offset="1" stop-color="#d1352b" stop-opacity="0"/></linearGradient></defs>`;
  for (let v = lo; v <= hi + 1e-9; v += step) {
    g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${Math.abs(v) < 1e-9 ? "#c9c6bd" : "#eeece6"}"/>`;
    g += `<text x="${pl - 8}" y="${y(v) + 4}" font-size="12" fill="#99a2ab" text-anchor="end">${+v.toFixed(1)}%</text>`;
  }
  let lastM = "";
  P.forEach((p, i) => {
    const m = p.d.slice(0, 7);
    if (m !== lastM) { lastM = m; g += `<line x1="${x(i)}" x2="${x(i)}" y1="${H - pb}" y2="${H - pb + 5}" stroke="#c9c6bd"/><text x="${x(i) + 3}" y="${H - 8}" font-size="12" fill="#99a2ab">${+m.slice(5)}월</text>`; }
  });
  g += `<path d="${path("r")}L${x(P.length - 1)},${y(lo)}L${x(0)},${y(lo)}Z" fill="url(#gf)"/>`;
  if (S.kospi) g += `<path d="${path("k")}" fill="none" stroke="#b9bfc6" stroke-width="1.6"/>`;
  g += `<path d="${path("r")}" fill="none" stroke="#d1352b" stroke-width="2.6" stroke-linejoin="round"/>`;
  const noted = new Set(S.meta.noted);
  P.forEach((p, i) => noted.has(p.d) && (g += `<circle cx="${x(i)}" cy="${pt - 6}" r="3.5" fill="#b45309"/>`));
  // 끝 값 라벨
  const L = P.at(-1);
  g += `<text x="${W - pr + 8}" y="${y(L.r) + 4}" font-size="13" font-weight="700" fill="#d1352b">${pct(L.r)}</text>`;
  if (S.kospi) g += `<text x="${W - pr + 8}" y="${y(L.k) + 4}" font-size="12" fill="#99a2ab">${pct(L.k)}</text>`;
  // 선택한 날짜
  const si = P.findIndex((p) => p.d === S.day?.date);
  if (si >= 0) {
    g += `<line x1="${x(si)}" x2="${x(si)}" y1="${pt}" y2="${H - pb}" stroke="#191c20" stroke-dasharray="3 3"/>`;
    g += `<circle cx="${x(si)}" cy="${y(P[si].r)}" r="5" fill="#fff" stroke="#d1352b" stroke-width="2.5"/>`;
  }
  g += `<line id="hx" x1="0" x2="0" y1="${pt}" y2="${H - pb}" stroke="#99a2ab" visibility="hidden"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = g;
  svg._m = { pl, pr, W, H, n: P.length, x, y };
}
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) || 10 * p;
}
function chartPoint(e) {
  const svg = $("#chart"), m = svg._m; if (!m) return null;
  const r = svg.getBoundingClientRect();
  const px = ((e.clientX - r.left) / r.width) * m.W;
  const i = Math.round(((px - m.pl) / (m.W - m.pl - m.pr)) * (m.n - 1));
  const P = chartData();
  return P[Math.max(0, Math.min(m.n - 1, i))] && Object.assign({ i: Math.max(0, Math.min(m.n - 1, i)) }, P[Math.max(0, Math.min(m.n - 1, i))]);
}
function chartHover(e) {
  const p = chartPoint(e), svg = $("#chart"), m = svg._m, tip = $("#tip");
  if (!p) return;
  const hx = $("#hx"); hx.setAttribute("x1", m.x(p.i)); hx.setAttribute("x2", m.x(p.i)); hx.setAttribute("visibility", "visible");
  const ex = p.r - p.k;
  tip.innerHTML = `<div class="d">${p.d} (${wd(p.d)})</div>내 계좌 <b class="${p.r >= 0 ? "" : ""}">${pct(p.r)}</b><br><span class="k">KOSPI ${pct(p.k)} · 초과 ${pct(ex)}</span><br><span class="k">Long ${p.l.toFixed(1)}% · Short ${p.s.toFixed(1)}%</span>`;
  const r = svg.getBoundingClientRect(), sx = (m.x(p.i) / m.W) * r.width;
  tip.style.left = Math.min(r.width - 230, sx + 14) + "px";
  tip.style.top = ((m.y(p.r) / m.H) * r.height - 30) + "px";
  tip.classList.remove("hidden");
}

function renderPortfolio() {
  const d = S.day;
  let rows = d.holdings;
  if (S.filter === "L" || S.filter === "S") rows = rows.filter((h) => h.side === S.filter);
  if (S.filter === "chg") rows = rows.filter((h) => h.change);
  const maxW = Math.max(0.01, ...d.holdings.map((h) => h.nav_pct || 0));
  const trow = (h) => `<tr class="click" data-name="${esc(h.name)}">
      <td class="l"><span class="nm">${esc(h.name)}</span><span class="sec">${esc(h.sector || "")}</span>
        ${h.change ? `<span class="chg ${h.change}">${h.change}</span>` : ""}
        ${h.techniques.slice(0, 2).map((t) => `<span class="tagmini">${esc(t)}</span>`).join("")}</td>
      <td>${h.nav_pct == null ? "-" : h.nav_pct.toFixed(2) + "%"}<span class="bar"><i style="width:${Math.min(100, ((h.nav_pct || 0) / maxW) * 100)}%;background:${h.side === "L" ? "var(--long)" : "var(--short)"}"></i></span></td>
      <td>${h.weight == null ? "-" : h.weight.toFixed(2) + "%"}</td>
      <td>${num(h.qty)}</td><td>${num(h.avg)}</td><td>${num(h.mark)}</td>
      <td class="${cls(h.ret)}">${pct(h.ret)}</td><td class="${cls(h.pnl)}">${sKrw(h.pnl)}</td>
      <td class="l sec">${h.opened.slice(5)}</td></tr>`;
  const group = (side) => {
    const g = rows.filter((h) => h.side === side).sort((a, b) => (b.nav_pct || 0) - (a.nav_pct || 0));
    if (!g.length) return "";
    const w = g.reduce((s, h) => s + (h.nav_pct || 0), 0), pnl = g.reduce((s, h) => s + h.pnl, 0);
    return `<tr class="grp"><td class="l"><span class="side ${side}">${SIDE[side]}</span> ${g.length}종목</td><td>${w.toFixed(2)}%</td><td colspan="5"></td><td class="${cls(pnl)}">${sKrw(pnl)}</td><td></td></tr>` + g.map(trow).join("");
  };
  const body = group("L") + group("S");
  $("#pf").innerHTML = body
    ? `<table><thead><tr><th>종목</th><th>NAV 비중</th><th title="매매 때 정한 목표 비중">목표</th><th>수량</th><th>평단</th><th>평가가</th><th>수익률</th><th>평가손익</th><th class="l">진입</th></tr></thead><tbody>${body}</tbody></table>`
    : `<div class="empty">해당하는 포지션이 없습니다</div>`;
  $$("#pf tr.click").forEach((tr) => (tr.onclick = () => openStock(tr.dataset.name)));
  $("#pf-sub").textContent = `${d.date} 장 마감 기준 · ${d.holdings.length}종목` + (d.trades.length ? ` · 이날 매매 ${d.trades.length}건` : "");
  const closed = d.closed.length ? `이날 청산: ${d.closed.map((c) => `${c.name}(${SIDE[c.side]})`).join(", ")}. ` : "";
  $("#pf-foot").innerHTML = closed + (d.actual
    ? "평가가·비중은 증권사 잔고 파일 값입니다."
    : "평가가는 그날까지의 마지막 체결가로 추정한 값입니다(일별 종가 파일이 없음). 수량·평단은 매매내역으로 정확히 재구성됩니다.");
}

// ================================================================ 2. 매매 각주
function renderAnnotate() {
  const d = S.day, p = d.perf;
  $("#an-title").textContent = `${md(d.date)} (${wd(d.date)}) 매매 각주`;
  $("#an-kpi").innerHTML = p ? `일간 <b class="${cls(p.ret_d)}">${pct(p.ret_d)}</b> · 누적 ${pct(p.ret_cum)}` : "";
  $("#memo").value = d.memo || ""; $("#memo-saved").textContent = "";
  renderDayList(); renderTrades();
}

function renderDayList() {
  const C = S.meta.day_counts;
  let ds = [...S.meta.trade_dates].reverse();
  if (S.onlyTodo) ds = ds.filter((d) => C[d][1] < C[d][0] || d === S.day.date);
  let lastM = "", h = "";
  for (const d of ds) {
    const m = d.slice(0, 7);
    if (m !== lastM) { lastM = m; h += `<div class="dl-month">${m.slice(0, 4)}년 ${+m.slice(5)}월</div>`; }
    const [n, k, memo] = C[d];
    h += `<div class="dl ${d === S.day.date ? "on" : ""}" data-d="${d}"><span>${+d.slice(8)}일 (${wd(d)})</span>
      <span class="prog" title="각주 ${k}/${n}"><i style="width:${(k / n) * 100}%"></i></span>${memo ? `<span class="m" title="메모 있음">●</span>` : ""}<span class="n">${k}/${n}</span></div>`;
  }
  $("#daylist").innerHTML = h || `<div class="empty">모두 작성했어요</div>`;
  $$("#daylist .dl").forEach((el) => (el.onclick = () => nav("annotate", el.dataset.d)));
  $("#daylist .dl.on")?.scrollIntoView({ block: "nearest" });
}

function refreshCounts() {
  const d = S.day, n = d.trades.length, k = d.trades.filter(isNoted).length, memo = (d.memo || "").trim() ? 1 : 0;
  if (n || memo) S.meta.day_counts[d.date] = [n, k, memo];
  const has = k || memo, i = S.meta.noted.indexOf(d.date);
  if (has && i < 0) S.meta.noted.push(d.date), S.meta.noted.sort();
  if (!has && i >= 0) S.meta.noted.splice(i, 1);
  $("#tr-sub").textContent = n ? `${n}건 · 각주 ${k}건` : "";
  const el = $(`#daylist .dl[data-d="${d.date}"]`);
  if (el) { $(".prog i", el).style.width = (n ? (k / n) * 100 : 0) + "%"; $(".n", el).textContent = `${k}/${n}`; }
}

function renderTrades() {
  const d = S.day;
  let list = d.trades;
  if (S.onlyEmpty) list = list.filter((t) => !isNoted(t));
  refreshCounts();
  if (!d.trades.length) { $("#trades").innerHTML = `<div class="empty">이 날은 매매가 없습니다. 위 메모에 관찰만 남겨도 좋아요.</div>`; return; }
  $("#trades").innerHTML = list.map(tradeCard).join("") || `<div class="empty">모든 매매에 각주를 달았습니다 👍</div>`;
  list.forEach(bindCard);
}

function nextTodo() {
  const t = S.day.trades.find((t) => !isNoted(t) && !S.open.has(t.id)) || S.day.trades.find((t) => !isNoted(t));
  if (t) {
    S.open.add(t.id);
    if (S.onlyEmpty || !$("#t" + t.id)) renderTrades(); else { const el = $("#t" + t.id); el.outerHTML = tradeCard(t); bindCard(t); }
    const el = $("#t" + t.id); el.scrollIntoView({ behavior: "smooth", block: "center" }); $("textarea", el)?.focus({ preventScroll: true });
    return;
  }
  const C = S.meta.day_counts, ds = S.meta.trade_dates;
  const later = ds.filter((d) => d > S.day.date && C[d][1] < C[d][0]);
  const earlier = ds.filter((d) => d < S.day.date && C[d][1] < C[d][0]).reverse();
  const go = later[0] || earlier[0];
  if (go) nav("annotate", go); else alert("모든 매매에 각주를 달았습니다!");
}

function tradeCard(t) {
  const open = S.open.has(t.id);
  const sum = isNoted(t)
    ? [t.category ? S.meta.categories[t.category] : "", t.techniques ? "🏷 " + t.techniques.split(",").join(", ") : "", (t.thought || "").trim()].filter(Boolean).join("  ·  ")
    : "";
  return `<div class="tr ${isNoted(t) ? "done" : ""}" id="t${t.id}">
    <div class="tr-h" data-toggle="${t.id}">
      <span class="time">${esc(t.time.slice(0, 5))}</span>
      <span class="side ${t.side}">${SIDE[t.side]}</span>
      <span class="nm">${esc(t.name)}</span>
      <span class="act">${esc(t.action)}</span>
      <span class="q">${num(t.qty)}주 @ ${num(t.price)} · 목표 ${t.weight.toFixed(2)}%</span>
      <span class="rz ${cls(t.realized)}">${t.realized ? sKrw(t.realized) : ""}</span>
    </div>
    ${!open && sum ? `<div class="tr-sum">${esc(sum.length > 180 ? sum.slice(0, 180) + "…" : sum)}</div>` : ""}
    ${open ? editor(t) : ""}
  </div>`;
}

function editor(t) {
  const techs = (t.techniques || "").split(",").filter(Boolean);
  const sugg = S.meta.techniques.filter((x) => !techs.includes(x)).slice(0, 8);
  const cats = Object.entries(S.meta.categories).filter(([k]) => k);
  const what = t.side === "L" ? (/매도/.test(t.action) ? "팔았는지" : "샀는지") : (/신규숏|숏증가/.test(t.action) ? "숏을 잡았는지" : "숏을 줄였는지");
  return `<div class="tr-ed">
    <div class="row"><label>전략</label><div class="cats">${cats.map(([k, v]) => `<button data-cat="${k}" class="${t.category === k ? "on" : ""}">${v}</button>`).join("")}</div></div>
    <div class="row"><label>기술명</label><div class="chips">${techs.map((x) => `<span class="chip">${esc(x)}<button data-rm="${esc(x)}" title="삭제">×</button></span>`).join("")}
      <input list="tech-list" placeholder="예: 눌림목, 실적 서프라이즈, 페어 숏… (Enter)"></div></div>
    ${sugg.length ? `<div class="sugg">${sugg.map((x) => `<button data-add="${esc(x)}">+ ${esc(x)}</button>`).join("")}</div>` : ""}
    <div class="row"><label>생각</label><textarea rows="3" placeholder="어떤 생각으로 ${what}…">${esc(t.thought)}</textarea></div>
    <div class="ed-foot"><a data-stock="${esc(t.name)}">이 종목 전체 매매 보기${t.ep_open ? ` (${t.ep_open.slice(5)} 진입한 판)` : ""}</a><span class="st"></span></div>
  </div>`;
}

function bindCard(t) {
  const el = $("#t" + t.id);
  $(".tr-h", el).onclick = () => {
    S.open.has(t.id) ? S.open.delete(t.id) : S.open.add(t.id);
    el.outerHTML = tradeCard(t); bindCard(t);
  };
  if (!S.open.has(t.id)) return;
  const st = $(".st", el);
  const save = async () => {
    st.textContent = "저장 중…";
    try {
      const r = await api("/api/annotate", { trade_id: t.id, category: t.category, techniques: t.techniques, thought: t.thought });
      S.meta.techniques = r.techniques; fillTechList();
      st.textContent = "저장됨 " + r.saved_at.slice(11, 16);
      $("#t" + t.id)?.classList.toggle("done", isNoted(t));
      refreshCounts();
    } catch (e) { st.textContent = "저장 실패: " + e.message; }
  };
  const saveLater = debounce(save, 600);
  const rerender = (focus) => { $("#t" + t.id).outerHTML = tradeCard(t); bindCard(t); save(); if (focus) $("#t" + t.id + " .chips input")?.focus(); };
  $$("[data-cat]", el).forEach((b) => (b.onclick = () => { t.category = t.category === b.dataset.cat ? "" : b.dataset.cat; rerender(); }));
  const addTech = (x) => {
    x = x.trim().replace(/,/g, " "); if (!x) return;
    const arr = (t.techniques || "").split(",").filter(Boolean);
    if (!arr.includes(x)) arr.push(x);
    t.techniques = arr.join(","); rerender(true);
  };
  $$("[data-rm]", el).forEach((b) => (b.onclick = () => { t.techniques = t.techniques.split(",").filter((x) => x !== b.dataset.rm).join(","); rerender(); }));
  $$("[data-add]", el).forEach((b) => (b.onclick = () => addTech(b.dataset.add)));
  const inp = $(".chips input", el);
  inp.addEventListener("keydown", (e) => {
    if (e.isComposing) return; // 한글 조합 중 Enter 무시
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTech(inp.value); }
    if (e.key === "Backspace" && !inp.value && t.techniques) { const a = t.techniques.split(","); a.pop(); t.techniques = a.join(","); rerender(true); }
  });
  inp.addEventListener("change", () => S.meta.techniques.includes(inp.value) && addTech(inp.value));
  $("textarea", el).addEventListener("input", (e) => { t.thought = e.target.value; st.textContent = "…"; saveLater(); });
  $("[data-stock]", el).onclick = () => openStock(t.name);
}

function fillTechList() {
  $("#tech-list").innerHTML = S.meta.techniques.map((x) => `<option value="${esc(x)}">`).join("");
}

async function saveMemo() {
  try {
    const r = await api("/api/memo", { date: S.day.date, memo: $("#memo").value });
    S.day.memo = $("#memo").value;
    $("#memo-saved").textContent = "저장됨 " + r.saved_at.slice(11, 16);
    refreshCounts(); renderDayList();
  } catch (e) { $("#memo-saved").textContent = "저장 실패"; }
}

// ================================================================ 3. 그날의 복기 (읽기 전용)
function renderReview() {
  const d = S.day, p = d.perf;
  const list = [...S.meta.noted].reverse();
  let lastM = "", h = "";
  for (const x of list) {
    const m = x.slice(0, 7);
    if (m !== lastM) { lastM = m; h += `<div class="dl-month">${m.slice(0, 4)}년 ${+m.slice(5)}월</div>`; }
    const c = S.meta.day_counts[x] || [0, 0, 0];
    h += `<div class="dl ${x === d.date ? "on" : ""}" data-d="${x}"><span>${+x.slice(8)}일 (${wd(x)})</span><span class="n">각주 ${c[1]}${c[2] ? " · 메모" : ""}</span></div>`;
  }
  $("#reviewlist").innerHTML = h || `<div class="empty" style="padding:16px 8px">아직 복기를 쓴 날이 없어요.<br>'매매 각주'에서 시작하세요.</div>`;
  $$("#reviewlist .dl").forEach((el) => (el.onclick = () => nav("review", el.dataset.d)));

  const noted = d.trades.filter(isNoted), rest = d.trades.filter((t) => !isNoted(t));
  // 같은 종목·방향끼리 묶기
  const groups = [];
  const gi = {};
  for (const t of noted) {
    const k = t.name + "|" + t.side;
    if (!(k in gi)) { gi[k] = groups.length; groups.push({ name: t.name, side: t.side, trades: [] }); }
    groups[gi[k]].trades.push(t);
  }
  const realizedDay = d.trades.reduce((s, t) => s + (t.realized || 0), 0);
  let a = `<h1>${d.date.slice(0, 4)}년 ${md(d.date)} (${wd(d.date)}) 복기</h1>
    <div class="meta">${p ? `<span>NAV <b>${krw(p.nav)}</b></span><span>일간 <b class="${cls(p.ret_d)}">${pct(p.ret_d)}</b></span>
      <span>누적 <b class="${cls(p.ret_cum)}">${pct(p.ret_cum)}</b> (KOSPI ${pct(p.kospi_cum)})</span><span>Long ${p.long.toFixed(1)}% · Short ${p.short.toFixed(1)}% · Net ${pct(p.net)}</span>` : ""}
      <span>매매 ${d.trades.length}건${realizedDay ? ` · 확정손익 <b class="${cls(realizedDay)}">${sKrw(realizedDay)}</b>` : ""}</span></div>`;
  a += (d.memo || "").trim() ? `<div class="memo">${esc(d.memo.trim())}</div>` : "";
  if (groups.length) {
    a += `<h3>각주 단 매매 <small>${noted.length}건 · ${groups.length}종목</small></h3>`;
    for (const g of groups) {
      const rz = g.trades.reduce((s, t) => s + (t.realized || 0), 0);
      const cats = [...new Set(g.trades.map((t) => t.category).filter(Boolean))];
      const techs = [...new Set(g.trades.flatMap((t) => (t.techniques || "").split(",").filter(Boolean)))];
      a += `<div class="rv ${g.side}"><div class="rv-h"><span class="side ${g.side}">${SIDE[g.side]}</span><a class="nm" data-stock="${esc(g.name)}" href="javascript:void 0">${esc(g.name)}</a>
          ${rz ? `<span class="r ${cls(rz)}">${sKrw(rz)}</span>` : ""}</div>
        ${g.trades.map((t) => `<div class="rv-line">${esc(t.time.slice(0, 5))} ${esc(t.action)} ${num(t.qty)}주 @ ${num(t.price)} → 목표 ${t.weight.toFixed(2)}%${t.realized ? ` · <span class="${cls(t.realized)}">${sKrw(t.realized)}</span>` : ""}</div>`).join("")}
        ${cats.length || techs.length ? `<div class="rv-tags">${cats.map((c) => `<span class="t c">${esc(S.meta.categories[c])}</span>`).join("")}${techs.map((x) => `<span class="t">${esc(x)}</span>`).join("")}</div>` : ""}
        ${g.trades.filter((t) => (t.thought || "").trim()).map((t) => `<div class="rv-th">${g.trades.length > 1 ? `<span class="sec" style="margin:0 6px 0 0">${esc(t.action)}</span>` : ""}${esc(t.thought.trim())}</div>`).join("")}
      </div>`;
    }
  } else {
    a += `<div class="empty">이 날은 아직 각주가 없습니다.</div>`;
  }
  if (rest.length) {
    a += `<details class="rv-rest"><summary>각주 없는 매매 ${rest.length}건</summary>
      ${rest.map((t) => `<div class="rv-line">${esc(t.time.slice(0, 5))} <span class="side ${t.side}">${SIDE[t.side]}</span> ${esc(t.name)} ${esc(t.action)} ${num(t.qty)}주 @ ${num(t.price)}${t.realized ? ` · <span class="${cls(t.realized)}">${sKrw(t.realized)}</span>` : ""}</div>`).join("")}</details>`;
  }
  a += `<div class="actions"><a class="btn" href="#/annotate?date=${d.date}">✏️ 이 날 각주 쓰기/고치기</a><a class="btn" href="#/portfolio?date=${d.date}">이 날 포트폴리오</a></div>`;
  $("#review").innerHTML = a;
  $$("#review [data-stock]").forEach((x) => (x.onclick = () => openStock(x.dataset.stock)));
}

// ================================================================ 종목 서랍
async function openStock(name) {
  const s = await api("/api/stock?name=" + encodeURIComponent(name));
  $("#dr-title").innerHTML = `${esc(s.name)} <span class="sec">${esc(s.sector || "")}</span>`;
  const byEp = {};
  s.trades.forEach((t) => (byEp[t.ep] ||= []).push(t));
  $("#dr-body").innerHTML = `<p class="foot" style="margin-top:0">한 판씩 묶어 최신순으로 보여줍니다. 날짜를 누르면 그날의 복기로 이동합니다.</p>` + [...s.episodes].reverse().map((e) => `
    <div class="ep">
      <div class="ep-h"><span class="side ${e.side}">${SIDE[e.side]}</span>
        <b>${e.open.slice(5)} → ${e.close ? e.close.slice(5) : "보유 중"}</b>
        <span class="sec">${e.n}건 · 최대 목표비중 ${e.max_w.toFixed(2)}%</span>
        ${e.category ? `<span class="tagmini">${esc(S.meta.categories[e.category])}</span>` : ""}
        ${e.techniques.map((x) => `<span class="tagmini">${esc(x)}</span>`).join("")}
        <span class="r ${cls(e.realized)}">${e.close ? (e.realized > 0 ? "성공 " : "실패 ") : "확정 "}${sKrw(e.realized)}</span></div>
      <table><thead><tr><th class="l">날짜</th><th class="l">구분</th><th>수량</th><th>체결가</th><th>목표</th><th>확정손익</th><th class="l">각주</th></tr></thead><tbody>
      ${(byEp[e.id] || []).map((t) => `<tr><td class="l"><a href="#/review?date=${t.date}">${t.date.slice(5)}</a> <span class="sec">${t.time.slice(0, 5)}</span></td>
        <td class="l">${esc(t.action)}</td><td>${num(t.qty)}</td><td>${num(t.price)}</td><td>${t.weight.toFixed(2)}%</td>
        <td class="${cls(t.realized)}">${t.realized ? sKrw(t.realized) : ""}</td>
        <td class="th-note">${esc([t.techniques && "🏷 " + t.techniques.split(",").join(", "), t.thought].filter(Boolean).join(" · "))}</td></tr>`).join("")}
      </tbody></table></div>`).join("");
  $$("#dr-body a[href^='#']").forEach((a) => a.addEventListener("click", () => $("#drawer").classList.add("hidden")));
  $("#drawer").classList.remove("hidden");
}

// ================================================================ 4. 통계
async function loadStats() {
  S.stats = await api("/api/stats");
  const st = S.stats;
  $$(".rn").forEach((x) => (x.textContent = st.recent_n));
  $("#groups").innerHTML = st.groups.map((g) => g.n ? `<div class="g">
      <h3>${g.label} <span class="sec">마감 ${g.n}판</span></h3>
      <div class="big">${g.hit.toFixed(1)}%</div>
      <div class="cmp">최근 ${g.recent_n}판 <b class="${g.base_hit != null && g.recent_hit < g.base_hit ? "down" : "up"}">${g.recent_hit.toFixed(0)}%</b>
        ${g.base_hit != null ? `<span class="sec">(이전 ${g.base_hit.toFixed(0)}%)</span>` : ""}</div>
      <div class="meta">확정손익 <b class="${cls(g.total)}">${sKrw(g.total)}</b> · 한 판 평균 ${sKrw(g.avg)} · 손익비 ${g.payoff ? g.payoff.toFixed(2) : "-"}</div>
      ${g.warn.map((w) => `<span class="warn">⚠ ${esc(w)}</span>`).join("")}
    </div>` : `<div class="g"><h3>${g.label}</h3><div class="empty">마감한 판 없음</div></div>`).join("");
  const tbl = (rows) => `<table><thead><tr><th class="l">이름</th><th>판</th><th>승률</th><th>최근${st.recent_n}</th><th>손익비</th><th>평균</th><th>합계</th><th class="l"></th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="${r.n < 5 ? "dim" : ""}"><td class="l">${esc(r.label)}</td><td>${r.n}</td><td>${r.hit.toFixed(0)}%</td>
      <td class="${r.base_hit != null && r.recent_hit < r.base_hit ? "down" : ""}">${r.recent_hit.toFixed(0)}%</td>
      <td>${r.payoff ? r.payoff.toFixed(2) : "-"}</td><td class="${cls(r.avg)}">${sKrw(r.avg)}</td><td class="${cls(r.total)}">${sKrw(r.total)}</td>
      <td class="l">${r.warn.map((w) => `<span class="warn">⚠ ${esc(w)}</span>`).join("")}</td></tr>`).join("")}</tbody></table>`;
  $("#by-cat").innerHTML = tbl(st.by_category);
  $("#by-tech").innerHTML = tbl(st.by_technique);
  $("#recent").innerHTML = `<table><thead><tr><th class="l">종목</th><th class="l">기간</th><th>확정손익</th><th>수익률</th><th class="l">태그</th></tr></thead><tbody>
    ${st.recent.map((e) => `<tr class="click" data-name="${esc(e.name)}"><td class="l"><span class="side ${e.side}">${SIDE[e.side]}</span> ${esc(e.name)}</td>
      <td class="l sec">${e.open.slice(5)}→${e.close.slice(5)}</td><td class="${cls(e.realized)}">${sKrw(e.realized)}</td><td class="${cls(e.ret)}">${pct(e.ret, 1)}</td>
      <td class="l">${[e.category && S.meta.categories[e.category], ...e.techniques].filter(Boolean).map((x) => `<span class="tagmini">${esc(x)}</span>`).join("")}</td></tr>`).join("")}</tbody></table>`;
  $$("#recent tr.click").forEach((tr) => (tr.onclick = () => openStock(tr.dataset.name)));
  drawRolling();
}

function drawRolling() {
  const svg = $("#roll"), R = S.stats.rolling;
  const W = svg.clientWidth || 800, H = svg.clientHeight || 220, pl = 40, pr = 12, pt = 12, pb = 24;
  if (!R.length) { svg.innerHTML = ""; return; }
  const x = (i) => pl + (i / Math.max(1, R.length - 1)) * (W - pl - pr);
  const y = (v) => pt + (1 - v / 100) * (H - pt - pb);
  const overall = S.stats.groups[0].hit;
  let g = "";
  [0, 25, 50, 75, 100].forEach((v) => (g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="#eeece6"/><text x="${pl - 8}" y="${y(v) + 4}" font-size="11" fill="#99a2ab" text-anchor="end">${v}%</text>`));
  g += `<line x1="${pl}" x2="${W - pr}" y1="${y(overall)}" y2="${y(overall)}" stroke="#15803d" stroke-dasharray="5 4"/><text x="${W - pr}" y="${y(overall) - 5}" font-size="12" fill="#15803d" text-anchor="end">전체 ${overall.toFixed(0)}%</text>`;
  g += `<path d="${R.map((r, i) => (i ? "L" : "M") + x(i).toFixed(1) + "," + y(r.hit).toFixed(1)).join("")}" fill="none" stroke="#191c20" stroke-width="2"/>`;
  let lastM = "";
  R.forEach((r, i) => { const m = r.date.slice(5, 7); if (m !== lastM) { lastM = m; g += `<text x="${x(i)}" y="${H - 6}" font-size="11" fill="#99a2ab">${+m}월</text>`; } });
  const last = R.at(-1);
  g += `<circle cx="${x(R.length - 1)}" cy="${y(last.hit)}" r="4.5" fill="${last.hit < overall ? "#1f5fcf" : "#d1352b"}"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = g;
}

init().catch((e) => { document.body.insertAdjacentHTML("afterbegin", `<p style="padding:20px;color:#d1352b">불러오기 실패: ${esc(e.message)} — 터미널에서 python tj.py serve 가 실행 중인지 확인하세요.</p>`); });
