/* Learn and Flow views. DOM APIs only; shared helpers come from DBT.ui (set up in app.js). */
(function () {
  'use strict';

  const DBT = window.DBT;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const FLOW_LIMIT = 12;
  const TEXT_BASELINE = 14;
  const EDGE_LABEL_LIFT = 6;
  const SEVERITY_RANK = { Critical: 0, High: 1, Medium: 2, Low: 3 };
  const KIND_TEXT = {
    start: 'Start', symptom: 'Symptoms', check: 'Safe check (read-only)', decision: 'Decision', cause: 'Likely cause',
    fix: 'Fix option (risk shown)', escalate: 'Escalate', step: 'Step', end: 'Outcome', client: 'Application or client',
    server: 'Server component', process: 'Process or worker', storage: 'Storage on disk', replica: 'Replica or standby',
    cloud: 'Managed or control service'
  };
  const FLOW_KINDS = [['issue', 'Issue diagnosis'], ['architecture', 'Engine architecture'], ['concept', 'Core concept']];

  const LEVELS = [['beginner', 'Beginner'], ['advanced', 'Advanced']];

  const state = {
    learn: { engine: 'postgres', filter: '', level: 'beginner' },
    flow: { kind: 'issue', query: '', engine: 'all', itemId: null }
  };

  const ui = () => DBT.ui;
  const $ = (id) => document.getElementById(id);
  const bySeverity = (a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) || a.title.localeCompare(b.title);

  /* ---------- SVG drawing ---------- */

  function svgEl(tag, attrs, ...kids) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, String(value)));
    kids.forEach((kid) => { if (kid) node.appendChild(kid); });
    return node;
  }

  function svgText(content, x, y, cls) {
    const node = svgEl('text', { x, y, class: cls, 'text-anchor': 'middle' });
    node.textContent = content;
    return node;
  }

  function edgeGroup(edge, byId, layout) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return null;
    const x1 = from.x + from.w / 2;
    const y1 = from.y + from.h;
    const x2 = to.x + to.w / 2;
    const y2 = to.y;
    const mid = (y1 + y2) / 2;
    const path = svgEl('path', { d: 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + mid + ' ' + x2 + ',' + mid + ' ' + x2 + ',' + y2, class: 'flow-edge', 'marker-end': 'url(#flow-arrow)' });
    if (!edge.label) return path;
    const label = svgText(edge.label, (x1 + x2) / 2, mid - EDGE_LABEL_LIFT, 'flow-edge-label');
    return svgEl('g', { class: 'flow-edge-group' }, path, label);
  }

  function nodeGroup(node, layout) {
    const centerX = node.x + node.w / 2;
    const labelLines = node.lines.label.map((line, index) =>
      svgText(line, centerX, node.y + layout.padY + TEXT_BASELINE + index * layout.lineHeight, 'flow-label'));
    const subLines = node.lines.sub.map((line, index) =>
      svgText(line, centerX, node.y + layout.padY + TEXT_BASELINE + (node.lines.label.length + index) * layout.lineHeight, 'flow-sub'));
    return svgEl('g', { class: 'flow-node flow-' + node.kind },
      svgEl('rect', { x: node.x, y: node.y, width: node.w, height: node.h, rx: 10 }),
      ...labelLines, ...subLines);
  }

  function flowSvg(layout, title) {
    const byId = new Map(layout.nodes.map((node) => [node.id, node]));
    const defs = svgEl('defs', {}, svgEl('marker', { id: 'flow-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
      svgEl('path', { d: 'M0,0 L10,5 L0,10 z', class: 'flow-arrow' })));
    const edges = layout.edges.map((edge) => edgeGroup(edge, byId, layout)).filter(Boolean);
    const nodes = layout.nodes.map((node) => nodeGroup(node, layout));
    return svgEl('svg', { viewBox: '0 0 ' + layout.width + ' ' + layout.height, role: 'img', 'aria-label': title, class: 'flow-svg' }, defs, ...edges, ...nodes);
  }

  function outline(layout) {
    const ordered = layout.nodes.slice().sort((a, b) => a.y - b.y || a.x - b.x);
    return ordered.map((node) => ui().el('li', { class: 'flow-step flow-' + node.kind },
      ui().el('strong', { text: KIND_TEXT[node.kind] + ': ' }), node.label,
      node.kind === 'fix' && node.sub ? ' (risk: ' + node.sub + ')' : ''));
  }

  /* Legend lists only the kinds that appear in this drawing. */
  function legend(layout) {
    const present = new Set(layout.nodes.map((node) => node.kind));
    return ui().el('ul', { class: 'flow-legend' }, Object.keys(KIND_TEXT).filter((kind) => present.has(kind)).map((kind) =>
      ui().el('li', { class: 'flow-' + kind }, ui().el('span', { class: 'flow-swatch', 'aria-hidden': 'true' }), KIND_TEXT[kind])));
  }

  /* Draws any chart (issue, architecture or concept) into the canvas below the topic list. */
  function drawChart(canvasId, titleId, outlineId, graph, title) {
    const canvas = $(canvasId);
    if (!graph) {
      canvas.replaceChildren(ui().el('p', { class: 'muted', text: 'No chart is available for this item yet.' }));
      return;
    }
    const layout = DBT.layoutFlow(graph);
    if (titleId) $(titleId).textContent = title;
    if (outlineId) $(outlineId).replaceChildren(...outline(layout));
    canvas.replaceChildren(flowSvg(layout, 'Flowchart: ' + title), legend(layout));
  }

  /* ---------- Learn ---------- */

  function deepDiveBlock(concept) {
    const h = ui().el;
    if (state.learn.level !== 'advanced' || !concept.deepDive || !concept.deepDive.length) return null;
    return h('div', { class: 'deep-dive' },
      h('h4', { class: 'learn-sub', text: 'Advanced: how real engines do it' }),
      h('ul', { class: 'learn-points' }, concept.deepDive.map((point) => h('li', { text: point }))));
  }

  function conceptCard(concept, index) {
    const h = ui().el;
    return h('article', { class: 'learn-card reveal', style: '--i:' + Math.min(index, 12) },
      h('h3', { text: concept.title }),
      h('p', {}, h('strong', { text: 'In plain words: ' }), concept.plain),
      h('p', { class: 'muted', text: 'Think of it as: ' + concept.analogy }),
      h('h4', { class: 'learn-sub', text: 'Key points' }),
      h('ul', { class: 'learn-points' }, concept.points.map((point) => h('li', { text: point }))),
      deepDiveBlock(concept),
      h('h4', { class: 'learn-sub', text: 'Common mistakes' }),
      h('ul', { class: 'learn-points' }, concept.mistakes.map((item) => h('li', { text: item }))),
      h('p', { class: 'muted', text: 'Read next: ' + concept.sources.join('; ') }),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn-ghost', text: 'Draw as flowchart', onclick: () => openFlow('concept', concept.id) })));
  }

  function issueCard(concept, index) {
    const h = ui().el;
    return h('article', { class: 'learn-card reveal', style: '--i:' + Math.min(index, 12) },
      h('div', { class: 'hyp-top' }, ui().badge(concept.severity), h('span', { class: 'hyp-cat', text: concept.category })),
      h('h3', { text: concept.title }),
      h('p', {}, h('strong', { text: 'The idea: ' }), concept.idea),
      concept.watchFor.length ? h('p', { class: 'muted', text: 'You will notice: ' + concept.watchFor.join('; ') }) : null,
      concept.firstCheck ? h('p', { class: 'learn-next', text: 'First check: ' + concept.firstCheck }) : null,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn-ghost', text: 'Draw as flowchart', onclick: () => openFlow('issue', concept.issueId) }),
        h('button', { type: 'button', class: 'btn-ghost', text: 'Full steps', onclick: () => ui().openIssue(concept.issueId) })));
  }

  function renderLearnSources(lessons) {
    const h = ui().el;
    const names = lessons.sources.length ? lessons.sources : ['Official documentation for this engine'];
    $('learn-docs').replaceChildren(h('p', { class: 'muted', text: 'Read these official sections next, in this order:' }),
      h('ol', { class: 'learn-points' }, names.map((name) => h('li', { text: name }))));
  }

  function renderLearn() {
    const lessons = DBT.lessonsFor(state.learn.engine);
    if (!lessons) return;
    const filter = state.learn.filter.trim().toLowerCase();
    const concepts = lessons.concepts.filter((concept) => !filter ||
      (concept.title + ' ' + concept.idea + ' ' + concept.category).toLowerCase().indexOf(filter) !== -1);
    $('learn-title').textContent = lessons.name;
    $('learn-family').textContent = lessons.family + ' · ' + lessons.concepts.length + ' known issue(s)';
    $('learn-overview').replaceChildren(...lessons.overview.map((point) => ui().el('li', { text: point })));
    $('learn-where').textContent = lessons.whereToLook;
    renderLearnSources(lessons);
    renderArchitecture(lessons.engineId);
    $('learn-arch-open').onclick = () => openFlow('architecture', lessons.engineId);
    $('learn-count').textContent = concepts.length + ' issue(s) shown' + (filter ? ' for "' + state.learn.filter.trim() + '"' : '');
    $('learn-concepts').replaceChildren(...(concepts.length
      ? concepts.map(issueCard)
      : [ui().el('p', { class: 'muted', text: 'No issue matches that filter. Clear it to see all of them.' })]));
  }

  function renderArchitecture(engineId) {
    drawChart('learn-arch', null, null, DBT.architectureFlow(engineId), DBT.engines[engineId].name + ' architecture');
  }

  function renderCoreIdeas() {
    const h = ui().el;
    $('learn-level').replaceChildren(...LEVELS.map(([level, label]) => h('button', {
      type: 'button',
      class: 'flow-kind' + (state.learn.level === level ? ' is-active' : ''),
      'aria-pressed': String(state.learn.level === level),
      text: label,
      onclick: () => { state.learn.level = level; renderCoreIdeas(); }
    })));
    $('learn-core').replaceChildren(...DBT.CONCEPTS.map(conceptCard));
  }

  function openLearn(engineId) {
    state.learn.engine = engineId;
    state.learn.filter = '';
    $('learn-filter').value = '';
    $('learn-engine').value = engineId;
    ui().switchView('learn');
  }

  /* ---------- Flow ---------- */

  function issueEngine(issue, selected) {
    if (selected !== 'all' && DBT.appliesTo(issue, selected)) return selected;
    return DBT.engineOrder.find((id) => DBT.appliesTo(issue, id));
  }

  function issueItems(query, engine) {
    let issues;
    if (!query) {
      issues = (engine === 'all' ? DBT.issues.slice() : DBT.issuesFor(engine).slice()).sort(bySeverity);
    } else {
      try {
        issues = DBT.search(query, engine === 'all' ? {} : { engine }).issues.map((hit) => hit.item);
      } catch (err) {
        issues = [];
      }
      issues = issues.filter((issue) => engine === 'all' || DBT.appliesTo(issue, engine));
    }
    return issues.slice(0, FLOW_LIMIT).map((issue) => ({
      id: issue.id,
      title: issue.title,
      sub: issue.severity + ' · ' + issue.category,
      build: () => DBT.buildFlow(issue, issueEngine(issue, engine))
    }));
  }

  function architectureItems(query, engine) {
    const needle = query.toLowerCase();
    return DBT.engineOrder
      .filter((id) => engine === 'all' || id === engine)
      .filter((id) => !needle || (DBT.engines[id].name + ' ' + DBT.engines[id].family).toLowerCase().indexOf(needle) !== -1)
      .map((id) => ({ id, title: DBT.engines[id].name, sub: DBT.engines[id].family + ' · architecture', build: () => DBT.architectureFlow(id) }));
  }

  function conceptItems(query) {
    const needle = query.toLowerCase();
    return DBT.CONCEPTS
      .filter((concept) => !needle || (concept.title + ' ' + concept.plain).toLowerCase().indexOf(needle) !== -1)
      .map((concept) => ({ id: concept.id, title: concept.title, sub: 'Core concept', build: () => DBT.conceptFlow(concept.id) }));
  }

  function chartItems() {
    const { kind, engine } = state.flow;
    const query = state.flow.query.trim();
    if (kind === 'architecture') return architectureItems(query, engine);
    if (kind === 'concept') return conceptItems(query);
    return issueItems(query, engine);
  }

  function choiceButton(item) {
    const active = item.id === state.flow.itemId;
    return ui().el('button', {
      type: 'button',
      class: 'flow-choice' + (active ? ' is-active' : ''),
      'aria-pressed': String(active),
      onclick: () => { state.flow.itemId = item.id; renderFlow(); }
    }, ui().el('span', { class: 'flow-choice-title', text: item.title }), ui().el('span', { class: 'flow-choice-sub', text: item.sub }));
  }

  function renderKindButtons() {
    $('flow-kinds').replaceChildren(...FLOW_KINDS.map(([kind, label]) => ui().el('button', {
      type: 'button',
      class: 'flow-kind' + (state.flow.kind === kind ? ' is-active' : ''),
      'aria-pressed': String(state.flow.kind === kind),
      text: label,
      onclick: () => { state.flow.kind = kind; state.flow.itemId = null; renderFlow(); }
    })));
  }

  function renderFlow() {
    renderKindButtons();
    const items = chartItems();
    if (!items.some((item) => item.id === state.flow.itemId)) state.flow.itemId = items.length ? items[0].id : null;
    $('flow-count').textContent = items.length
      ? items.length + ' item(s). Choose one to draw.'
      : 'Nothing matches. Try a symptom or error code, an engine name, or a concept such as "replication".';
    $('flow-choices').replaceChildren(...items.map(choiceButton));
    const chosen = items.find((item) => item.id === state.flow.itemId);
    if (!chosen) {
      $('flow-title').textContent = '';
      $('flow-outline').replaceChildren();
      $('flow-canvas').replaceChildren(ui().el('p', { class: 'muted', text: 'Pick an item above to draw its flowchart.' }));
      return;
    }
    drawChart('flow-canvas', 'flow-title', 'flow-outline', chosen.build(), chosen.title);
  }

  function openFlow(kind, itemId) {
    state.flow.kind = kind;
    state.flow.query = '';
    state.flow.engine = 'all';
    state.flow.itemId = itemId || null;
    $('flow-input').value = '';
    $('flow-engine').value = 'all';
    ui().switchView('flow');
  }

  /* ---------- wiring ---------- */

  function init() {
    const h = ui();
    h.fillSelect($('learn-engine'), DBT.engineOrder.map((id) => [id, h.engineName(id)]));
    h.fillSelect($('flow-engine'), [['all', 'All engines']].concat(DBT.engineOrder.map((id) => [id, h.engineName(id)])));
    $('learn-engine').value = state.learn.engine;
    $('learn-engine').addEventListener('change', (event) => openLearn(event.target.value));
    $('learn-filter').addEventListener('input', (event) => { state.learn.filter = event.target.value; renderLearn(); });
    $('learn-reference').addEventListener('click', () => {
      DBT.reference.openEngine(state.learn.engine);
      h.switchView('reference');
    });
    $('flow-input').addEventListener('input', (event) => { state.flow.query = event.target.value; state.flow.itemId = null; renderFlow(); });
    $('flow-engine').addEventListener('change', (event) => { state.flow.engine = event.target.value; state.flow.itemId = null; renderFlow(); });
    renderCoreIdeas();
  }

  DBT.views = { init, renderLearn, renderFlow, openLearn, openFlow };
})();
