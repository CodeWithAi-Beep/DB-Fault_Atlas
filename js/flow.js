/*
 * Flowchart model for one issue: symptom -> safe checks -> causes -> fix options -> escalation.
 * buildFlow returns nodes and edges; layoutFlow places them in bands (rows) for drawing.
 * Pure logic, no DOM.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  const MAX_CHECKS = 6;
  const MAX_CAUSES = 6;
  const CAUSE_COLUMNS = 3;
  const CANVAS_WIDTH = 780;
  const CANVAS_PAD = 20;
  const NODE_GAP = 18;
  const BAND_GAP = 40;
  const SINGLE_WIDTH = 420;
  const LINE_HEIGHT = 18;
  const NODE_PAD_Y = 12;
  const CHARS_PER_PX = 0.56;
  const FONT_PX = 13;
  const MAX_LINES = 3;
  const MIN_NODE_HEIGHT = 44;
  const MIN_CHARS = 8;

  /* Builds the ordered flow for an issue. Bands are groups drawn on one row: single nodes or several siblings. */
  DBT.buildFlow = function buildFlow(issue, engineId) {
    const checks = DBT.checksFor(issue, engineId).slice(0, MAX_CHECKS);
    const causes = (issue.causes || []).slice(0, MAX_CAUSES);
    const fixes = issue.fixes || [];
    const nodes = [];
    const bands = [];
    const add = (node) => { nodes.push(node); return node; };
    const single = (node) => { bands.push([add(node)]); };

    single({ id: 'start', kind: 'start', label: issue.title, sub: issue.severity + ' · ' + issue.category });
    single({ id: 'symptoms', kind: 'symptom', label: 'Confirm the symptoms', sub: (issue.symptoms || []).slice(0, 2).join('; ') || issue.mechanism });
    checks.forEach((check, index) => single({ id: 'check-' + index, kind: 'check', label: check.title, sub: 'Safe check ' + (index + 1) + ' of ' + checks.length }));
    if (causes.length) {
      single({ id: 'decide-cause', kind: 'decision', label: 'Which cause fits the evidence?' });
      bands.push(causes.map((cause, index) => add({ id: 'cause-' + index, kind: 'cause', label: cause })));
    }
    if (fixes.length) {
      single({ id: 'decide-fix', kind: 'decision', label: 'Pick the lowest-risk fix that fits' });
      bands.push(fixes.map((fix, index) => add({ id: 'fix-' + index, kind: 'fix', label: fix.title, sub: fix.risk })));
    }
    single({ id: 'escalate', kind: 'escalate', label: 'Still unresolved?', sub: issue.escalate });

    const edges = [];
    for (let band = 0; band < bands.length - 1; band += 1) {
      const from = bands[band];
      const to = bands[band + 1];
      if (from.length !== 1 && to.length !== 1) continue;
      from.forEach((source) => to.forEach((target) => edges.push({ from: source.id, to: target.id })));
    }
    return { issueId: issue.id, nodes, edges, bands };
  };

  /* Greedy word wrap with a line limit; the last line gets an ellipsis when text is cut. */
  DBT.wrapLabel = function wrapLabel(text, maxChars, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';
    words.forEach((word) => {
      const candidate = current ? current + ' ' + word : word;
      if (candidate.length <= maxChars) { current = candidate; return; }
      if (current) lines.push(current);
      current = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
    });
    if (current) lines.push(current);
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].slice(0, Math.max(0, maxChars - 1)) + '…';
    return kept;
  };

  function nodeLines(node, width) {
    const maxChars = Math.max(MIN_CHARS, Math.floor((width - 2 * NODE_GAP) / (FONT_PX * CHARS_PER_PX)));
    const label = DBT.wrapLabel(node.label, maxChars, MAX_LINES);
    const sub = node.sub ? DBT.wrapLabel(node.sub, maxChars, 2) : [];
    return { label, sub };
  }

  /* Places nodes on a canvas. Returns {width, height, nodes: [{...node, x, y, w, h, lines}], edges}. */
  DBT.layoutFlow = function layoutFlow(flow) {
    const placed = new Map();
    let y = CANVAS_PAD;
    flow.bands.forEach((band) => {
      const columns = band.length === 1 ? 1 : Math.min(band.length, CAUSE_COLUMNS);
      const width = band.length === 1 ? SINGLE_WIDTH : (CANVAS_WIDTH - 2 * CANVAS_PAD - (columns - 1) * NODE_GAP) / columns;
      const rows = [];
      for (let start = 0; start < band.length; start += columns) rows.push(band.slice(start, start + columns));
      rows.forEach((row) => {
        const sized = row.map((node) => {
          const lines = nodeLines(node, width);
          const lineCount = lines.label.length + lines.sub.length;
          const h = Math.max(MIN_NODE_HEIGHT, lineCount * LINE_HEIGHT + 2 * NODE_PAD_Y);
          return { node, lines, h };
        });
        const rowHeight = Math.max(...sized.map((item) => item.h));
        const rowWidth = row.length * width + (row.length - 1) * NODE_GAP;
        const left = (CANVAS_WIDTH - rowWidth) / 2;
        sized.forEach((item, index) => {
          placed.set(item.node.id, { ...item.node, x: left + index * (width + NODE_GAP), y, w: width, h: rowHeight, lines: item.lines });
        });
        y += rowHeight + NODE_GAP;
      });
      y += BAND_GAP - NODE_GAP;
    });
    const height = y - BAND_GAP + CANVAS_PAD;
    return {
      width: CANVAS_WIDTH, height, lineHeight: LINE_HEIGHT, padY: NODE_PAD_Y,
      nodes: [...placed.values()], edges: flow.edges.map((edge) => ({ ...edge }))
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
