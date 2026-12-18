/* FinResolve AI engine, running in the browser.
   A line-for-line port of finresolve/engine.py: the same TF-IDF + logistic regression weights,
   the same BM25 scoring, the same rubric, routing, checklist and QA rules. */
(function (root) {
  const MAX_WORDS = 400, CONF_THRESHOLD = 0.60, PAGE = 40;
  const RISK_RULES = [
    ['Critical', 'fraud|identity theft|stolen|unauthori[sz]ed|scam|hacked|did not authori[sz]e|never authori[sz]ed'],
    ['High', 'foreclos|repossess|garnish|evict|frozen|froze|closed my account|lawsuit|sued|court|hardship|homeless|bankrupt'],
    ['Medium', 'dispute|incorrect|inaccurate|error|late fee|overdraft|fee|harass|calls|denied|not mine|wrong'],
  ];
  const RISK_ORDER = ['Critical', 'High', 'Medium', 'Low'];
  const DEPT = { 'Credit card': 'Credit Card Operations', 'Mortgage': 'Mortgage Services', 'Vehicle loan': 'Consumer Lending',
    'Student loan': 'Consumer Lending', 'Debt collection': 'Debt Collection', 'Credit reporting': 'Credit Reporting Disputes',
    'Bank account': 'Retail Banking', 'Money transfers': 'Retail Banking' };
  const DEPARTMENTS = ['Fraud Investigation', 'Credit Reporting Disputes', 'Debt Collection', 'Credit Card Operations',
    'Mortgage Services', 'Consumer Lending', 'Retail Banking'];
  const CHECKLIST = {
    'Fraud Investigation': ["Verify the customer's identity through an approved channel", 'Review the disputed transactions and account access history',
      'Consider protective measures on the account while the review is open', 'Record the case for compliance review'],
    'Credit Reporting Disputes': ['Locate the reported account and the information in dispute', 'Compare what was reported with internal account records',
      'Record the outcome of the review and whether a correction is needed'],
    'Debt Collection': ['Confirm the debt, the amount and the original creditor from records', 'Review the contact history with the customer',
      'Check whether the customer asked for validation of the debt'],
    _default: ['Review the account history related to the complaint', 'Confirm the facts the customer describes against internal records',
      'Identify whether a fee, payment or servicing error occurred', 'Document findings before any response is sent'],
  };
  const PROMISE = /we (have|will) (refund|credit|correct|remove|delete|reverse)|has been (refunded|corrected|removed|resolved)|guarantee/;
  const NUM = /\$?\d[\d,.]*/g;
  const NOTE = 'Draft for staff review only. Checklists and departments are illustrative.';
  const TOPIC = { 'Bank account': 'your bank account', 'Credit card': 'your credit card account', 'Credit reporting': 'the information on your credit report',
    'Debt collection': 'the debt collection activity you describe', 'Money transfers': 'your money transfer', 'Mortgage': 'your mortgage',
    'Student loan': 'your student loan', 'Vehicle loan': 'your vehicle loan' };

  const uniqSorted = a => [...new Set(a)].sort();
  const simpleTokens = t => (t.toLowerCase().match(/[a-z']+/g) || []).filter(w => !/^x+$/.test(w));
  const clip = (t, n) => String(t).split(/\s+/).filter(Boolean).slice(0, n).join(' ');
  const redact = t => t.replace(/\S+@\S+\.\S+/g, '[EMAIL]').replace(/\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g, '[PHONE]').replace(/\b\d{9,}\b/g, '[NUMBER]');
  const clean = t => clip(redact(String(t).replace(/\s+/g, ' ').trim()), MAX_WORDS);
  function riskPriority(text) {
    const t = text.toLowerCase();
    for (const [level, pat] of RISK_RULES) { const hit = t.match(new RegExp(pat, 'g')); if (hit) return [level, uniqSorted(hit).slice(0, 5)]; }
    return ['Low', []];
  }
  function riskMatches(text) {
    const t = text.toLowerCase(), out = [];
    for (const [level, pat] of RISK_RULES) for (const term of uniqSorted(t.match(new RegExp(pat, 'g')) || [])) out.push({ term, level });
    return out;
  }
  const route = (cat, risk) => risk === 'Critical' ? 'Fraud Investigation' : (DEPT[cat] || 'Retail Banking');
  function qaReasons(conf, risk, draft, text) {
    const r = [];
    if (conf < CONF_THRESHOLD) r.push(`low classification confidence (${conf.toFixed(2)})`);
    if (risk === 'Critical' || risk === 'High') r.push(`${risk.toLowerCase()} risk priority`);
    if (draft) {
      if (PROMISE.test(draft.toLowerCase())) r.push('draft appears to promise an outcome');
      const have = new Set(text.match(NUM) || []), extra = uniqSorted((draft.match(NUM) || []).filter(n => !have.has(n)));
      if (extra.length) r.push(`draft contains figures not in the complaint: ${JSON.stringify(extra.slice(0, 3))}`);
    }
    return r;
  }
  const templateReply = (cat, dept) => 'Dear Customer,\n' +
    `Thank you for contacting us about ${TOPIC[cat] || 'your account'}. We have received your complaint and understand that this matter is important to you.\n` +
    `Your case has been assigned to our ${dept} team, which is reviewing the details you provided. We will contact you with an update once the review is complete, and we may reach out if we need more information.\n` +
    `Sincerely,\n${dept} Team`;

  const bytes = b64 => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; };
  const r3 = x => Math.round(x * 1000) / 1000;

  let M, B, TRAIN, TEST, TESTBY, PERF, VOLUME, RULES, INBOX, store;

  /* ---- classifier ---- */
  function tfidfVector(text) {                    // sparse {index: weight}, sublinear tf, L2-normalised
    const toks = simpleTokens(text), counts = new Map();
    const add = g => { const j = M.index.get(g); if (j !== undefined) counts.set(j, (counts.get(j) || 0) + 1); };
    for (let i = 0; i < toks.length; i++) { add(toks[i]); if (i + 1 < toks.length) add(toks[i] + ' ' + toks[i + 1]); }
    let norm = 0; const v = new Map();
    for (const [j, c] of counts) { const w = (1 + Math.log(c)) * M.idf[j]; v.set(j, w); norm += w * w; }
    norm = Math.sqrt(norm) || 1;
    for (const [j, w] of v) v.set(j, w / norm);
    return v;
  }
  function predict(v) {
    const K = M.classes.length, V = M.vocab.length, z = M.intercept.slice();
    for (const [j, w] of v) for (let k = 0; k < K; k++) z[k] += M.coef[k * V + j] * w;
    const mx = Math.max(...z), e = z.map(x => Math.exp(x - mx)), s = e.reduce((a, b) => a + b, 0);
    return e.map(x => x / s);
  }
  function explain(v, k) {
    const V = M.vocab.length, c = [];
    for (const [j, w] of v) c.push([w * M.coef[k * V + j], j]);
    c.sort((a, b) => b[0] - a[0]);
    return c.slice(0, 16).filter(([w, j]) => w > 0 && M.vocab[j].length > 2).slice(0, 6).map(([w, j]) => ({ term: M.vocab[j], weight: r3(w) }));
  }
  function summary(text, maxWords = 45) {
    const sents = text.split(/(?<=\w\w\w[.!?])\s+(?=[A-Z])/).map(s => s.trim()).filter(s => s.split(/\s+/).length >= 8).slice(0, 6);
    if (!sents.length) return clip(text, maxWords);
    let best = 0, bestScore = -1;
    sents.forEach((s, i) => {
      const n = s.split(/\s+/).length; let sum = 0; for (const w of tfidfVector(s).values()) sum += w;
      const sc = sum / Math.sqrt(n) * (1 - 0.1 * i) * (1 - Math.min(0.8, 3 * (s.match(/X{2,}/g) || []).length / n));
      if (sc > bestScore) { bestScore = sc; best = i; }
    });
    const words = sents[best].split(/\s+/);
    return words.length <= maxWords ? sents[best] : words.slice(0, maxWords).join(' ') + ' ...';
  }

  /* ---- BM25 ---- */
  function buildBM25(raw) {
    const k1 = 1.5, b = 0.75, n = raw.dl.length, V = raw.vocab.length;
    const offs = new Uint32Array(bytes(raw.offsets)), ids = new Uint16Array(bytes(raw.ids)), tfs = new Uint16Array(bytes(raw.tfs));
    const avg = raw.dl.reduce((a, c) => a + c, 0) / n;
    const df = new Uint32Array(V); for (let i = 0; i < ids.length; i++) df[ids[i]]++;
    const start = new Uint32Array(V + 1); for (let t = 0; t < V; t++) start[t + 1] = start[t] + df[t];
    const fill = start.slice(0, V), pd = new Uint16Array(ids.length), pw = new Float32Array(ids.length);
    for (let d = 0; d < n; d++) {
      const norm = k1 * (1 - b + b * raw.dl[d] / avg);
      for (let i = offs[d]; i < offs[d + 1]; i++) { const p = fill[ids[i]]++; pd[p] = d; pw[p] = tfs[i] * (k1 + 1) / (tfs[i] + norm); }
    }
    return { n, index: new Map(raw.vocab.map((t, i) => [t, i])), idf: new Float32Array(bytes(raw.idf)), start, pd, pw };
  }
  function similar(text, k = 3) {
    const q = new Map(); for (const t of simpleTokens(text)) { const j = B.index.get(t); if (j !== undefined) q.set(j, (q.get(j) || 0) + 1); }
    const sc = new Float64Array(B.n);
    for (const [j, c] of q) { const w = B.idf[j] * c; for (let p = B.start[j]; p < B.start[j + 1]; p++) sc[B.pd[p]] += w * B.pw[p]; }
    const top = [];
    for (let d = 0; d < B.n; d++) { if (top.length < k || sc[d] > top[top.length - 1][0]) { top.push([sc[d], d]); top.sort((a, b2) => b2[0] - a[0] || b2[1] - a[1]); if (top.length > k) top.pop(); } }
    return top.map(([s, d]) => { const r = TRAIN[d]; return { complaint_id: r[0], category: r[1], issue: r[2], company: r[3], how_it_was_closed: r[4], excerpt: r[5], bm25_score: Math.round(s * 10) / 10 }; });
  }

  /* ---- workflow ---- */
  function process(rawText, id = 'NEW') {
    let text = redact(String(rawText).replace(/\s+/g, ' ').trim());
    const nIn = text ? text.split(' ').length : 0;
    if (nIn < 5) return { complaint_id: String(id), status: 'rejected', reason: 'Complaint text too short to assess', human_review_required: true };
    text = clip(text, MAX_WORDS);
    const v = tfidfVector(text), p = predict(v), ci = p.indexOf(Math.max(...p)), cat = M.classes[ci], conf = p[ci];
    const [risk, signals] = riskPriority(text), dept = route(cat, risk);
    const draft = templateReply(cat, dept), reasons = qaReasons(conf, risk, draft, text);
    return { complaint_id: String(id), status: 'processed', summary: summary(text), predicted_product: cat, model_confidence: r3(conf),
      confidence_note: 'raw model probability; not calibrated', risk_priority: risk, risk_signals: signals, assigned_department: dept,
      similar_historical_complaints: similar(text, 3), recommended_investigation_steps: CHECKLIST[dept] || CHECKLIST._default,
      suggested_customer_response: draft, human_review_required: reasons.length > 0, human_review_reasons: reasons, note: NOTE,
      text, words_received: nIn, truncated: nIn > MAX_WORDS,
      probabilities: M.classes.map((c, i) => ({ product: c, p: Math.round(p[i] * 1e4) / 1e4 })).sort((a, b2) => b2.p - a.p),
      top_terms: explain(v, ci), risk_matches: riskMatches(text), communication_method: 'fixed template and key-sentence extraction (no LLM)' };
  }
  function quick(id, rawText) {                   // stages 1-3 and 7, for the inbox list
    const t = clean(rawText), p = predict(tfidfVector(t)), ci = p.indexOf(Math.max(...p)), cat = M.classes[ci], conf = p[ci];
    const [risk, signals] = riskPriority(t), reasons = qaReasons(conf, risk, null, t);
    return { complaint_id: String(id), predicted_product: cat, model_confidence: r3(conf), confidence_raw: conf, risk_priority: risk, risk_signals: signals,
      assigned_department: route(cat, risk), human_review_required: reasons.length > 0, human_review_reasons: reasons, excerpt: clip(t, 28) };
  }

  /* ---- storage: this browser only ---- */
  function makeStore(ls) {
    const mem = {}, read = k => { try { const s = ls && ls.getItem(k); return s ? JSON.parse(s) : mem[k]; } catch (e) { return mem[k]; } };
    const write = (k, v) => { mem[k] = v; try { ls && ls.setItem(k, JSON.stringify(v)); } catch (e) { /* stays in memory */ } };
    return { cases: () => read('finresolve.new') || [], decisions: () => read('finresolve.decisions') || {},
      saveCases: v => write('finresolve.new', v), saveDecisions: v => write('finresolve.decisions', v) };
  }
  const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const caseStatus = (row, d) => d ? 'Reviewed' : row.human_review_required ? 'Needs review' : 'Routed automatically';
  function addNewToInbox(c) { INBOX.set(c.complaint_id, { ...quick(c.complaint_id, c.text), source: 'Entered on this site', received: c.created_at.slice(0, 10), company: '', actual_product: null }); }
  function listing(row, ds) { const d = ds[row.complaint_id], o = { ...row, status: caseStatus(row, d) }; if (d) Object.assign(o, { final_product: d.final_product, final_priority: d.final_priority, final_department: d.final_department }); return o; }
  function fullCase(id) {
    let out;
    if (TESTBY.has(id)) { const t = TESTBY.get(id); out = { ...process(t.text, id), source: 'CFPB test set', received: t.received, company: t.company, actual_product: t.actual }; }
    else { const c = store.cases().find(x => x.complaint_id === id); if (!c) return null; out = { ...process(c.text, id), source: 'Entered on this site', received: c.created_at, company: '', actual_product: null }; }
    out.decision = store.decisions()[id] || null; out.case_status = caseStatus(out, out.decision); return out;
  }
  const textOf = id => TESTBY.has(id) ? TESTBY.get(id).text : (store.cases().find(c => c.complaint_id === id) || {}).text || '';

  function meta() {
    const ds = store.decisions(), rows = [...INBOX.values()].map(r => listing(r, ds)), n = s => rows.filter(r => r.status === s).length;
    return { labels: M.classes, departments: DEPARTMENTS, risk_levels: RISK_ORDER, confidence_threshold: CONF_THRESHOLD, max_words: MAX_WORDS,
      train_rows: TRAIN.length, test_rows: TEST.length, llm: null,
      counts: { total: rows.length, needs_review: n('Needs review'), auto: n('Routed automatically'), reviewed: n('Reviewed'), critical: rows.filter(r => r.risk_priority === 'Critical').length } };
  }
  function cases(a) {
    const ds = store.decisions(); let rows = [...INBOX.values()].map(r => listing(r, ds));
    if (a.risk) rows = rows.filter(r => r.risk_priority === a.risk);
    if (a.department) rows = rows.filter(r => (r.final_department || r.assigned_department) === a.department);
    if (a.product) rows = rows.filter(r => r.predicted_product === a.product);
    if (a.status) rows = rows.filter(r => r.status === a.status);
    if (a.q) { const q = a.q.toLowerCase(); rows = rows.filter(r => (r.complaint_id + ' ' + r.company + ' ' + textOf(r.complaint_id)).toLowerCase().includes(q)); }
    const ord = { Critical: 0, High: 1, Medium: 2, Low: 3 }, isNew = r => r.source === 'CFPB test set' ? 1 : 0;
    if (a.sort === 'confidence') rows.sort((x, y) => x.model_confidence - y.model_confidence);
    else if (a.sort === 'newest') rows.sort((x, y) => (x.received < y.received ? 1 : x.received > y.received ? -1 : 0));
    else rows.sort((x, y) => isNew(x) - isNew(y) || ord[x.risk_priority] - ord[y.risk_priority] || x.model_confidence - y.model_confidence);
    const total = rows.length, page = Math.max(1, +a.page || 1);
    return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), rows: rows.slice((page - 1) * PAGE, page * PAGE) };
  }
  function liveStats() {
    const rows = TEST.map(t => [INBOX.get(t.id), t.actual]), ok = rows.filter(([r, a]) => r.predicted_product === a).length;
    const hi = rows.filter(([r]) => r.confidence_raw >= CONF_THRESHOLD), lo = rows.filter(([r]) => r.confidence_raw < CONF_THRESHOLD), acc = s => s.filter(([r, a]) => r.predicted_product === a).length / s.length;
    return { n: rows.length, accuracy: ok / rows.length, share_confident: hi.length / rows.length, accuracy_confident: acc(hi), accuracy_not_confident: acc(lo),
      review_rate: rows.filter(([r]) => r.human_review_required).length / rows.length };
  }
  function exportCSV() {
    const ds = store.decisions(), cols = ['complaint_id', 'source', 'received', 'company', 'predicted_product', 'model_confidence', 'risk_priority', 'risk_signals', 'assigned_department',
      'human_review_required', 'human_review_reasons', 'status', 'final_product', 'final_priority', 'final_department', 'reviewer', 'note', 'reply', 'reviewed_at'];
    const q = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const out = [cols.join(',')];
    for (const r of INBOX.values()) { const d = ds[r.complaint_id] || {}, o = { ...r, ...d, status: caseStatus(r, ds[r.complaint_id]), reviewed_at: d.updated_at || '', risk_signals: r.risk_signals.join('; '), human_review_reasons: r.human_review_reasons.join('; ') }; out.push(cols.map(c => q(o[c])).join(',')); }
    return out.join('\n');
  }

  /* ---- the same routes the Flask back end served ---- */
  function call(path, opts = {}) {
    const [p, qs] = path.split('?'), a = Object.fromEntries(new URLSearchParams(qs || '')), body = opts.body ? JSON.parse(opts.body) : {}, method = opts.method || 'GET';
    const fail = (msg, extra) => { throw Object.assign(new Error(msg), { body: extra || { error: msg } }); };
    if (p === '/api/meta') return meta();
    if (p === '/api/cases') return cases(a);
    if (p === '/api/samples') { const seen = new Set(), out = []; for (const t of TEST) if (!seen.has(t.actual)) { seen.add(t.actual); out.push({ product: t.actual, text: t.text }); } return out; }
    if (p === '/api/performance') return { ...PERF, live: { ...PERF.live, ...liveStats() } };
    if (p === '/api/volume') return VOLUME;
    if (p === '/api/rules') return RULES;
    if (p === '/api/export.csv') return exportCSV();
    if (p === '/api/triage') {
      const text = String(body.text || '').trim(), out = process(text, 'PREVIEW');
      if (out.status === 'rejected') fail(out.reason, out);
      if (!body.save) return out;
      const cs = store.cases(), id = 'NEW-' + String(cs.length + 1).padStart(4, '0'), c = { complaint_id: id, text, created_at: stamp() };
      store.saveCases([...cs, c]); addNewToInbox(c); return fullCase(id);
    }
    const m = p.match(/^\/api\/cases\/([^/]+)(\/decision)?$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (!m[2]) return fullCase(id) || fail('No complaint with that ID');
      if (!INBOX.has(id)) fail('No complaint with that ID');
      const ds = store.decisions();
      if (method === 'DELETE') { delete ds[id]; store.saveDecisions(ds); return { ok: true }; }
      if (!M.classes.includes(body.final_product)) fail('Choose one of the eight products');
      if (!RISK_ORDER.includes(body.final_priority)) fail('Choose a priority');
      if (!DEPARTMENTS.includes(body.final_department)) fail('Choose a department');
      const t = k => String(body[k] || '').trim() || null;
      ds[id] = { complaint_id: id, final_product: t('final_product'), final_priority: t('final_priority'), final_department: t('final_department'), reply: t('reply'), note: t('note'), reviewer: t('reviewer'), updated_at: stamp() };
      store.saveDecisions(ds); return ds[id];
    }
    fail('Unknown request');
  }

  async function init(load, ls, onStep = () => {}) {
    onStep('Loading the classifier');
    const m = await load('model.json');
    M = { classes: m.classes, intercept: m.intercept, vocab: m.vocab, index: new Map(m.vocab.map((t, i) => [t, i])), idf: new Float32Array(bytes(m.idf)), coef: new Float32Array(bytes(m.coef)) };
    onStep('Loading 5,600 past complaints for similar-case search');
    const [bm, train] = await Promise.all([load('bm25.json'), load('train.json')]);
    B = buildBM25(bm); TRAIN = train;
    onStep('Triaging the 1,200 held-out complaints');
    [TEST, PERF, VOLUME, RULES] = await Promise.all(['test.json', 'performance.json', 'volume.json', 'rules.json'].map(load));
    TESTBY = new Map(TEST.map(t => [t.id, t])); store = makeStore(ls); INBOX = new Map();
    for (const t of TEST) INBOX.set(t.id, { ...quick(t.id, t.text), source: 'CFPB test set', received: t.received, company: t.company, actual_product: t.actual });
    for (const c of store.cases()) addNewToInbox(c);
  }
  root.FR = { init, call, process, inbox: () => INBOX };
})(typeof window !== 'undefined' ? window : globalThis);
