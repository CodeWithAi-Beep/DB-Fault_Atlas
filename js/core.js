/*
 * Fault Atlas core: registry, engine resolution, hypothesis scoring and evidence parsing.
 * No DOM access here, so this file can be loaded and tested in any JavaScript runtime.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  const CONTRADICTION_WEIGHT = 0.5;
  const LEGACY_ALL_SCOPE = 'all';
  const STRONG_FIT = 0.6;
  const PLAUSIBLE_FIT = 0.3;
  const RIVALS_COMPARED = 3;
  const LARGE_ROW_COUNT_CAP = 100000;

  DBT.engines = {};
  DBT.engineOrder = [];
  DBT.issues = [];
  DBT.rules = [];

  /* ---------- registration ---------- */

  function slugify(text) {
    return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function normalizeSignal(signal) {
    return {
      id: signal.id,
      label: signal.label || signal.id,
      w: typeof signal.w === 'number' ? signal.w : 1,
      group: signal.group || 'Observed'
    };
  }

  function signalsFromSymptoms(symptoms) {
    return symptoms.map((text) => ({
      id: 'sym:' + slugify(text),
      label: text,
      w: 1,
      group: 'Reported symptom'
    }));
  }

  function normalizeIssue(raw) {
    const symptoms = raw.symptoms || [];
    const signals = raw.signals
      ? raw.signals.map(normalizeSignal)
      : signalsFromSymptoms(symptoms);
    return Object.assign({}, raw, {
      mechanism: raw.mechanism || raw.summary || '',
      symptoms,
      errors: raw.errors || [],
      tags: raw.tags || [],
      causes: raw.causes || [],
      checks: raw.checks || {},
      fixes: raw.fixes || [],
      signals
    });
  }

  DBT.addEngines = function addEngines(list) {
    for (const engine of list) {
      if (!DBT.engines[engine.id]) DBT.engineOrder.push(engine.id);
      DBT.engines[engine.id] = engine;
    }
  };

  DBT.addIssues = function addIssues(list) {
    for (const raw of list) DBT.issues.push(normalizeIssue(raw));
  };

  DBT.addRules = function addRules(list) {
    for (const rule of list) DBT.rules.push(rule);
  };

  DBT.commands = [];
  DBT.addCommands = function addCommands(list) {
    for (const command of list) DBT.commands.push(Object.assign({ id: slugify(command.engine + '-' + command.name) }, command));
  };

  DBT.commandsFor = function commandsFor(engineId) {
    const chain = DBT.engineChain(engineId);
    return DBT.commands.filter((command) => chain.includes(command.engine));
  };

  /* Bridge: the original 26 issues from knowledge.js stay in the library. */
  if (Array.isArray(global.DB_ISSUES)) DBT.addIssues(global.DB_ISSUES);

  /* ---------- engine resolution (aliases such as Aurora or EDB inherit a base) ---------- */

  DBT.engineChain = function engineChain(engineId) {
    const profile = DBT.engines[engineId];
    if (!profile || !profile.base) return [engineId];
    return [engineId, profile.base];
  };

  function familyOf(engineId) {
    const profile = DBT.engines[engineId];
    return profile ? profile.family : 'Relational';
  }

  function isExcluded(item, engineId) {
    return Array.isArray(item.exclude) && item.exclude.includes(engineId);
  }

  DBT.appliesTo = function appliesTo(item, engineId) {
    if (isExcluded(item, engineId)) return false;
    const chain = DBT.engineChain(engineId);
    if (item.engines.includes(LEGACY_ALL_SCOPE)) {
      return familyOf(engineId) === 'Relational';
    }
    return item.engines.some((scope) => chain.includes(scope));
  };

  DBT.issuesFor = function issuesFor(engineId) {
    return DBT.issues.filter((issue) => DBT.appliesTo(issue, engineId));
  };

  DBT.rulesFor = function rulesFor(engineId) {
    const chain = DBT.engineChain(engineId);
    return DBT.rules.filter((rule) =>
      !isExcluded(rule, engineId) && rule.engines.some((scope) => chain.includes(scope))
    );
  };

  DBT.checksFor = function checksFor(issue, engineId) {
    const chain = DBT.engineChain(engineId);
    const output = [];
    for (const check of issue.checks.os || []) {
      output.push(Object.assign({ group: 'os' }, check));
    }
    const key = chain.find((candidate) => issue.checks[candidate]);
    if (key) {
      for (const check of issue.checks[key]) {
        output.push(Object.assign({ group: key }, check));
      }
    }
    return output;
  };

  DBT.categories = function categories() {
    const seen = new Set();
    for (const issue of DBT.issues) seen.add(issue.category);
    return [...seen].sort();
  };

  /* ---------- hypothesis scoring ---------- */

  DBT.signalsFor = function signalsFor(engineId) {
    const map = new Map();
    for (const issue of DBT.issuesFor(engineId)) {
      for (const signal of issue.signals) {
        if (!map.has(signal.id)) map.set(signal.id, signal);
      }
    }
    return [...map.values()];
  };

  function scoreIssue(issue, state) {
    let total = 0;
    let positive = 0;
    let negative = 0;
    const matched = [];
    const conflicts = [];
    const open = [];

    for (const signal of issue.signals) {
      total += signal.w;
      const value = state[signal.id];
      if (value === true) {
        positive += signal.w;
        matched.push(signal);
      } else if (value === false) {
        negative += signal.w * CONTRADICTION_WEIGHT;
        conflicts.push(signal);
      } else {
        open.push(signal);
      }
    }

    const raw = total > 0 ? (positive - negative) / total : 0;
    const fit = Math.max(0, Math.min(1, raw));
    return { issue, fit, total, matched, conflicts, open };
  }

  DBT.rank = function rank(engineId, state) {
    const scored = DBT.issuesFor(engineId).map((issue) => scoreIssue(issue, state));
    scored.sort((a, b) =>
      (b.fit - a.fit) ||
      (b.matched.length - a.matched.length) ||
      a.issue.title.localeCompare(b.issue.title)
    );
    return scored;
  };

  DBT.band = function band(fit) {
    if (fit >= STRONG_FIT) return 'Strong';
    if (fit >= PLAUSIBLE_FIT) return 'Plausible';
    if (fit > 0) return 'Weak';
    return 'No evidence';
  };

  function shareOf(ranked, signalId) {
    const signal = ranked.issue.signals.find((item) => item.id === signalId);
    return signal && ranked.total > 0 ? signal.w / ranked.total : 0;
  }

  /*
   * The discriminating check: among signals the leading hypothesis expects but nobody has
   * answered yet, pick the one that separates it most from its closest rivals.
   */
  DBT.nextCheck = function nextCheck(ranked) {
    if (ranked.length < 2) return null;
    const lead = ranked[0];
    if (lead.fit === 0) return null;
    const rivals = ranked.slice(1, 1 + RIVALS_COMPARED);
    let best = null;
    for (const signal of lead.open) {
      const leadShare = shareOf(lead, signal.id);
      const rivalShare = rivals.reduce((sum, rival) => sum + shareOf(rival, signal.id), 0) / rivals.length;
      const gap = leadShare - rivalShare;
      if (!best || gap > best.gap) best = { signal, gap, hypothesis: lead.issue };
    }
    return best && best.gap > 0 ? best : null;
  };

  /* ---------- evidence parsing (pasted command output) ---------- */

  function chooseSplitter(headerLine) {
    if (headerLine.includes('\t')) return (line) => line.split('\t');
    if (headerLine.includes('|')) {
      return (line) => line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|');
    }
    return (line) => line.trim().split(/\s{2,}/);
  }

  function parseRows(text) {
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+$/, ''))
      .filter((line) => line.trim() && !/^[-+|=\s]+$/.test(line));
    if (lines.length < 2) return [];

    const split = chooseSplitter(lines[0]);
    const header = split(lines[0]).map((name) => name.trim().toLowerCase().replace(/\s+/g, '_'));
    if (header.length < 2) return [];

    const rows = [];
    for (const line of lines.slice(1, 1 + LARGE_ROW_COUNT_CAP)) {
      const cells = split(line);
      const row = {};
      header.forEach((name, index) => {
        row[name] = (cells[index] === undefined ? '' : String(cells[index])).trim();
      });
      if (Object.values(row).some((value) => value !== '')) rows.push(row);
    }
    return rows;
  }

  function parseKeyValues(text) {
    const result = {};
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const match = line.match(/^([A-Za-z_][\w .-]*?)\s*[:=]\s*(.+)$/);
      if (!match) continue;
      const key = match[1].trim().toLowerCase().replace(/\s+/g, '_');
      result[key] = match[2].trim();
    }
    return result;
  }

  function parseJson(text) {
    const trimmed = text.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
    try {
      return JSON.parse(trimmed);
    } catch (err) {
      return null;
    }
  }

  function makeUtils(text) {
    let rowsCache = null;
    let kvCache = null;
    let jsonCache = null;
    let jsonParsed = false;
    return {
      text,
      rows() {
        if (rowsCache === null) rowsCache = parseRows(text);
        return rowsCache;
      },
      kv() {
        if (kvCache === null) kvCache = parseKeyValues(text);
        return kvCache;
      },
      json() {
        if (!jsonParsed) {
          jsonCache = parseJson(text);
          jsonParsed = true;
        }
        return jsonCache;
      },
      num(value) {
        const parsed = parseFloat(String(value).replace(/,/g, ''));
        return Number.isFinite(parsed) ? parsed : NaN;
      },
      capture(pattern) {
        const match = text.match(pattern);
        return match ? parseFloat(match[1]) : NaN;
      },
      has(pattern) {
        return pattern.test(text);
      }
    };
  }

  DBT.parse = { rows: parseRows, keyValues: parseKeyValues, json: parseJson };

  DBT.evaluate = function evaluate(engineId, text) {
    const utils = makeUtils(text);
    const findings = [];
    for (const rule of DBT.rulesFor(engineId)) {
      try {
        const result = rule.test(utils);
        if (result) findings.push(Object.assign({ rule }, result));
      } catch (err) {
        findings.push({ rule, error: err && err.message ? err.message : String(err) });
      }
    }
    return {
      findings,
      parsed: { rows: utils.rows().length, keys: Object.keys(utils.kv()).length, json: utils.json() !== null }
    };
  };

  DBT.impliedSignals = function impliedSignals(findings) {
    const ids = new Set();
    for (const finding of findings) {
      for (const id of (finding.rule && finding.rule.implies) || []) ids.add(id);
    }
    return [...ids];
  };

  global.DBT = DBT;
})(typeof window !== 'undefined' ? window : globalThis);
