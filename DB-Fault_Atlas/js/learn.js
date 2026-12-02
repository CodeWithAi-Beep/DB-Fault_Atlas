/*
 * Learning content per engine, built from data in the app: engine overview, the issue catalogue, safe-check
 * order and the documentation section names. Pure logic, no DOM.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  const SENTENCE_BREAK = /(?<=[.!?])\s+/;
  const MAX_WATCH_ITEMS = 3;
  const SEVERITY_ORDER = { Critical: 0, High: 1, Medium: 2, Low: 3 };

  /* The first sentence of a text, which is the plain-language idea behind it. */
  DBT.plainSentence = function plainSentence(text) {
    const first = String(text || '').split(SENTENCE_BREAK)[0] || '';
    return first.trim();
  };

  /* Splits an engine's internals paragraph into short points for a beginner. */
  DBT.internalsPoints = function internalsPoints(text) {
    return String(text || '').split(SENTENCE_BREAK).map((part) => part.trim()).filter(Boolean);
  };

  function bySeverityThenTitle(a, b) {
    const rankA = SEVERITY_ORDER[a.severity] === undefined ? 9 : SEVERITY_ORDER[a.severity];
    const rankB = SEVERITY_ORDER[b.severity] === undefined ? 9 : SEVERITY_ORDER[b.severity];
    return rankA - rankB || a.title.localeCompare(b.title);
  }

  function conceptFor(issue, engineId) {
    const checks = DBT.checksFor(issue, engineId);
    return {
      issueId: issue.id,
      title: issue.title,
      severity: issue.severity,
      category: issue.category,
      idea: DBT.plainSentence(issue.mechanism) || issue.summary,
      watchFor: (issue.symptoms || []).slice(0, MAX_WATCH_ITEMS),
      firstCheck: checks.length ? checks[0].title : null,
      firstFix: issue.fixes.length ? issue.fixes[0].title : null
    };
  }

  /* Everything the Learn view shows for one engine. Returns null for an unknown engine. */
  DBT.lessonsFor = function lessonsFor(engineId) {
    const engine = DBT.engines[engineId];
    if (!engine) return null;
    const concepts = DBT.issuesFor(engineId).slice().sort(bySeverityThenTitle)
      .map((issue) => conceptFor(issue, engineId));
    return {
      engineId,
      name: engine.name,
      family: engine.family,
      overview: DBT.internalsPoints(engine.internals),
      whereToLook: engine.start,
      sources: (DBT.ENGINE_SOURCES && DBT.ENGINE_SOURCES[engineId]) || [],
      concepts
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
