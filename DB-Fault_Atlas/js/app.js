/* Fault Atlas UI. DOM APIs only (no innerHTML), so pasted or stored text is never parsed as markup. */
(function () {
  'use strict';

  const DBT = window.DBT;
  const STORE_KEY = 'faultatlas.v3';
  const VIEWS = ['workbench', 'ask', 'lab', 'commands', 'atlas', 'protocol'];
  const THEMES = ['auto', 'light', 'dark'];
  const RISKS = ['Read-only', 'Changes state', 'Destructive'];
  const RISK_CLASS = { 'Read-only': 'risk-safe', 'Changes state': 'risk-caution', 'Destructive': 'risk-approval', 'Safe': 'risk-safe', 'Caution': 'risk-caution', 'DBA approval': 'risk-approval' };
  const CHECK_LABEL = {
    os: 'Operating system', sqlserver: 'SQL Server', oracle: 'Oracle', postgres: 'PostgreSQL', epas: 'EDB Advanced Server',
    'aurora-pg': 'Aurora PostgreSQL', mysql: 'MySQL / MariaDB', 'aurora-mysql': 'Aurora MySQL', db2: 'Db2', mongodb: 'MongoDB',
    documentdb: 'Amazon DocumentDB', cassandra: 'Cassandra', redis: 'Redis', opensearch: 'OpenSearch', couchbase: 'Couchbase Server', capella: 'Couchbase Capella'
  };
  const EXAMPLES = [
    'orders page freezes on postgres',
    'ORA-01555 during the export',
    'replica is behind by minutes on mysql',
    'disk full and writes fail',
    'couchbase resident ratio low',
    'capella connection refused from the office',
    'redis keys getting evicted',
    'lok wiht blocing'
  ];
  const MAX_CHIPS = 12;
  const MAX_COMMANDS_SHOWN = 200;
  const DEBOUNCE_MS = 120;
  const TOAST_MS = 1800;
  const COUNT_MS = 700;
  const SPLIT_MIN = 260;
  const SPLIT_MAX = 720;
  const SPLIT_RIGHT_MIN = 360;
  const SPLIT_STEP = 16;
  const DEFAULT_SPLIT = 380;

  const TRIAGE = window.DB_TRIAGE || [];
  const SAFETY = window.DB_SAFETY || [];

  const state = {
    view: 'workbench',
    engine: 'postgres',
    answers: {},
    theme: 'auto',
    split: DEFAULT_SPLIT,
    ask: { query: '' },
    lab: { engine: 'postgres', result: null, status: '' },
    commands: { query: '', engine: 'all', risk: 'all' },
    atlas: { query: '', engine: 'all', category: 'all' }
  };
  const doneChecks = new Set();
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const $ = (id) => document.getElementById(id);

  /* ---------- DOM helpers ---------- */

  function el(tag, props, ...kids) {
    const node = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value);
      }
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return node;
  }

  function fillSelect(select, pairs) {
    select.replaceChildren(...pairs.map(([value, label]) => el('option', { value, text: label })));
  }

  function section(title, ...children) {
    return el('section', { class: 'panel' }, el('h3', { text: title }), ...children);
  }

  function badge(severity) {
    return el('span', { class: 'sev sev-' + severity.toLowerCase(), text: severity });
  }

  function riskBadge(risk) {
    return el('span', { class: 'risk ' + (RISK_CLASS[risk] || ''), text: risk });
  }

  function engineName(engineId) {
    const engine = DBT.engines[engineId];
    return engine ? engine.name : engineId;
  }

  function engineNames(issue) {
    if (issue.engines.includes('all')) return 'Relational engines';
    return issue.engines.map(engineName).join(' · ');
  }

  function stateOf(signalId) {
    const value = state.answers[signalId];
    if (value === true) return 'present';
    if (value === false) return 'absent';
    return 'unknown';
  }

  function labelFor(signalId) {
    for (const issue of DBT.issues) {
      const found = issue.signals.find((signal) => signal.id === signalId);
      if (found) return found.label;
    }
    return signalId;
  }

  /* ---------- feedback: toast, copy, count-up ---------- */

  let toastTimer = null;
  function toast(message) {
    const node = $('toast');
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), TOAST_MS);
  }

  function fallbackCopy(text) {
    const area = el('textarea', { readonly: '' });
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (err) {
      copied = false;
    }
    area.remove();
    return copied;
  }

  async function copyText(text, label) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (err) {
      copied = fallbackCopy(text);
    }
    toast(copied ? (label || 'Copied to clipboard') : 'Select the text and copy it manually');
  }

  function codeBlock(code) {
    const button = el('button', { class: 'copy', type: 'button', 'aria-label': 'Copy code', text: 'Copy' });
    button.addEventListener('click', () => copyText(code, 'Command copied'));
    return el('div', { class: 'codebox' }, button, el('pre', {}, el('code', { text: code })));
  }

  function countUp(node, target, suffix) {
    if (reduceMotion()) {
      node.textContent = target + suffix;
      return;
    }
    const start = performance.now();
    const frame = (now) => {
      const progress = Math.min(1, (now - start) / COUNT_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      node.textContent = Math.round(target * eased) + suffix;
      if (progress < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /* ---------- persistence (per-viewer convenience only) ---------- */

  function loadSavedState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return;
      if (DBT.engines[saved.engine]) state.engine = saved.engine;
      if (saved.answers && typeof saved.answers === 'object') state.answers = saved.answers;
      if (THEMES.includes(saved.theme)) state.theme = saved.theme;
      if (typeof saved.split === 'number') state.split = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, saved.split));
    } catch (err) {
      /* storage unavailable or corrupt: keep defaults */
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        engine: state.engine, answers: state.answers, theme: state.theme, split: state.split
      }));
    } catch (err) {
      /* ignore: state simply will not persist */
    }
  }

  /* ---------- workbench: engines ---------- */

  function renderEngines() {
    const grid = $('engine-grid');
    grid.replaceChildren(...DBT.engineOrder.map((id) => {
      const engine = DBT.engines[id];
      const active = id === state.engine;
      const count = DBT.issuesFor(id).length;
      const tile = el('button', {
        class: 'engine-tile' + (active ? ' active' : ''),
        type: 'button',
        'aria-pressed': String(active),
        onclick: () => selectEngine(id)
      },
        el('span', { class: 'mono-badge', text: engine.short }),
        el('span', { class: 'tile-name', text: engine.name }),
        el('span', { class: 'tile-meta', text: engine.family + ' · ' + count + ' hypotheses' })
      );
      tile.style.setProperty('--engine', engine.color);
      return tile;
    }));
    const profile = DBT.engines[state.engine];
    $('engine-internals').textContent = profile ? profile.internals : '';
  }

  function selectEngine(id) {
    state.engine = id;
    saveState();
    renderEngines();
    renderSignals();
    renderHypotheses();
  }

  /* ---------- workbench: signals ---------- */

  const GLYPH = { present: '●', absent: '✕', unknown: '○' };

  function signalChip(signal) {
    const current = stateOf(signal.id);
    return el('button', {
      class: 'sig sig-' + current,
      type: 'button',
      'data-signal': signal.id,
      'aria-label': signal.label + ': ' + current,
      title: 'Click to cycle: unknown, present, absent',
      onclick: () => toggleSignal(signal.id)
    },
      el('span', { class: 'sig-glyph', 'aria-hidden': 'true', text: GLYPH[current] }),
      el('span', { class: 'sig-label', text: signal.label }),
      el('span', { class: 'sig-weight', 'aria-hidden': 'true', text: 'w' + signal.w })
    );
  }

  function renderSignals() {
    const groups = new Map();
    for (const signal of DBT.signalsFor(state.engine)) {
      if (!groups.has(signal.group)) groups.set(signal.group, []);
      groups.get(signal.group).push(signal);
    }
    $('signals').replaceChildren(...[...groups].map(([group, items], index) =>
      el('fieldset', { class: 'sig-group reveal', style: '--i:' + index },
        el('legend', { text: group }), items.map(signalChip))
    ));
    updateAnsweredCount();
  }

  function refreshChip(signalId) {
    const chip = [...document.querySelectorAll('[data-signal]')].find((node) => node.dataset.signal === signalId);
    if (!chip) return;
    const current = stateOf(signalId);
    chip.className = 'sig sig-' + current;
    chip.setAttribute('aria-label', labelFor(signalId) + ': ' + current);
    chip.querySelector('.sig-glyph').textContent = GLYPH[current];
  }

  function toggleSignal(signalId) {
    const current = state.answers[signalId];
    const next = current === undefined ? true : current === true ? false : undefined;
    const answers = Object.assign({}, state.answers);
    if (next === undefined) delete answers[signalId];
    else answers[signalId] = next;
    state.answers = answers;
    saveState();
    refreshChip(signalId);
    updateAnsweredCount();
    renderHypotheses();
  }

  function updateAnsweredCount() {
    const signals = DBT.signalsFor(state.engine);
    const answered = signals.filter((signal) => state.answers[signal.id] !== undefined).length;
    $('answered').textContent = answered + ' of ' + signals.length + ' observed';
  }

  function clearSignals() {
    state.answers = {};
    saveState();
    renderSignals();
    renderHypotheses();
    toast('Marks cleared');
  }

  /* ---------- workbench: hypotheses ---------- */

  function bandClass(band) {
    return 'band band-' + band.toLowerCase().replace(/\s+/g, '-');
  }

  function hypothesisCard(ranked, index) {
    const percent = Math.round(ranked.fit * 100);
    const band = DBT.band(ranked.fit);
    const value = el('span', { class: 'ring-value', text: '0%' });
    const card = el('article', { class: 'hyp', tabindex: '-1' },
      el('div', { class: 'ring', 'aria-label': percent + ' percent fit' }, value),
      el('div', { class: 'hyp-body' },
        el('div', { class: 'hyp-top' },
          el('span', { class: bandClass(band), text: band }),
          el('span', { class: 'hyp-cat', text: ranked.issue.category }),
          badge(ranked.issue.severity)),
        el('h3', { class: 'hyp-title' },
          el('button', { class: 'link', type: 'button', onclick: () => openIssue(ranked.issue.id), text: ranked.issue.title })),
        el('p', { class: 'hyp-mech', text: ranked.issue.mechanism }),
        el('div', { class: 'chips' }, ranked.matched.slice(0, MAX_CHIPS).map((signal) =>
          el('span', { class: 'chip chip-yes', text: '● ' + signal.label }))),
        ranked.conflicts.length
          ? el('p', { class: 'hyp-conflict', text: ranked.conflicts.length + ' observed as absent, which weakens this hypothesis.' })
          : null,
        el('p', { class: 'muted small', text: ranked.open.length + ' signal(s) not yet observed' })
      )
    );
    card.style.setProperty('--p', String(percent));
    card.style.setProperty('--delay', (index * 70) + 'ms');
    setTimeout(() => countUp(value, percent, '%'), index * 70 + 120);
    return card;
  }

  function renderNextCheck(next) {
    const box = $('next-check');
    if (!next) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    box.hidden = false;
    const jump = el('button', { class: 'btn-ghost', type: 'button', text: 'Go to signal' });
    jump.addEventListener('click', () => {
      const chip = [...document.querySelectorAll('[data-signal]')].find((node) => node.dataset.signal === next.signal.id);
      if (chip) {
        chip.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
        chip.focus();
      }
    });
    box.replaceChildren(
      el('span', { class: 'kicker', text: 'Next discriminating check' }),
      el('p', { class: 'nc-text' },
        'Observe ', el('strong', { text: next.signal.label }),
        ' to separate ', el('em', { text: next.hypothesis.title }), ' from its closest rivals.'),
      jump
    );
  }

  function renderHypotheses() {
    const ranked = DBT.rank(state.engine, state.answers);
    const withEvidence = ranked.filter((item) => item.fit > 0);
    const anyAnswers = Object.keys(state.answers).length > 0;
    renderNextCheck(anyAnswers && withEvidence.length ? DBT.nextCheck(ranked) : null);

    if (!withEvidence.length) {
      $('hypotheses').replaceChildren(el('div', { class: 'empty-state reveal', style: '--i:0' },
        el('h3', { text: 'No evidence yet' }),
        el('p', { text: 'Mark what you observe in the signal panel. Each mark re-ranks every hypothesis for this engine and suggests the next check worth running.' }),
        el('p', { class: 'muted', text: 'Or ask in plain words on the Ask tab, or paste output into the Evidence Lab.' })
      ));
      return;
    }
    const excluded = ranked.length - withEvidence.length;
    $('hypotheses').replaceChildren(
      ...withEvidence.map((item, index) => hypothesisCard(item, index)),
      excluded > 0 ? el('p', { class: 'muted footnote', text: excluded + ' hypothesis(es) with no matching evidence are hidden.' }) : null
    );
  }

  /* ---------- splitter (resizable workbench) ---------- */

  function applySplit(px) {
    const wb = $('wb');
    const max = Math.min(SPLIT_MAX, wb.getBoundingClientRect().width - SPLIT_RIGHT_MIN);
    const clamped = Math.max(SPLIT_MIN, Math.min(max, px));
    state.split = clamped;
    wb.style.setProperty('--left-w', clamped + 'px');
    $('splitter').setAttribute('aria-valuenow', String(Math.round(clamped)));
    return clamped;
  }

  function bindSplitter() {
    const handle = $('splitter');
    const wb = $('wb');
    let dragging = false;

    handle.addEventListener('pointerdown', (event) => {
      dragging = true;
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add('resizing');
    });
    handle.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const rect = wb.getBoundingClientRect();
      applySplit(event.clientX - rect.left);
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('resizing');
      saveState();
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
    handle.addEventListener('dblclick', () => { applySplit(DEFAULT_SPLIT); saveState(); });
    handle.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') { applySplit(state.split - SPLIT_STEP); saveState(); event.preventDefault(); }
      if (event.key === 'ArrowRight') { applySplit(state.split + SPLIT_STEP); saveState(); event.preventDefault(); }
    });
    window.addEventListener('resize', () => applySplit(state.split));
  }

  /* ---------- detail dialog ---------- */

  function resolveEngineFor(issue) {
    if (DBT.appliesTo(issue, state.engine)) return state.engine;
    return DBT.engineOrder.find((engineId) => DBT.appliesTo(issue, engineId)) || state.engine;
  }

  function weightRows(issue, engineId) {
    const total = issue.signals.reduce((sum, signal) => sum + signal.w, 0) || 1;
    return issue.signals.map((signal) => {
      const current = state.answers[signal.id];
      const stateName = current === true ? 'present' : current === false ? 'absent' : 'unknown';
      const row = el('li', { class: 'wrow wrow-' + stateName },
        el('span', { class: 'wrow-label', text: signal.label }),
        el('span', { class: 'wbar', 'aria-hidden': 'true' }),
        el('span', { class: 'wrow-state', text: stateName })
      );
      row.querySelector('.wbar').style.setProperty('--w', Math.round((signal.w / total) * 100) + '%');
      return row;
    });
  }

  function checkBlocks(issue, engineId) {
    const checks = DBT.checksFor(issue, engineId);
    if (!checks.length) {
      return [el('p', { class: 'muted', text: 'No automated checks for this engine yet. Use the mechanism and the fix options.' })];
    }
    return checks.map((check, index) => {
      const key = issue.id + ':' + check.group + ':' + index;
      const box = el('input', { type: 'checkbox', 'aria-label': 'Done: ' + check.title });
      box.checked = doneChecks.has(key);
      box.addEventListener('change', () => {
        if (box.checked) doneChecks.add(key);
        else doneChecks.delete(key);
      });
      return el('div', { class: 'check' },
        el('label', { class: 'check-title' }, box,
          el('span', { text: check.title }),
          el('span', { class: 'type-tag', text: (CHECK_LABEL[check.group] || check.group) + ' · ' + (check.type || '') })),
        codeBlock(check.code)
      );
    });
  }

  function fixBlock(fix) {
    const parts = [el('div', { class: 'fix-head' }, riskBadge(fix.risk), el('strong', { text: fix.title }))];
    if (fix.steps && fix.steps.length) parts.push(el('ol', {}, fix.steps.map((step) => el('li', { text: step }))));
    if (fix.code) parts.push(codeBlock(fix.code));
    return el('div', { class: 'fix' }, parts);
  }

  function buildEscalation(issue, engineId) {
    const ranked = DBT.rank(engineId, state.answers);
    const position = ranked.findIndex((item) => item.issue.id === issue.id);
    const current = position >= 0 ? ranked[position] : null;
    const signals = DBT.signalsFor(engineId);
    const present = signals.filter((signal) => state.answers[signal.id] === true).map((signal) => '  - ' + signal.label);
    const absent = signals.filter((signal) => state.answers[signal.id] === false).map((signal) => '  - ' + signal.label);
    const lines = [
      'DATABASE ESCALATION: ' + issue.title,
      'Severity: ' + issue.severity,
      'Engine: ' + engineName(engineId),
      'Prepared: ' + new Date().toLocaleString(),
      '',
      'Leading hypothesis: ' + issue.title + (current ? ' (rank ' + (position + 1) + ', fit ' + Math.round(current.fit * 100) + '%)' : ''),
      'Observed present:', ...(present.length ? present : ['  - none recorded']),
      'Observed absent:', ...(absent.length ? absent : ['  - none recorded']),
      '', 'Checks (x = done):'
    ];
    DBT.checksFor(issue, engineId).forEach((check, index) => {
      const key = issue.id + ':' + check.group + ':' + index;
      lines.push('  [' + (doneChecks.has(key) ? 'x' : ' ') + '] ' + check.title);
    });
    lines.push('', 'Error text observed: <paste exact error here>', 'Users or systems affected: <who and how many>');
    lines.push('Changes made so far: <none / list>', 'Requested next step: DBA review and decision on fix options.');
    return lines.join('\n');
  }

  function buildDetail(issue, engineId) {
    const engine = DBT.engines[engineId];
    const closeButton = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '×' });
    closeButton.addEventListener('click', () => $('dialog').close());
    const copyButton = el('button', { class: 'primary', type: 'button', text: 'Copy escalation summary' });
    copyButton.addEventListener('click', () => copyText(buildEscalation(issue, engineId), 'Escalation summary copied'));

    return el('div', { class: 'detail' },
      el('header', { class: 'detail-head' },
        closeButton,
        el('div', { class: 'hyp-top' },
          badge(issue.severity),
          el('span', { class: 'hyp-cat', text: issue.category }),
          el('span', { class: 'hyp-cat', text: engine ? engine.name : engineId })),
        el('h2', { text: issue.title }),
        el('p', { class: 'lede', text: issue.summary })),
      section('Mechanism',
        el('p', { text: issue.mechanism }),
        engine ? el('p', { class: 'muted', text: 'Engine internals: ' + engine.internals }) : null),
      section('Evidence weights (your marks update the ranking)',
        el('ul', { class: 'wlist' }, weightRows(issue, engineId))),
      issue.errors.length ? section('Error signatures',
        el('ul', { class: 'errors' }, issue.errors.map((error) => el('li', {}, el('code', { text: error }))))) : null,
      section('Safe checks (read-only, tick as you go)', checkBlocks(issue, engineId)),
      section('Likely causes', el('ul', {}, issue.causes.map((cause) => el('li', { text: cause })))),
      section('Fix options, lowest risk first',
        el('p', { class: 'muted', text: 'Safe = read-only or reversible. Caution = changes config or data, test first. DBA approval = destructive or hard to undo.' }),
        issue.fixes.map(fixBlock)),
      section('Escalate', el('p', { text: issue.escalate }), el('div', { class: 'actions' }, copyButton))
    );
  }

  function openIssue(issueId) {
    const issue = DBT.issues.find((item) => item.id === issueId);
    if (!issue) return;
    const engineId = resolveEngineFor(issue);
    const dialog = $('dialog');
    dialog.replaceChildren(buildDetail(issue, engineId));
    if (!dialog.open) dialog.showModal();
  }

  /* ---------- ask (natural language) ---------- */

  function renderUnderstood(result) {
    const box = $('ask-understood');
    if (!result) {
      box.replaceChildren();
      return;
    }
    const parts = [];
    if (result.engineHint) parts.push(el('span', { class: 'chip chip-engine', text: 'Engine: ' + engineName(result.engineHint) }));
    result.codes.forEach((code) => parts.push(el('span', { class: 'chip chip-code', text: 'Error code: ' + code.toUpperCase() })));
    if (result.tokens.length) parts.push(el('span', { class: 'muted small', text: 'Matching on: ' + result.tokens.join(', ') }));
    box.replaceChildren(...parts);
  }

  function askHypothesis(hit, index) {
    return el('article', { class: 'hit reveal', style: '--i:' + index },
      el('div', { class: 'hyp-top' }, badge(hit.item.severity), el('span', { class: 'hyp-cat', text: hit.item.category }), el('span', { class: 'hyp-cat', text: engineNames(hit.item) })),
      el('h3', { class: 'hit-title' }, el('button', { class: 'link', type: 'button', onclick: () => openIssue(hit.item.id), text: hit.item.title })),
      el('p', { class: 'hyp-mech', text: hit.item.summary }),
      hit.reasons.length ? el('div', { class: 'chips' }, hit.reasons.map((reason) => el('span', { class: 'chip', text: reason.startsWith('~') ? 'related: ' + reason.slice(1) : 'matched: ' + reason }))) : null
    );
  }

  function askCommand(hit, index) {
    const command = hit.item;
    return el('article', { class: 'hit reveal', style: '--i:' + index },
      el('div', { class: 'hyp-top' }, riskBadge(command.risk), el('span', { class: 'hyp-cat', text: engineName(command.engine) })),
      el('h3', { class: 'hit-title', text: command.name }),
      el('p', { class: 'hyp-mech', text: command.purpose }),
      codeBlock(command.example)
    );
  }

  function askRule(hit, index) {
    const rule = hit.item;
    return el('article', { class: 'hit reveal', style: '--i:' + index },
      el('div', { class: 'hyp-top' }, badge(rule.severity), el('span', { class: 'hyp-cat', text: 'Evidence rule' })),
      el('h3', { class: 'hit-title', text: rule.title }),
      el('p', { class: 'hyp-mech', text: 'Paste the matching output in the Evidence Lab to test this rule.' }),
      el('button', { class: 'btn-ghost', type: 'button', onclick: () => openInLab(rule.engines[0]), text: 'Open in Evidence Lab' })
    );
  }

  function group(title, count, cards) {
    if (!count) return null;
    return el('section', { class: 'result-group' },
      el('h3', { class: 'group-title' }, title, el('span', { class: 'count', text: String(count) })),
      el('div', { class: 'result-cards' }, cards));
  }

  function renderAskResults(result) {
    const box = $('ask-results');
    if (!result) {
      box.replaceChildren();
      return;
    }
    const total = result.issues.length + result.commands.length + result.rules.length;
    if (!total) {
      box.replaceChildren(el('div', { class: 'empty-state reveal', style: '--i:0' },
        el('h3', { text: 'Nothing matched that yet' }),
        el('p', { text: 'Try a shorter symptom such as "slow", "disk full" or "replica lag", an error code, or an engine name. Typos and synonyms are handled.' })));
      return;
    }
    let order = 0;
    const cards = (items, build) => items.map((hit) => build(hit, order++));
    box.replaceChildren(
      group('Hypotheses', result.issues.length, cards(result.issues, askHypothesis)),
      group('Commands', result.commands.length, cards(result.commands, askCommand)),
      group('Evidence rules', result.rules.length, cards(result.rules, askRule))
    );
  }

  function runAsk() {
    const query = $('ask-input').value;
    state.ask.query = query;
    let result = null;
    try {
      result = query.trim() ? DBT.search(query, { engine: state.engine }) : null;
    } catch (err) {
      result = null;
    }
    renderUnderstood(result);
    renderAskResults(result);
  }

  function renderExamples() {
    $('examples').replaceChildren(...EXAMPLES.map((text) => {
      const chip = el('button', { class: 'chip chip-btn', type: 'button', text });
      chip.addEventListener('click', () => {
        $('ask-input').value = text;
        switchView('ask');
        runAsk();
      });
      return chip;
    }));
  }

  /* ---------- evidence lab ---------- */

  function findingCard(finding, index) {
    if (finding.error) {
      return el('article', { class: 'finding finding-error reveal', style: '--i:' + index },
        el('strong', { text: finding.rule.title }),
        el('p', { class: 'muted', text: 'Rule could not run on this input: ' + finding.error }));
    }
    return el('article', { class: 'finding reveal', style: '--i:' + index },
      el('div', { class: 'hyp-top' }, badge(finding.rule.severity), el('strong', { text: finding.rule.title })),
      el('p', { text: finding.detail }),
      finding.rule.implies && finding.rule.implies.length
        ? el('div', { class: 'chips' }, finding.rule.implies.map((id) => el('span', { class: 'chip chip-yes', text: '● ' + labelFor(id) })))
        : null);
  }

  function renderLabResults() {
    const box = $('lab-results');
    const result = state.lab.result;
    if (!result) {
      box.replaceChildren();
      return;
    }
    const impliedIds = DBT.impliedSignals(result.findings.filter((finding) => !finding.error));
    const summary = 'Parsed ' + result.parsed.rows + ' table row(s), ' + result.parsed.keys + ' key/value line(s)'
      + (result.parsed.json ? ', valid JSON' : '') + '. ' + result.findings.length + ' rule(s) reported.';
    const send = impliedIds.length ? el('button', { class: 'primary', type: 'button', text: 'Send ' + impliedIds.length + ' signal(s) to Workbench' }) : null;
    if (send) send.addEventListener('click', () => sendToWorkbench(impliedIds));
    box.replaceChildren(
      el('p', { class: 'muted', text: summary }),
      send,
      result.findings.length
        ? result.findings.map(findingCard)
        : el('p', { class: 'empty', text: 'No rule fired. Try the matching command for this engine, or mark what you observe in the Workbench.' })
    );
  }

  function sendToWorkbench(signalIds) {
    const answers = Object.assign({}, state.answers);
    for (const id of signalIds) answers[id] = true;
    state.answers = answers;
    state.engine = state.lab.engine;
    saveState();
    switchView('workbench');
    renderEngines();
    renderSignals();
    renderHypotheses();
    toast('Signals sent to the Workbench');
  }

  function runLabAnalysis() {
    const text = $('lab-text').value;
    if (!text.trim()) {
      state.lab.status = 'Paste command output first, or load a sample.';
      state.lab.result = null;
    } else {
      state.lab.result = DBT.evaluate(state.lab.engine, text);
      state.lab.status = '';
    }
    $('lab-status').textContent = state.lab.status;
    renderLabResults();
  }

  function loadLabSample() {
    const sample = DBT.samples.find((item) => item.engine === state.lab.engine) || DBT.samples[0];
    if (!sample) return;
    state.lab.engine = sample.engine;
    $('lab-engine').value = sample.engine;
    $('lab-text').value = sample.text;
    state.lab.status = 'Sample loaded: ' + sample.label + '.';
    $('lab-status').textContent = state.lab.status;
    runLabAnalysis();
  }

  function openInLab(engineId) {
    state.lab.engine = engineId;
    $('lab-engine').value = engineId;
    switchView('lab');
  }

  /* ---------- commands ---------- */

  function commandCard(command, index) {
    return el('article', { class: 'cmd-card reveal', style: '--i:' + Math.min(index, 12) },
      el('div', { class: 'hyp-top' }, riskBadge(command.risk), el('span', { class: 'hyp-cat', text: engineName(command.engine) })),
      el('h3', { class: 'hit-title', text: command.name }),
      el('p', { class: 'hyp-mech', text: command.purpose }),
      codeBlock(command.example),
      el('div', { class: 'chips' }, command.tags.slice(0, 6).map((tag) => el('span', { class: 'chip', text: tag })))
    );
  }

  function renderCommands() {
    const { query, engine, risk } = state.commands;
    let commands;
    if (query.trim()) {
      const hits = DBT.search(query, { engine: engine === 'all' ? null : engine }).commands;
      commands = hits.map((hit) => hit.item);
    } else {
      commands = engine === 'all' ? DBT.commands.slice() : DBT.commandsFor(engine);
    }
    if (risk !== 'all') commands = commands.filter((command) => command.risk === risk);
    const shown = commands.slice(0, MAX_COMMANDS_SHOWN);
    $('cmd-count').textContent = commands.length + ' command(s)' + (commands.length > shown.length ? ', showing first ' + shown.length : '');
    $('cmd-grid').replaceChildren(...(shown.length
      ? shown.map(commandCard)
      : [el('p', { class: 'empty', text: 'No command matches. Try a shorter phrase or another engine.' })]));
  }

  /* ---------- atlas ---------- */

  function atlasItems() {
    const { query, engine, category } = state.atlas;
    let items = DBT.issues.filter((issue) =>
      (engine === 'all' || DBT.appliesTo(issue, engine)) && (category === 'all' || issue.category === category));
    if (query.trim()) {
      const ranked = DBT.search(query, { engine: engine === 'all' ? null : engine }).issues.map((hit) => hit.item.id);
      items = items.filter((issue) => ranked.includes(issue.id))
        .sort((a, b) => ranked.indexOf(a.id) - ranked.indexOf(b.id));
    }
    return items;
  }

  function renderAtlas() {
    const items = atlasItems();
    $('atlas-count').textContent = items.length + ' of ' + DBT.issues.length + ' hypotheses';
    $('atlas-grid').replaceChildren(...(items.length
      ? items.map((issue, index) => {
          const card = el('button', { class: 'atlas-card reveal', style: '--i:' + Math.min(index, 12), type: 'button', onclick: () => openIssue(issue.id) },
            el('div', { class: 'hyp-top' }, badge(issue.severity), el('span', { class: 'hyp-cat', text: issue.category })),
            el('span', { class: 'atlas-title', text: issue.title }),
            el('span', { class: 'atlas-engines', text: engineNames(issue) }));
          return card;
        })
      : [el('p', { class: 'empty', text: 'Nothing matches. Clear a filter or use fewer words.' })]));
  }

  /* ---------- protocol ---------- */

  function renderProtocol() {
    $('triage').replaceChildren(...TRIAGE.map((step) => el('li', { text: step })));
    $('safety').replaceChildren(...SAFETY.map((rule) => el('li', { text: rule })));
  }

  /* ---------- theme and views ---------- */

  function applyTheme() {
    const root = document.documentElement;
    if (state.theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', state.theme);
    $('theme-toggle').textContent = 'Theme: ' + state.theme;
  }

  function cycleTheme() {
    state.theme = THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length];
    saveState();
    applyTheme();
  }

  function positionIndicator() {
    const active = document.querySelector('.modes [aria-selected="true"]');
    const indicator = $('mode-indicator');
    if (!active) return;
    indicator.style.width = active.offsetWidth + 'px';
    indicator.style.transform = 'translateX(' + active.offsetLeft + 'px)';
    active.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  }

  function switchView(name) {
    if (!VIEWS.includes(name)) return;
    const apply = () => {
      state.view = name;
      for (const view of VIEWS) {
        $('view-' + view).hidden = view !== name;
        const tab = document.querySelector('[data-view="' + view + '"]');
        if (tab) tab.setAttribute('aria-selected', String(view === name));
      }
      positionIndicator();
    };
    if (document.startViewTransition && !reduceMotion()) document.startViewTransition(apply);
    else apply();
  }

  /* ---------- wiring ---------- */

  function bindEvents() {
    document.querySelectorAll('[data-view]').forEach((tab) => {
      tab.addEventListener('click', () => switchView(tab.dataset.view));
    });
    $('theme-toggle').addEventListener('click', cycleTheme);
    $('clear-signals').addEventListener('click', clearSignals);

    let askTimer = null;
    $('ask-input').addEventListener('input', () => {
      clearTimeout(askTimer);
      askTimer = setTimeout(() => { switchView('ask'); runAsk(); }, DEBOUNCE_MS);
    });
    $('ask-form').addEventListener('submit', (event) => { event.preventDefault(); switchView('ask'); runAsk(); });

    $('lab-sample').addEventListener('click', loadLabSample);
    $('lab-analyze').addEventListener('click', runLabAnalysis);
    $('lab-engine').addEventListener('change', (event) => { state.lab.engine = event.target.value; });

    $('cmd-search').addEventListener('input', (event) => { state.commands.query = event.target.value; renderCommands(); });
    $('cmd-engine').addEventListener('change', (event) => { state.commands.engine = event.target.value; renderCommands(); });
    $('cmd-risk').addEventListener('change', (event) => { state.commands.risk = event.target.value; renderCommands(); });

    $('atlas-search').addEventListener('input', (event) => { state.atlas.query = event.target.value; renderAtlas(); });
    $('atlas-engine').addEventListener('change', (event) => { state.atlas.engine = event.target.value; renderAtlas(); });
    $('atlas-category').addEventListener('change', (event) => { state.atlas.category = event.target.value; renderAtlas(); });

    const dialog = $('dialog');
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

    window.addEventListener('resize', positionIndicator);
    document.addEventListener('keydown', (event) => {
      const active = document.activeElement;
      const typing = active && /INPUT|TEXTAREA|SELECT/.test(active.tagName);
      if (event.key === '/' && !typing && !dialog.open) {
        event.preventDefault();
        switchView('ask');
        $('ask-input').focus();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        switchView('ask');
        $('ask-input').focus();
      }
    });
  }

  function init() {
    loadSavedState();
    applyTheme();

    fillSelect($('lab-engine'), DBT.engineOrder.map((id) => [id, engineName(id)]));
    $('lab-engine').value = state.lab.engine;
    const engineChoices = [['all', 'All engines']].concat(DBT.engineOrder.map((id) => [id, engineName(id)]));
    fillSelect($('cmd-engine'), engineChoices);
    fillSelect($('atlas-engine'), engineChoices);
    fillSelect($('atlas-category'), [['all', 'All areas']].concat(DBT.categories().map((name) => [name, name])));

    bindEvents();
    bindSplitter();
    applySplit(state.split);
    renderProtocol();
    renderExamples();
    renderEngines();
    renderSignals();
    renderHypotheses();
    renderCommands();
    renderAtlas();
    switchView('workbench');

    const hashId = location.hash.slice(1);
    if (hashId && DBT.issues.some((issue) => issue.id === hashId)) openIssue(hashId);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
