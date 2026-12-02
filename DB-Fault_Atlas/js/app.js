/* Fault Atlas UI. DOM APIs only (no innerHTML), so pasted or stored text is never parsed as markup. */
(function () {
  'use strict';

  const DBT = window.DBT;
  const STORE_KEY = 'faultatlas.v3';
  const VIEWS = ['home', 'engine', 'ask', 'learn', 'flow', 'lab', 'commands', 'journal', 'atlas', 'protocol', 'reference'];
  const DIGIT_VIEWS = ['home', 'ask', 'learn', 'flow', 'lab', 'commands', 'journal', 'atlas', 'protocol'];
  const TAB_FOR_VIEW = { engine: 'home' };
  const THEMES = ['auto', 'light', 'dark'];
  const RISK_CLASS = { 'Read-only': 'risk-safe', 'Changes state': 'risk-caution', 'Destructive': 'risk-approval', 'Safe': 'risk-safe', 'Caution': 'risk-caution', 'DBA approval': 'risk-approval' };
  const SEVERITY_RANK = { Critical: 0, High: 1, Medium: 2, Low: 3 };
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
  const MAX_COMMANDS_SHOWN = 200;
  const DEBOUNCE_MS = 120;
  const TOAST_MS = 1800;
  const COUNT_MS = 700;

  const TRIAGE = window.DB_TRIAGE || [];
  const SAFETY = window.DB_SAFETY || [];

  const state = {
    view: 'home',
    engine: 'postgres',
    theme: 'auto',
    ask: { query: '' },
    enginePage: { query: '' },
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
      if (THEMES.includes(saved.theme)) state.theme = saved.theme;
    } catch (err) {
      /* storage unavailable or corrupt: keep defaults */
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ engine: state.engine, theme: state.theme }));
    } catch (err) {
      /* ignore: state simply will not persist */
    }
  }

  /* ---------- troubleshooting steps (shared by the engine page and the full view) ---------- */

  function resolveEngineFor(issue) {
    if (DBT.appliesTo(issue, state.engine)) return state.engine;
    return DBT.engineOrder.find((engineId) => DBT.appliesTo(issue, engineId)) || state.engine;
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
    const lines = [
      'DATABASE ESCALATION: ' + issue.title,
      'Severity: ' + issue.severity,
      'Engine: ' + engineName(engineId),
      'Prepared: ' + new Date().toLocaleString(),
      '',
      'Summary: ' + issue.summary,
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

  function stepsBlock(issue, engineId) {
    const checks = DBT.checksFor(issue, engineId);
    const copyButton = el('button', { class: 'btn-ghost', type: 'button', text: 'Copy escalation summary' });
    copyButton.addEventListener('click', () => copyText(buildEscalation(issue, engineId), 'Escalation summary copied'));
    const symptoms = issue.symptoms || [];
    return el('details', { class: 'steps' },
      el('summary', { text: 'Troubleshooting steps: ' + checks.length + ' safe check(s), ' + issue.fixes.length + ' fix option(s)' }),
      el('div', { class: 'steps-body' },
        el('h4', { text: '1. Confirm the symptom' }),
        symptoms.length ? el('ul', {}, symptoms.map((symptom) => el('li', { text: symptom }))) : el('p', { class: 'muted', text: issue.mechanism }),
        issue.errors.length ? el('h4', { text: '2. Match the error text' }) : null,
        issue.errors.length ? el('ul', { class: 'errors' }, issue.errors.map((error) => el('li', {}, el('code', { text: error })))) : null,
        el('h4', { text: '3. Run the safe checks (read-only, tick as you go)' }),
        checkBlocks(issue, engineId),
        el('h4', { text: '4. Likely causes' }),
        el('ul', {}, issue.causes.map((cause) => el('li', { text: cause }))),
        el('h4', { text: '5. Fix options, lowest risk first' }),
        el('p', { class: 'muted', text: 'Safe = read-only or reversible. Caution = changes config or data, test first. DBA approval = destructive or hard to undo.' }),
        issue.fixes.map(fixBlock),
        el('h4', { text: '6. Escalate if still unresolved' }),
        el('p', { text: issue.escalate }),
        el('div', { class: 'actions' }, copyButton)
      ));
  }

  /* ---------- full issue view (dialog) ---------- */

  function buildDetail(issue, engineId) {
    const engine = DBT.engines[engineId];
    const closeButton = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '×' });
    closeButton.addEventListener('click', () => $('dialog').close());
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
      issue.errors.length ? section('Error signatures',
        el('ul', { class: 'errors' }, issue.errors.map((error) => el('li', {}, el('code', { text: error }))))) : null,
      section('Safe checks (read-only, tick as you go)', checkBlocks(issue, engineId)),
      section('Likely causes', el('ul', {}, issue.causes.map((cause) => el('li', { text: cause })))),
      section('Fix options, lowest risk first', issue.fixes.map(fixBlock)),
      section('Escalate', el('p', { text: issue.escalate }))
    );
  }

  function openIssue(issueId) {
    const issue = DBT.issues.find((item) => item.id === issueId);
    if (!issue) return;
    const dialog = $('dialog');
    dialog.replaceChildren(buildDetail(issue, resolveEngineFor(issue)));
    if (!dialog.open) dialog.showModal();
  }

  /* ---------- engine page: common issues and search for one engine ---------- */

  function bySeverity(a, b) {
    const rankA = SEVERITY_RANK[a.severity] === undefined ? 9 : SEVERITY_RANK[a.severity];
    const rankB = SEVERITY_RANK[b.severity] === undefined ? 9 : SEVERITY_RANK[b.severity];
    return rankA - rankB || a.title.localeCompare(b.title);
  }

  /* Empty query: every issue for the engine, most severe first. Otherwise: search results, best match first. */
  function engineIssues(engineId, query) {
    if (!query.trim()) return DBT.issuesFor(engineId).slice().sort(bySeverity);
    let hits = [];
    try {
      hits = DBT.search(query, { engine: engineId }).issues;
    } catch (err) {
      hits = [];
    }
    return hits.map((hit) => hit.item).filter((issue) => DBT.appliesTo(issue, engineId));
  }

  function engineIssueCard(issue, index) {
    return el('article', { class: 'eng-issue reveal', style: '--i:' + Math.min(index, 12) },
      el('div', { class: 'hyp-top' }, badge(issue.severity), el('span', { class: 'hyp-cat', text: issue.category })),
      el('h3', { class: 'hit-title' },
        el('button', { class: 'link', type: 'button', onclick: () => openIssue(issue.id), text: issue.title })),
      el('p', { class: 'hyp-mech', text: issue.summary }),
      stepsBlock(issue, state.engine));
  }

  function renderEnginePage() {
    const engine = DBT.engines[state.engine];
    if (!engine) return;
    const query = state.enginePage.query;
    const items = engineIssues(state.engine, query);
    $('engine-title').textContent = engine.name;
    $('engine-family').textContent = engine.family + ' · ' + DBT.issuesFor(state.engine).length + ' known issues';
    $('engine-internals').textContent = engine.internals;
    $('engine-count').textContent = query.trim()
      ? items.length + ' issue(s) match "' + query.trim() + '", best match first'
      : items.length + ' common issue(s), most severe first';
    $('engine-results').replaceChildren(...(items.length
      ? items.map(engineIssueCard)
      : [el('div', { class: 'empty-state reveal', style: '--i:0' },
          el('h3', { text: 'No issue matches that' }),
          el('p', { text: 'Describe the symptom (slow, full, locked, down, lag), paste the error text, or name the part (replica, backup, index). Clear the search to see every issue for this engine.' }))]));
  }

  function openEngine(engineId) {
    state.engine = engineId;
    state.enginePage.query = '';
    $('engine-search').value = '';
    saveState();
    switchView('engine');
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
      el('p', { text: finding.detail }));
  }

  function renderLabResults() {
    const box = $('lab-results');
    const result = state.lab.result;
    if (!result) {
      box.replaceChildren();
      return;
    }
    const summary = 'Parsed ' + result.parsed.rows + ' table row(s), ' + result.parsed.keys + ' key/value line(s)'
      + (result.parsed.json ? ', valid JSON' : '') + '. ' + result.findings.length + ' rule(s) reported.';
    box.replaceChildren(
      el('p', { class: 'muted', text: summary }),
      result.findings.length
        ? result.findings.map(findingCard)
        : el('p', { class: 'empty', text: 'No rule fired. Try the matching command for this engine, or search the engine page for the symptom.' })
    );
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

  function openEngineCommands(engineId) {
    state.commands.engine = engineId;
    $('cmd-engine').value = engineId;
    switchView('commands');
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

  /* ---------- journal, report and saving ---------- */

  function renderJournal() {
    const notes = DBT.journal.list();
    $('note-count').textContent = notes.length + ' note(s) saved on this computer';
    $('note-list').replaceChildren(...(notes.length
      ? notes.map((note, index) => {
          const remove = el('button', { class: 'btn-ghost small-btn', type: 'button', text: 'Delete' });
          remove.addEventListener('click', () => {
            DBT.journal.remove(note.id);
            renderJournal();
            toast('Note deleted');
          });
          return el('li', { class: 'note reveal', style: '--i:' + Math.min(index, 10) },
            el('div', { class: 'note-meta' },
              el('time', { datetime: new Date(note.time).toISOString(), text: new Date(note.time).toLocaleString() }),
              note.engine ? el('span', { class: 'chip', text: engineName(note.engine) }) : null),
            el('p', { class: 'note-text', text: note.text }),
            remove);
        })
      : [el('li', { class: 'empty', text: 'No notes yet. Write what you tried, what changed, and what you saw.' })]));
  }

  function addNote(event) {
    event.preventDefault();
    const box = $('note-text');
    const note = DBT.journal.add(box.value, state.engine);
    if (!note) {
      toast('Write something first');
      return;
    }
    box.value = '';
    renderJournal();
    toast('Note added');
  }

  function saveFile(fileName, content) {
    const host = window.chrome && window.chrome.webview;
    if (host) {
      host.postMessage(JSON.stringify({ type: 'save-file', fileName, content }));
      return;
    }
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const link = el('a', { href: url, download: fileName });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function saveReport() {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const query = state.enginePage.query;
    const text = DBT.buildReport({
      engineId: state.engine,
      query,
      issues: engineIssues(state.engine, query),
      notes: DBT.journal.list()
    });
    saveFile('fault-atlas-report-' + stamp + '.md', text);
  }

  function handleHostMessage(event) {
    let message = event.data;
    if (typeof message === 'string') {
      try {
        message = JSON.parse(message);
      } catch (err) {
        return;
      }
    }
    if (!message) return;
    if (message.type === 'saved') toast('Report saved');
    else if (message.type === 'cancelled') toast('Save cancelled');
    else if (message.type === 'error') toast('Could not save: ' + message.message);
  }

  function openShortcuts() {
    const dialog = $('shortcuts');
    $('shortcut-list').replaceChildren(...DBT.SHORTCUTS.flatMap((item) => [
      el('dt', {}, el('kbd', { text: item.keys })),
      el('dd', { text: item.action })
    ]));
    if (!dialog.open) dialog.showModal();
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
    if (!active || !indicator) return;
    indicator.style.width = active.offsetWidth + 'px';
    indicator.style.transform = 'translateX(' + active.offsetLeft + 'px)';
    active.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  }

  /* ---------- home ---------- */

  function firstSentence(text) {
    const end = text.indexOf('. ');
    return end === -1 ? text : text.slice(0, end + 1);
  }

  function homeEngineCard(engineId, index) {
    const engine = DBT.engines[engineId];
    const stats = DBT.engineStats(engineId);
    const card = el('article', { class: 'home-card reveal', style: '--i:' + Math.min(index, 12) },
      el('div', { class: 'hyp-top' },
        el('span', { class: 'mono-badge', text: engine.short }),
        el('span', { class: 'hyp-cat', text: engine.family })),
      el('h3', { class: 'home-name', text: engine.name }),
      el('p', { class: 'home-blurb', text: firstSentence(engine.internals) }),
      el('div', { class: 'chips' },
        el('span', { class: 'chip', text: stats.hypotheses + ' issues' }),
        el('span', { class: 'chip', text: stats.rules + ' rules' }),
        el('span', { class: 'chip', text: stats.commands + ' commands' })),
      el('div', { class: 'home-actions' },
        el('button', { type: 'button', class: 'primary', text: 'Open issues', onclick: () => openEngine(engineId) }),
        el('button', { type: 'button', class: 'btn-ghost', text: 'Commands', onclick: () => openEngineCommands(engineId) })),
      el('details', { class: 'home-learn' },
        el('summary', { text: 'Learn how it works' }),
        el('p', { text: engine.internals }),
        el('p', { class: 'muted', text: 'Start here: ' + engine.start }),
        el('button', { type: 'button', class: 'btn-ghost', text: 'Learn this engine', onclick: () => DBT.views.openLearn(engineId) })));
    card.style.setProperty('--engine', engine.color);
    return card;
  }

  function renderHome() {
    $('home-stats').textContent = DBT.engineOrder.length + ' engines · ' + DBT.issues.length + ' issues · ' +
      DBT.rules.length + ' rules · ' + DBT.commands.length + ' commands';
    const groups = DBT.homeGroups().map((group) => el('section', { class: 'home-group', 'aria-labelledby': 'home-' + group.id },
      el('header', { class: 'home-group-head' },
        el('h3', { id: 'home-' + group.id, text: group.title }),
        el('p', { class: 'muted', text: group.blurb })),
      el('div', { class: 'home-grid' }, group.engines.map((id, index) => homeEngineCard(id, index)))));
    $('home-groups').replaceChildren(...groups);
  }

  /* ---------- views ---------- */

  function switchView(name) {
    if (!VIEWS.includes(name)) return;
    const apply = () => {
      state.view = name;
      const tabName = TAB_FOR_VIEW[name] || name;
      for (const view of VIEWS) {
        $('view-' + view).hidden = view !== name;
      }
      document.querySelectorAll('[data-view]').forEach((tab) => {
        tab.setAttribute('aria-selected', String(tab.dataset.view === tabName));
      });
      positionIndicator();
      if (name === 'home') renderHome();
      if (name === 'engine') renderEnginePage();
      if (name === 'learn') DBT.views.renderLearn();
      if (name === 'flow') DBT.views.renderFlow();
      if (name === 'reference') DBT.reference.render();
      if (name === 'commands') renderCommands();
      if (name === 'journal') renderJournal();
      if (name === 'atlas') renderAtlas();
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
    $('save-report').addEventListener('click', saveReport);
    $('engine-back').addEventListener('click', () => switchView('home'));
    $('engine-commands').addEventListener('click', () => openEngineCommands(state.engine));
    $('engine-learn').addEventListener('click', () => DBT.views.openLearn(state.engine));
    $('engine-search').addEventListener('input', (event) => {
      state.enginePage.query = event.target.value;
      renderEnginePage();
    });
    $('engine-search-form').addEventListener('submit', (event) => event.preventDefault());
    $('note-form').addEventListener('submit', addNote);
    $('shortcuts-open').addEventListener('click', openShortcuts);
    $('shortcuts').addEventListener('click', (event) => {
      if (event.target === event.currentTarget || event.target.hasAttribute('data-close-shortcuts')) event.currentTarget.close();
    });
    if (window.chrome && window.chrome.webview) window.chrome.webview.addEventListener('message', handleHostMessage);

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
      const dialogOpen = dialog.open || $('shortcuts').open;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && key === 's') { event.preventDefault(); saveReport(); return; }
      if (mod && key === 'k') { event.preventDefault(); switchView('ask'); $('ask-input').focus(); return; }
      if (mod && key === 'n') { event.preventDefault(); switchView('journal'); $('note-text').focus(); return; }
      if (typing || dialogOpen || mod || event.altKey) return;
      if (event.key === '/') { event.preventDefault(); switchView('ask'); $('ask-input').focus(); return; }
      if (event.key === '?') { event.preventDefault(); openShortcuts(); return; }
      const index = Number(event.key) - 1;
      if (index >= 0 && index < DIGIT_VIEWS.length) switchView(DIGIT_VIEWS[index]);
    });
  }

  /* Shared helpers for the Learn and Flow views (js/views-learn-flow.js). */
  DBT.ui = { el, $, badge, copyText, fillSelect, engineName, openIssue, switchView };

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
    DBT.views.init();
    DBT.reference.init();
    renderProtocol();
    renderExamples();
    switchView('home');

    const hashId = location.hash.slice(1);
    if (hashId && DBT.issues.some((issue) => issue.id === hashId)) openIssue(hashId);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
