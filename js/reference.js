/*
 * Offline reference documentation: registry, page outline and full-text search over imported manuals.
 * Each imported page is a list of blocks: [tag, text], where tag is h1-h4, p, li or pre.
 * Pure logic, no DOM.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4']);
  const RESULT_LIMIT = 60;
  const SNIPPET_RADIUS = 90;
  const MIN_QUERY_LENGTH = 2;

  DBT.REFERENCES = {};

  /* Called by each generated reference file (js/reference-*.js). */
  DBT.addReference = function addReference(reference) {
    if (!reference || !reference.engine || !Array.isArray(reference.pages)) return;
    DBT.REFERENCES[reference.engine] = reference;
  };

  DBT.referenceFor = function referenceFor(engineId) {
    return DBT.REFERENCES[engineId] || null;
  };

  /* Headings of one page, for the outline: [{level, text, index}] where index points into page.blocks. */
  DBT.pageOutline = function pageOutline(page) {
    const outline = [];
    page.blocks.forEach((block, index) => {
      if (HEADING_TAGS.has(block[0])) {
        outline.push({ level: Number(block[0].slice(1)), text: block[1], index });
      }
    });
    return outline;
  };

  /* Case-insensitive search: every word must appear in the same block. Returns the best blocks first. */
  DBT.searchReference = function searchReference(engineId, query, limit) {
    const reference = DBT.referenceFor(engineId);
    const words = String(query || '').toLowerCase().split(/\s+/).filter((word) => word.length >= MIN_QUERY_LENGTH);
    if (!reference || words.length === 0) return [];
    const hits = [];
    reference.pages.forEach((page, pageIndex) => {
      page.blocks.forEach((block, blockIndex) => {
        const haystack = block[1].toLowerCase();
        if (!words.every((word) => haystack.indexOf(word) !== -1)) return;
        const score = words.reduce((sum, word) => sum + (haystack.indexOf(word) === -1 ? 0 : 1), 0)
          + (HEADING_TAGS.has(block[0]) ? 2 : 0) + (page.title.toLowerCase().indexOf(words[0]) !== -1 ? 1 : 0);
        hits.push({ score, pageIndex, blockIndex, snippet: DBT.snippetAround(block[1], words[0], SNIPPET_RADIUS) });
      });
    });
    hits.sort((a, b) => b.score - a.score || a.pageIndex - b.pageIndex || a.blockIndex - b.blockIndex);
    return hits.slice(0, limit || RESULT_LIMIT);
  };

  /* A short piece of text around the first match, with ellipses where it was cut. */
  DBT.snippetAround = function snippetAround(text, needle, radius) {
    const at = text.toLowerCase().indexOf(needle.toLowerCase());
    if (at === -1) return text.slice(0, radius * 2);
    const start = Math.max(0, at - radius);
    const end = Math.min(text.length, at + needle.length + radius);
    return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  };

  /* Page titles containing the filter text, in manual order. */
  DBT.filterPages = function filterPages(engineId, filter) {
    const reference = DBT.referenceFor(engineId);
    if (!reference) return [];
    const needle = String(filter || '').trim().toLowerCase();
    return reference.pages
      .map((page, index) => ({ page, index }))
      .filter((entry) => !needle || entry.page.title.toLowerCase().indexOf(needle) !== -1);
  };
})(typeof window !== 'undefined' ? window : globalThis);
