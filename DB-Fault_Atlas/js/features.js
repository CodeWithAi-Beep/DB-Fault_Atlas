/*
 * Feature logic with no DOM access: incident journal, report builder, shortcut list.
 * Storage is localStorage, which the desktop app keeps in the user's own profile.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  const JOURNAL_KEY = 'faultatlas.journal.v1';
  const MAX_NOTES = 500;
  const MAX_NOTE_LENGTH = 4000;
  const ID_RADIX = 36;
  const ID_SLICE_START = 2;
  const ID_SLICE_END = 8;

  function readNotes() {
    try {
      const parsed = JSON.parse(localStorage.getItem(JOURNAL_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((note) => note && typeof note.text === 'string') : [];
    } catch (err) {
      return [];
    }
  }

  function writeNotes(notes) {
    try {
      localStorage.setItem(JOURNAL_KEY, JSON.stringify(notes.slice(-MAX_NOTES)));
      return true;
    } catch (err) {
      return false;
    }
  }

  function newId() {
    return Date.now().toString(ID_RADIX) + Math.random().toString(ID_RADIX).slice(ID_SLICE_START, ID_SLICE_END);
  }

  DBT.journal = {
    /** Notes newest first. */
    list() {
      return readNotes().slice().sort((a, b) => b.time - a.time);
    },
    add(text, engineId) {
      const clean = String(text || '').trim().slice(0, MAX_NOTE_LENGTH);
      if (!clean) return null;
      const note = { id: newId(), time: Date.now(), engine: engineId || null, text: clean };
      writeNotes(readNotes().concat(note));
      return note;
    },
    remove(id) {
      writeNotes(readNotes().filter((note) => note.id !== id));
    }
  };

  /** Plain-language report for one engine: the issues shown on the engine page, with their steps, plus journal notes. */
  DBT.buildReport = function buildReport(input) {
    const engine = DBT.engines[input.engineId];
    const engineLabel = engine ? engine.name : input.engineId;
    const issues = input.issues || [];
    const notes = (input.notes || []).slice().sort((a, b) => a.time - b.time);
    const lines = [
      '# Fault Atlas report',
      '',
      '- Engine: ' + engineLabel,
      '- Generated: ' + new Date(input.now || Date.now()).toLocaleString(),
      input.query && input.query.trim() ? '- Problem described: ' + input.query.trim() : '- Problem described: (none, all common issues)',
      '',
      '## Issues (' + issues.length + ')'
    ];
    if (!issues.length) lines.push('- No issue matched the description.');
    issues.forEach((issue, index) => {
      lines.push('', '### ' + (index + 1) + '. ' + issue.title + ' (' + issue.severity + ')', '', issue.summary, '');
      lines.push('Safe checks:');
      DBT.checksFor(issue, input.engineId).forEach((check) => lines.push('- ' + check.title));
      lines.push('Fix options (lowest risk first):');
      issue.fixes.forEach((fix) => lines.push('- [' + fix.risk + '] ' + fix.title));
      lines.push('Escalate: ' + issue.escalate);
    });
    lines.push('', '## Journal');
    if (notes.length) {
      notes.forEach((note) => {
        lines.push('- ' + new Date(note.time).toLocaleString() + (note.engine ? ' [' + note.engine + ']' : '') + ': ' + note.text.replace(/\s+/g, ' '));
      });
    } else {
      lines.push('- No notes');
    }
    lines.push('', '## Next step', 'DBA review and decision on fix options.', '');
    return lines.join('\n');
  };

  DBT.SHORTCUTS = [
    { keys: '/  or  Ctrl+K', action: 'Open Ask' },
    { keys: '1 to 9', action: 'Switch views: 1 Home, 2 Ask, 3 Learn, 4 Flow, 5 Evidence Lab, 6 Commands, 7 Journal, 8 Atlas, 9 Protocol' },
    { keys: 'Ctrl+S', action: 'Save report' },
    { keys: 'Ctrl+N', action: 'Focus journal note box' },
    { keys: '?', action: 'Show this list' },
    { keys: 'Esc', action: 'Close dialogs' }
  ];

  global.DBT = DBT;
})(typeof window !== 'undefined' ? window : globalThis);
