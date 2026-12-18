/* FinResolve AI website front end. Plain JavaScript, no build step. */
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
const num = x => Number(x).toLocaleString('en-US');
let META = null, currentCase = null, draftText = '';
const inboxState = { status: '', risk: '', department: '', product: '', q: '', sort: 'priority', page: 1 };

/* The page has no server: FR (engine.js) answers the same routes in the browser. */
async function api(path, opts) { return FR.call(path, opts); }
const post = (path, data) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 2600);
}

/* tooltips for chart marks: any element with data-tip */
const tip = $('#tip');
document.addEventListener('mousemove', e => {
  const m = e.target.closest?.('[data-tip]');
  if (!m) { tip.hidden = true; return; }
  tip.textContent = m.dataset.tip; tip.hidden = false;
  const w = tip.offsetWidth;
  tip.style.left = Math.min(window.innerWidth - w - 8, e.clientX + 12) + 'px';
  tip.style.top = (e.clientY + 14) + 'px';
});

const RISK_ICON = {
  Critical: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 0l5 10H0z" fill="currentColor"/></svg>',
  High: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 0l5 5-5 5-5-5z" fill="currentColor"/></svg>',
  Medium: '<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill="currentColor"/></svg>',
  Low: '<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
};
const riskTag = r => `<span class="risk ${esc(r)}">${RISK_ICON[r] || ''}${esc(r)}</span>`;
const statusTag = s => `<span class="status ${s === 'Needs review' ? 'review' : s === 'Reviewed' ? 'done' : 'auto'}">${esc(s)}</span>`;
const options = (list, sel, first) => (first != null ? `<option value="">${esc(first)}</option>` : '') +
  list.map(o => `<option${o === sel ? ' selected' : ''}>${esc(o)}</option>`).join('');

/* ---------- charts ---------- */
function hbar(items, { fmt = num, lab = '11rem', dimAfter = null, max = null } = {}) {
  const m = max ?? Math.max(...items.map(i => i.value), 1e-9);
  return `<div class="hbar" style="--lab:${lab}">` + items.map((it, i) =>
    `<div class="r" data-tip="${esc(it.label)}: ${esc(fmt(it.value))}${it.note ? ' (' + esc(it.note) + ')' : ''}">
       <span class="l">${esc(it.label)}</span>
       <span class="t"><span class="b${dimAfter != null && i >= dimAfter ? ' dim' : ''}" style="width:${Math.max(0.5, it.value / m * 82)}%"></span><span class="v">${esc(fmt(it.value))}</span></span>
     </div>`).join('') + '</div>';
}

function lineChart(series, { xs, yMin, yMax, yFmt = v => v, xLabel = '', h = 230 }) {
  const W = 560, L = 44, R = 96, T = 12, B = 36, pw = W - L - R, ph = h - T - B;
  const X = i => L + (xs.length === 1 ? 0 : i / (xs.length - 1) * pw), Y = v => T + (1 - (v - yMin) / (yMax - yMin)) * ph;
  const ticks = [0, 1, 2, 3, 4].map(i => yMin + (yMax - yMin) * i / 4);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${h}" role="img">`;
  ticks.forEach(t => { s += `<line x1="${L}" x2="${L + pw}" y1="${Y(t)}" y2="${Y(t)}" stroke="#e7e7e7"/><text x="${L - 6}" y="${Y(t) + 4}" text-anchor="end">${yFmt(t)}</text>`; });
  s += `<line x1="${L}" x2="${L + pw}" y1="${T + ph}" y2="${T + ph}" stroke="#c2c2c2"/>`;
  xs.forEach((x, i) => { s += `<text x="${X(i)}" y="${T + ph + 16}" text-anchor="middle">${x}</text>`; });
  s += `<text x="${L + pw / 2}" y="${h - 2}" text-anchor="middle">${esc(xLabel)}</text>`;
  const ends = series.map(se => Y(se.values[se.values.length - 1]));
  if (series.length === 2 && Math.abs(ends[0] - ends[1]) < 14) { const up = ends[0] < ends[1] ? 0 : 1; ends[up] -= 7; ends[1 - up] += 7; }
  series.forEach((se, k) => {
    s += `<polyline fill="none" stroke="${se.color}" stroke-width="2" stroke-linejoin="round" points="${se.values.map((v, i) => X(i) + ',' + Y(v)).join(' ')}"/>`;
    se.values.forEach((v, i) => { s += `<circle cx="${X(i)}" cy="${Y(v)}" r="9" fill="transparent" data-tip="${esc(se.name)}, ${esc(xLabel.split(' ')[0] || 'x')} ${xs[i]}: ${yFmt(v)}"/><circle cx="${X(i)}" cy="${Y(v)}" r="3.5" fill="${se.color}" stroke="#fff" stroke-width="1.5" pointer-events="none"/>`; });
    s += `<text class="lbl" x="${L + pw + 8}" y="${ends[k] + 4}">${esc(se.name)}</text>`;
  });
  return s + '</svg>';
}

const BLUES = ['#eef5fe', '#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#1b64be', '#0e3d7e'];
function heatCell(v, max, text, tipText) {
  const t = max ? v / max : 0, i = Math.min(BLUES.length - 1, Math.floor(t * BLUES.length));
  return `<td style="background:${v ? BLUES[i] : '#f6f8f9'};color:${i >= 4 ? '#fff' : '#191919'}" data-tip="${esc(tipText)}">${text}</td>`;
}
const short = p => p.replace('Credit reporting', 'Credit rep.').replace('Debt collection', 'Debt coll.').replace('Money transfers', 'Money tr.').replace('Bank account', 'Bank acct.').replace('Vehicle loan', 'Vehicle').replace('Student loan', 'Student');
const fig = (title, sub, body) => `<section class="panel fig"><h3>${title}</h3><p class="sub">${sub}</p>${body}</section>`;

/* ---------- inbox ---------- */
async function renderInbox() {
  META = await api('/api/meta'); navBadge();
  const c = META.counts, st = inboxState;
  view.innerHTML = `
    <h1>Complaint desk</h1>
    <p class="lede">${num(META.test_rows)} held-out CFPB complaints, triaged by the model, plus anything you enter. Critical cases and low-confidence predictions wait for a person. Your decisions and new complaints are kept in this browser only.</p>
    <div class="tally" role="group" aria-label="Filter by status">
      ${[['', c.total, 'All complaints'], ['Needs review', c.needs_review, 'Need review'], ['Routed automatically', c.auto, 'Routed automatically'], ['Reviewed', c.reviewed, 'Reviewed by staff']]
        .map(([v, n, l]) => `<button data-status="${v}" aria-pressed="${st.status === v}"><strong>${num(n)}</strong><span>${l}</span></button>`).join('')}
    </div>
    <form class="filters" id="filters">
      <div><label for="f-q">Search text, company or ID</label><input id="f-q" type="search" value="${esc(st.q)}" placeholder="for example: escrow"></div>
      <div><label for="f-risk">Priority</label><select id="f-risk">${options(META.risk_levels, st.risk, 'Any')}</select></div>
      <div><label for="f-dept">Department</label><select id="f-dept">${options(META.departments, st.department, 'Any')}</select></div>
      <div><label for="f-prod">Product</label><select id="f-prod">${options(META.labels, st.product, 'Any')}</select></div>
      <div><label for="f-sort">Sort</label><select id="f-sort">
        <option value="priority"${st.sort === 'priority' ? ' selected' : ''}>Priority first</option>
        <option value="confidence"${st.sort === 'confidence' ? ' selected' : ''}>Least confident first</option>
        <option value="newest"${st.sort === 'newest' ? ' selected' : ''}>Newest first</option></select></div>
      <button type="button" class="btn" id="copy-csv">Copy as CSV</button>
    </form>
    <div id="rows"></div>`;
  view.querySelectorAll('.tally button').forEach(b => b.onclick = () => { st.status = b.dataset.status; st.page = 1; renderInbox(); });
  const sync = () => { st.q = $('#f-q').value.trim(); st.risk = $('#f-risk').value; st.department = $('#f-dept').value; st.product = $('#f-prod').value; st.sort = $('#f-sort').value; st.page = 1; loadRows(); };
  $('#filters').onchange = sync; $('#filters').onsubmit = e => { e.preventDefault(); sync(); };
  $('#copy-csv').onclick = async () => {
    const csv = await api('/api/export.csv');
    try { await navigator.clipboard.writeText(csv); toast('Copied ' + num(csv.split('\n').length - 1) + ' rows. Paste into a spreadsheet.'); }
    catch (e) { $('#rows').insertAdjacentHTML('beforebegin', '<div class="panel" style="margin-bottom:.75rem"><label for="csv-out">Copy this CSV text</label><textarea id="csv-out" rows="6" readonly></textarea></div>'); $('#csv-out').value = csv; $('#csv-out').select(); }
  };
  loadRows();
}

async function loadRows() {
  const st = inboxState, qs = new URLSearchParams(Object.entries(st).filter(([, v]) => v !== ''));
  const d = await api('/api/cases?' + qs), box = $('#rows');
  if (!box) return;
  if (!d.total) { box.innerHTML = '<p class="empty">No complaints match these filters. Clear a filter to see more.</p>'; return; }
  box.innerHTML = `<div class="scrollx"><table class="list">
    <thead><tr><th>Complaint</th><th>Priority</th><th>Product</th><th>Confidence</th><th>Department</th><th>Status</th></tr></thead><tbody>
    ${d.rows.map(r => `<tr tabindex="0" data-id="${esc(r.complaint_id)}">
      <td><span class="id">${esc(r.complaint_id)}</span> <span class="muted small">${esc(r.received)}${r.company ? ', ' + esc(r.company) : ''}</span><div class="ex">${esc(r.excerpt)}…</div></td>
      <td>${riskTag(r.final_priority || r.risk_priority)}</td>
      <td>${esc(r.final_product || r.predicted_product)}</td>
      <td class="num"><span class="meter${r.model_confidence < META.confidence_threshold ? ' lowc' : ''}"><i style="width:${r.model_confidence * 100}%"></i></span>${r.model_confidence.toFixed(2)}</td>
      <td>${esc(r.final_department || r.assigned_department)}</td>
      <td>${statusTag(r.status)}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="pager"><span class="muted small">${num(d.total)} complaints, page ${d.page} of ${d.pages}</span>
      <button class="btn" id="prev"${d.page <= 1 ? ' disabled' : ''}>Previous</button><button class="btn" id="next"${d.page >= d.pages ? ' disabled' : ''}>Next</button></div>`;
  box.querySelectorAll('tbody tr').forEach(tr => { const go = () => openCase(tr.dataset.id); tr.onclick = go; tr.onkeydown = e => e.key === 'Enter' && go(); });
  $('#prev').onclick = () => { st.page--; loadRows(); }; $('#next').onclick = () => { st.page++; loadRows(); };
}

/* ---------- case ---------- */
function highlight(text, matches) {
  let html = esc(text);
  if (matches.length) {
    const lvl = Object.fromEntries(matches.map(m => [m.term.toLowerCase(), m.level]));
    const re = new RegExp('(' + matches.map(m => m.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|') + ')', 'gi');
    html = html.replace(re, m => `<mark class="${lvl[m.toLowerCase()] || 'Medium'}" data-tip="${lvl[m.toLowerCase()]} keyword in the risk rubric">${m}</mark>`);
  }
  return html.replace(/\b(X{2,}(?:\/X{2,})*)\b/g, '<span class="redacted">$1</span>');
}

function caseHTML(c, { preview = false } = {}) {
  const d = c.decision, top = c.probabilities[0];
  const hit = c.actual_product ? (c.actual_product === c.predicted_product) : null;
  return `
  <div class="case">
    <article class="letter" aria-label="Complaint text">
      <header><div><strong>Complaint ${esc(c.complaint_id)}</strong>${esc(c.source || 'Not saved')}${c.company ? ', about ' + esc(c.company) : ''}</div>${c.received ? `<div class="stamp">Received<span>${esc(String(c.received).slice(0, 10))}</span></div>` : ''}</header>
      <div class="body">${highlight(c.text, c.risk_matches)}</div>
      <footer>${c.truncated ? `Shortened to the first ${META.max_words} of ${num(c.words_received)} words, as the model reads it. ` : ''}Highlighted words matched the risk rubric. E-mail addresses, phone numbers and long digit strings are masked at intake.</footer>
    </article>

    <div class="slip">
      <div class="flag ${c.human_review_required ? '' : 'ok'}">
        <strong>${d ? 'Reviewed by ' + esc(d.reviewer || 'staff') + ', ' + esc(d.updated_at) : c.human_review_required ? 'A person needs to review this case' : 'No review flags: can be routed automatically'}</strong>
        ${c.human_review_reasons.length ? `<ul>${c.human_review_reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      </div>

      <dl class="panel verdict">
        <div><dt>Product</dt><dd>${esc(c.predicted_product)}<small>confidence ${top.p.toFixed(2)}${hit === null ? '' : hit ? ', matches the CFPB label' : ', CFPB label is ' + esc(c.actual_product)}</small></dd></div>
        <div><dt>Priority</dt><dd>${riskTag(c.risk_priority)}<small>${c.risk_signals.length ? 'keyword: ' + c.risk_signals.map(esc).join(', ') : 'no rubric keyword found'}</small></dd></div>
        <div><dt>Department</dt><dd>${esc(c.assigned_department)}</dd></div>
      </dl>

      <section class="panel"><h3>Summary</h3><p style="margin:0">${esc(c.summary)}</p></section>

      <section class="panel"><h3>Why this product</h3>
        <div class="probs">${c.probabilities.map((p, i) => `<div class="prob${i === 0 ? ' top' : ''}" data-tip="${esc(p.product)}: ${p.p.toFixed(3)}"><span>${esc(p.product)}</span><span class="bar"><i style="width:${p.p * 100}%"></i></span><span class="v">${p.p.toFixed(2)}</span></div>`).join('')}</div>
        <p class="small muted" style="margin:.75rem 0 .375rem">Words in this complaint that pushed hardest towards ${esc(c.predicted_product)}</p>
        <div class="chips">${c.top_terms.map(t => `<span class="chip" data-tip="weight ${t.weight}">${esc(t.term)}</span>`).join('') || '<span class="muted small">None</span>'}</div>
        <p class="small muted" style="margin:.75rem 0 0">Confidence is the raw model probability and is not calibrated. Below ${META.confidence_threshold.toFixed(2)} the case goes to a person.</p>
      </section>

      <section class="panel"><h3>Similar past complaints</h3>
        <ul class="similar">${c.similar_historical_complaints.map(s => `<li><strong>${esc(s.category)}</strong>, ${esc(s.issue)}<br><span class="small muted">${esc(s.company)}, ${esc(s.how_it_was_closed).toLowerCase()}, BM25 score ${s.bm25_score}</span><q>${esc(s.excerpt)}…</q></li>`).join('')}</ul>
      </section>

      <section class="panel"><h3>Investigation checklist for ${esc(c.assigned_department)}</h3>
        <ol class="steps">${c.recommended_investigation_steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
      </section>

      ${preview ? `<section class="panel"><h3>Reply draft</h3><p style="white-space:pre-wrap;margin:0">${esc(c.suggested_customer_response)}</p></section>` : `
      <form class="panel decide stack" id="decide">
        <h3 style="margin:0">Your decision</h3>
        <div class="row">
          <div><label for="d-prod">Product</label><select id="d-prod">${options(META.labels, d?.final_product || c.predicted_product)}</select></div>
          <div><label for="d-pri">Priority</label><select id="d-pri">${options(META.risk_levels, d?.final_priority || c.risk_priority)}</select></div>
          <div><label for="d-dept">Department</label><select id="d-dept">${options(META.departments, d?.final_department || c.assigned_department)}</select></div>
        </div>
        <div><label for="d-reply">Reply draft, edit before sending</label><textarea id="d-reply" rows="8">${esc(d?.reply || c.suggested_customer_response)}</textarea>
          <p class="small muted" style="margin:.25rem 0 0">Written by: ${esc(c.communication_method)}. Nothing is sent from this site.</p></div>
        <div class="row" style="grid-template-columns:1fr 2fr">
          <div><label for="d-who">Your name</label><input id="d-who" type="text" value="${esc(d?.reviewer || localStorage.getItem('reviewer') || '')}"></div>
          <div><label for="d-note">Note</label><input id="d-note" type="text" value="${esc(d?.note || '')}"></div>
        </div>
        <div class="actions"><button class="btn primary">Save decision</button>${d ? '<button type="button" class="btn" id="undo">Reopen case</button>' : ''}<span class="err" id="d-err"></span></div>
      </form>`}
      <p class="small muted">${esc(c.note)}</p>
    </div>
  </div>`;
}

async function renderCase(id) {
  if (!META) META = await api('/api/meta');
  let c;
  try { c = await api('/api/cases/' + encodeURIComponent(id)); }
  catch (e) { view.innerHTML = `<button class="btn quiet back" id="back">Back to inbox</button><p class="empty">${esc(e.message)}. It may have been entered in a different browser.</p>`; $('#back').onclick = closeCase; return; }
  view.innerHTML = `<button class="btn quiet back" id="back">Back to inbox</button>` + caseHTML(c);
  $('#back').onclick = closeCase; window.scrollTo(0, 0);
  $('#decide').onsubmit = async e => {
    e.preventDefault();
    const who = $('#d-who').value.trim();
    if (!who) { $('#d-err').textContent = 'Add your name so the decision is recorded against a person.'; $('#d-who').focus(); return; }
    localStorage.setItem('reviewer', who);
    try {
      await post(`/api/cases/${encodeURIComponent(id)}/decision`, { final_product: $('#d-prod').value, final_priority: $('#d-pri').value, final_department: $('#d-dept').value, reply: $('#d-reply').value, reviewer: who, note: $('#d-note').value });
      toast('Decision saved'); renderCase(id); refreshBadge();
    } catch (err) { $('#d-err').textContent = err.message; }
  };
  const undo = $('#undo');
  if (undo) undo.onclick = async () => { await api(`/api/cases/${encodeURIComponent(id)}/decision`, { method: 'DELETE' }); toast('Case reopened'); renderCase(id); refreshBadge(); };
}

/* ---------- new complaint ---------- */
async function renderNew() {
  if (!META) META = await api('/api/meta');
  view.innerHTML = `
    <h1>Triage a customer complaint</h1>
    <p class="lede">Paste a complaint as the customer wrote it. The model reads the first ${META.max_words} words and returns a product, a priority, a department, similar past cases and a reply draft.</p>
    <div class="compose">
      <label for="txt">Complaint text</label>
      <textarea id="txt" placeholder="I noticed a charge on my checking account that I did not make…">${esc(draftText)}</textarea>
      <p class="small muted" style="margin:.5rem 0 0">Or load a real held-out complaint:</p>
      <div class="samples" id="samples"></div>
      <div class="actions"><button class="btn primary" id="go-save">Triage and add to inbox</button><button class="btn" id="go">Preview without saving</button><span class="err" id="n-err"></span></div>
    </div>
    <div id="result" style="margin-top:1.5rem"></div>`;
  api('/api/samples').then(s => { $('#samples').innerHTML = s.map((x, i) => `<button type="button" data-i="${i}">${esc(x.product)}</button>`).join(''); $('#samples').onclick = e => { const b = e.target.closest('button'); if (b) { $('#txt').value = draftText = s[b.dataset.i].text; $('#txt').focus(); } }; });
  $('#txt').oninput = e => (draftText = e.target.value);
  const run = async save => {
    $('#n-err').textContent = '';
    try {
      const c = await post('/api/triage', { text: $('#txt').value, save });
      if (save) { toast('Added to inbox as ' + c.complaint_id); draftText = ''; openCase(c.complaint_id); return; }
      $('#result').innerHTML = caseHTML(c, { preview: true }); $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { $('#n-err').textContent = e.message === 'Complaint text too short to assess' ? 'Too short to assess. Enter at least five words.' : e.message; }
  };
  $('#go').onclick = () => run(false); $('#go-save').onclick = () => run(true);
}

/* ---------- performance ---------- */
async function renderPerformance() {
  const p = await api('/api/performance'), L = p.live;
  const sub = p.models.filter(m => m.eval_set === 'LLM subset').sort((a, b) => b.accuracy - a.accuracy);
  const full = p.models.filter(m => m.eval_set === 'full test');
  const cmMax = Math.max(...L.confusion.matrix.flat());
  const h = p.lstm_history;
  view.innerHTML = `
    <h1>Model performance</h1>
    <p class="lede">The first block is measured now, by the classifier running in this page, on the ${num(L.n)} held-out complaints. The comparison of all six models comes from the notebook run saved with the project.</p>
    <div class="stack">
    <div class="panel kpis">
      <div><strong>${pct(L.accuracy)}</strong><span>accuracy of the running classifier (TF-IDF + Logistic Regression)</span></div>
      <div><strong>${pct(L.share_confident)}</strong><span>of complaints have confidence of 0.60 or higher</span></div>
      <div><strong>${pct(L.accuracy_confident)}</strong><span>accuracy on those confident cases</span></div>
      <div><strong>${pct(L.accuracy_not_confident)}</strong><span>accuracy below the threshold, so these go to a person</span></div>
    </div>

    <div class="grid g2">
      ${fig('The simplest model is the most accurate', `Accuracy on the same ${sub[0].n} held-out complaints (30 per product), all six models`,
        hbar(sub.map(m => ({ label: m.model.replace(' (8 fixed examples)', '').replace(' (5 BM25 examples)', '').replace(' (k=5)', '').replace('nearest-neighbour ', ''), value: m.accuracy })), { fmt: v => pct(v), lab: '12.5rem', max: 1, dimAfter: 1 }) +
        `<details><summary>Full results table</summary><div class="scrollx"><table class="data"><thead><tr><th>Model</th><th>Set</th><th>n</th><th>Accuracy</th><th>Macro F1</th><th>Train (s)</th><th>ms per complaint</th></tr></thead><tbody>
        ${p.models.map(m => `<tr><td>${esc(m.model)}</td><td>${esc(m.eval_set)}</td><td>${m.n}</td><td>${pct(m.accuracy)}</td><td>${m.macro_f1.toFixed(3)}</td><td>${m.train_time_s ? m.train_time_s.toFixed(1) : 'none'}</td><td>${m.latency_ms_per_complaint.toFixed(1)}</td></tr>`).join('')}</tbody></table></div></details>`)}
      ${fig('The two trained classifiers answer in under a millisecond', 'Milliseconds per complaint in the notebook run (Tesla T4 GPU), full test set and LLM subset',
        hbar([...full, ...p.models.filter(m => m.model.startsWith('LLM'))].map(m => ({ label: m.model.replace(' (8 fixed examples)', '').replace(' (5 BM25 examples)', '').replace(' (k=5)', '').replace('nearest-neighbour ', ''), value: m.latency_ms_per_complaint })).sort((a, b) => a.value - b.value), { fmt: v => v.toFixed(1) + ' ms', lab: '12.5rem' }) +
        `<p class="small muted" style="margin:.75rem 0 0">This site's BM25 search uses an inverted index and returns the same scores in about a millisecond.</p>`)}
    </div>

    <div class="grid g2">
      ${fig('Where the running classifier confuses products', 'Rows are the CFPB label, columns the prediction, counts out of 150 per row',
        `<div class="scrollx"><table class="heat"><thead><tr><th></th>${L.confusion.labels.map(l => `<th>${esc(short(l))}</th>`).join('')}</tr></thead><tbody>
        ${L.confusion.matrix.map((row, i) => `<tr><th class="rowh">${esc(L.confusion.labels[i])}</th>${row.map((v, j) => heatCell(v, cmMax, v || '', `${L.confusion.labels[i]} predicted as ${L.confusion.labels[j]}: ${v}`)).join('')}</tr>`).join('')}</tbody></table></div>`)}
      ${fig('F1 by product and model', 'On the 240-complaint subset. Darker is better.',
        `<div class="scrollx"><table class="heat"><thead><tr><th></th>${p.per_category_f1.products.map(l => `<th>${esc(short(l))}</th>`).join('')}</tr></thead><tbody>
        ${p.per_category_f1.rows.map(r => `<tr><th class="rowh">${esc(r.model.replace(/ \(.*\)/, '').replace('nearest-neighbour vote', 'vote').replace('Logistic Regression', 'LogReg'))}</th>${r.values.map((v, j) => heatCell(v, 1, v.toFixed(2), `${r.model}, ${p.per_category_f1.products[j]}: F1 ${v.toFixed(3)}`)).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="small muted" style="margin:.75rem 0 0">The zero-shot LLM answered Credit reporting for ${p.llm_bias.predicted_credit_reporting} of ${p.llm_bias.n} complaints. Only ${p.llm_bias.actual_credit_reporting} belong there.</p>`)}
    </div>

    <div class="grid g2">
      ${fig('BiLSTM training', `Accuracy by epoch. Validation was still improving at the ${h.length}-epoch limit.`,
        lineChart([{ name: 'Training', color: '#257de0', values: h.map(r => r.train_acc) }, { name: 'Validation', color: '#f47230', values: h.map(r => r.val_acc) }], { xs: h.map(r => r.epoch), yMin: 0, yMax: 1, yFmt: v => Math.round(v * 100) + '%', xLabel: 'Epoch' }))}
      ${fig('BM25 retrieval', `Share of the top-k retrieved complaints with the same product. Mean reciprocal rank at 10 is ${p.retrieval.mrr_at_10.toFixed(3)}.`,
        lineChart([{ name: 'Precision at k', color: '#257de0', values: p.retrieval.precision_at_k }], { xs: p.retrieval.precision_at_k.map((_, i) => i + 1), yMin: 0.5, yMax: 0.7, yFmt: v => v.toFixed(2), xLabel: 'k retrieved complaints' }))}
    </div>

    <div class="grid g3">
      ${fig('Priority given by the keyword rubric', 'Test set', hbar(L.risk, { lab: '5rem' }))}
      ${fig('Department routing', 'Test set', hbar(L.departments, { lab: '11.5rem' }))}
      ${fig('Why cases were flagged for review', `${pct(L.review_rate)} of test complaints were flagged`, hbar(L.review_reasons, { lab: '12rem' }))}
    </div>
    <div class="callout warn"><p><strong>The priority rubric is not validated.</strong> ${p.urgency_sample.labelled} of the ${p.urgency_sample.n} complaints exported for manual urgency labeling have been labeled, so the priority figures describe what the keywords produce, not verified severity. The word “fraud” alone marks a complaint Critical.</p></div>

    <section class="panel"><h3>Most indicative words per product</h3><p class="sub muted small">Largest logistic-regression weights</p>
      <table class="data"><tbody>${p.top_terms.map(t => `<tr><td style="white-space:nowrap;font-weight:600">${esc(t.product)}</td><td style="text-align:left">${esc(t.terms)}</td></tr>`).join('')}</tbody></table></section>
    </div>`;
}

/* ---------- volume ---------- */
async function renderVolume() {
  const v = await api('/api/volume'), nat = v.natural_2024_2025, tot = nat.reduce((s, x) => s + x.value, 0), w = v.week;
  const share = items => { const t = items.reduce((s, x) => s + x.value, 0); return items.map(x => ({ ...x, note: pct(x.value / t) + ' of total' })); };
  view.innerHTML = `
    <h1>Complaint volume by product</h1>
    <p class="lede">The model was trained and tested on a balanced sample, 1,000 complaints per product. Real volume looks nothing like that, which is the main limit on reading the accuracy figures as production numbers.</p>
    <div class="stack">
    <div class="grid g2">
      ${fig('Real mix, 2024 to 2025', `${num(tot)} CFPB complaints with a narrative. Credit reporting is ${pct(nat[0].value / tot)}.`, hbar(share(nat), { lab: '9rem' }))}
      ${w ? fig(`One week of raw CFPB data, ${w.date_min} to ${w.date_max}`, `${num(w.rows)} complaints from your export, mapped to the same categories`, hbar(share(w.by_category), { lab: '9rem' })) : ''}
    </div>
    ${w ? `
    <div class="callout"><p>The export <strong>${esc(w.source_file)}</strong> has ${w.has_narrative ? 'a' : 'no'} narrative column${w.has_narrative ? '' : ', because the CFPB stopped publishing complaint text in August 2026. These rows cannot be triaged by the model; they are shown for volume only'}.</p></div>
    <div class="panel kpis">
      <div><strong>${num(w.rows)}</strong><span>complaints in the week</span></div>
      <div><strong>${num(Math.round(w.rows / w.by_day.length))}</strong><span>per day on average</span></div>
      <div><strong>${num(w.companies)}</strong><span>companies named</span></div>
      <div><strong>${pct(w.timely_share)}</strong><span>answered on time</span></div>
    </div>
    <div class="grid g2">
      ${fig('Complaints received per day', 'Weekdays carry most of the load', hbar(w.by_day.map(d => ({ label: new Date(d.label + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }), value: d.value })), { lab: '6.5rem' }))}
      ${fig('How companies closed them', 'Company response to consumer', hbar(share(w.by_response), { lab: '14rem' }))}
      ${fig('Most frequent issues', 'Top 10', hbar(w.top_issues, { lab: '17rem' }))}
      ${fig('Companies with the most complaints', 'Top 10', hbar(w.top_companies, { lab: '17rem' }))}
    </div>` : ''}
    </div>`;
}

/* ---------- how it works ---------- */
async function renderHow() {
  if (!META) META = await api('/api/meta');
  const r = await api('/api/rules');
  const depts = {}; Object.entries(r.routing).forEach(([p, d]) => (depts[d] = depts[d] || []).push(p));
  view.innerHTML = `
    <h1>How a complaint is handled</h1>
    <p class="lede">Every complaint passes through the same seven stages, in this order. Rules are used wherever a rule is more reliable than a model.</p>
    <div class="stack">
    <section class="panel"><ol class="pipeline">
      <li><b>Intake</b><span>Whitespace is cleaned, e-mail addresses, phone numbers and long digit strings are masked, and text under five words is rejected. The first ${META.max_words} words are kept.</span></li>
      <li><b>Classify product</b><span>TF-IDF features (words and word pairs) feed a logistic regression trained on ${num(META.train_rows)} labeled CFPB complaints. It returns one of eight products with a probability.</span></li>
      <li><b>Priority</b><span>A keyword rubric assigns Critical, High, Medium or Low. The first level with a match wins.</span></li>
      <li><b>Retrieve similar cases</b><span>BM25 keyword search over the ${num(META.train_rows)} training complaints returns the three closest, with how each was closed.</span></li>
      <li><b>Route and advise</b><span>Critical cases go to Fraud Investigation. Others go to the department for their product, with a fixed checklist.</span></li>
      <li><b>Draft</b><span>${META.llm ? 'The local LLM ' + esc(META.llm) + ' writes a one-sentence summary and a reply of up to 90 words.' : 'A key sentence from the complaint is shown as the summary and a fixed acknowledgement template is used for the reply. The notebook used a small LLM here; its drafts conceded fault and left placeholders, so the site does not.'}</span></li>
      <li><b>Quality assurance</b><span>The case is flagged for a person if confidence is below ${r.confidence_threshold.toFixed(2)}, the priority is Critical or High, or the draft promises an outcome or contains a figure that is not in the complaint.</span></li>
    </ol></section>
    <div class="grid g2">
      <section class="panel"><h3>Priority rubric</h3>
        ${r.risk_rules.map(x => `<div style="margin-top:.75rem">${riskTag(x.level)}<div class="kw">${x.keywords.map(k => `<span class="chip">${esc(k)}</span>`).join('')}</div></div>`).join('')}
        <div style="margin-top:.75rem">${riskTag('Low')}<div class="small muted" style="margin-top:.35rem">No keyword matched.</div></div></section>
      <section class="panel"><h3>Routing</h3>
        <table class="data"><thead><tr><th>Department</th><th style="text-align:left">Receives</th></tr></thead><tbody>
        <tr><td>Fraud Investigation</td><td style="text-align:left">Any Critical complaint, whatever the product</td></tr>
        ${Object.entries(depts).map(([d, ps]) => `<tr><td>${esc(d)}</td><td style="text-align:left">${esc(ps.join(', '))}</td></tr>`).join('')}</tbody></table>
        <p class="small muted" style="margin:.75rem 0 0">Departments and checklists are illustrative. They were written for the project and are not any bank's policy.</p></section>
    </div>
    </div>`;
}

/* ---------- router ---------- */
const PAGES = { inbox: renderInbox, 'new-complaint': renderNew, performance: renderPerformance, volume: renderVolume, 'how-it-works': renderHow };
function navBadge() { const n = META?.counts.needs_review; $('#nav-review').textContent = n ? num(n) : ''; }
async function refreshBadge() { META = await api('/api/meta'); navBadge(); }
function openCase(id) { currentCase = id; if (location.hash.slice(1) !== 'inbox') location.hash = '#inbox'; else route(); }
function closeCase() { currentCase = null; route(); }
async function route() {
  if (!READY) return;
  let page = location.hash.slice(1); if (!PAGES[page]) page = 'inbox';
  if (page !== 'inbox') currentCase = null;
  document.querySelectorAll('[data-nav]').forEach(a => a.dataset.nav === page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  try { await (page === 'inbox' && currentCase ? renderCase(currentCase) : PAGES[page]()); }
  catch (e) { view.innerHTML = `<p class="empty">Something went wrong showing this page (${esc(e.message)}). Reload to try again.</p>`; }
  if (page !== 'inbox') window.scrollTo(0, 0);
}
document.querySelectorAll('[data-nav="inbox"], .brand').forEach(a => a.addEventListener('click', () => { if (currentCase) { currentCase = null; if (location.hash.slice(1) === 'inbox') route(); } }));
window.addEventListener('hashchange', route);

/* Data loads by fetch when the site is served from the web. Opened straight from a folder (file://),
   browsers block fetch, so the same data is read from data/<name>.js script files instead. */
function loadScriptData(name) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = 'data/' + name.replace('.json', '.js');
    el.onload = () => { const d = window.FR_DATA?.[name]; d ? (delete window.FR_DATA[name], resolve(d)) : reject(new Error(name + ' is empty')); };
    el.onerror = () => reject(new Error('the data folder is missing next to index.html (' + name + ')'));
    document.head.appendChild(el);
  });
}
async function loadData(name) {
  if (location.protocol !== 'file:') {
    try { const r = await fetch('data/' + name); if (r.ok) return await r.json(); } catch (e) { /* fall through */ }
  }
  return loadScriptData(name);
}
let READY = false;
async function boot(saved) {
  draftText = saved?.draft || ''; currentCase = saved?.currentCase || null;
  window.claude?.hot?.snapshot?.(() => ({ draft: draftText, currentCase }));
  const step = m => { const el = $('#load-step'); if (el) el.textContent = m + '…'; };
  try {
    await FR.init(loadData,
      (() => { try { return window.localStorage; } catch (e) { return null; } })(), step);
  } catch (e) { view.innerHTML = `<p class="empty">The model and complaint data did not load: ${esc(e.message)}. Keep index.html together with its <b>data</b> folder, app.js, engine.js and app.css, then reload.</p>`; return; }
  READY = true; await refreshBadge(); renderTicker(); route();
}
/* Ticker: real 2024-2025 complaint counts and the running model's recall, per product */
async function renderTicker() {
  const [p, v] = await Promise.all([api('/api/performance'), api('/api/volume')]);
  const vol = Object.fromEntries(v.natural_2024_2025.map(x => [x.label, x.value])), base = p.live.accuracy;
  const items = p.live.per_class.map(c => `<span class="tk" data-tip="${esc(c.product)}: ${num(vol[c.product])} CFPB complaints in 2024 to 2025. The model finds ${pct(c.recall)} of them, ${c.recall >= base ? 'above' : 'below'} its ${pct(base)} overall accuracy."><b>${esc(c.product)}</b><span>${num(vol[c.product])}</span><span class="${c.recall >= base ? 'up' : 'down'}">${c.recall >= base ? '▲' : '▼'} ${pct(c.recall)}</span></span>`).join('');
  const t = $('#ticker');
  t.innerHTML = `<span class="tk-lab">Complaints 2024–25 and model recall</span><div class="tk-run" tabindex="0" aria-label="Complaints per product in 2024 to 2025 and model recall"><div class="tk-track">${items}<span aria-hidden="true" style="display:contents">${items}</span></div></div>`;
  t.hidden = false;
}
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? {});
