/* Reference view: browse and search the imported official manuals offline. DOM APIs only (text, never markup). */
(function () {
  'use strict';

  const DBT = window.DBT;
  const PAGE_LIST_LIMIT = 300;
  const LEVEL_SHIFT = 1;
  const MAX_HEADING_LEVEL = 5;
  const MIN_SEARCH_CHARS = 2;

  const state = { engine: 'postgres', pageIndex: 0, filter: '', query: '' };

  const ui = () => DBT.ui;
  const $ = (id) => document.getElementById(id);

  function engineIdWithReference() {
    const available = Object.keys(DBT.REFERENCES);
    if (available.indexOf(state.engine) !== -1) return state.engine;
    return available[0] || null;
  }

  function renderEngineSelect() {
    const h = ui();
    const available = Object.keys(DBT.REFERENCES);
    h.fillSelect($('ref-engine'), available.map((id) => [id, h.engineName(id)]));
    if (available.length) $('ref-engine').value = engineIdWithReference();
  }

  function renderPageList(engineId) {
    const h = ui();
    const matches = DBT.filterPages(engineId, state.filter);
    const shown = matches.slice(0, PAGE_LIST_LIMIT);
    $('ref-page-list').replaceChildren(...shown.map((entry) => h.el('li', {},
      h.el('button', {
        type: 'button',
        class: 'ref-page-link' + (entry.index === state.pageIndex ? ' is-active' : ''),
        'aria-current': entry.index === state.pageIndex ? 'page' : null,
        text: entry.page.title || 'Untitled page',
        onclick: () => { state.pageIndex = entry.index; state.query = ''; $('ref-search').value = ''; render(); }
      }))));
    $('ref-page-count').textContent = matches.length > PAGE_LIST_LIMIT
      ? 'Showing ' + PAGE_LIST_LIMIT + ' of ' + matches.length + ' pages. Narrow the filter to see more.'
      : matches.length + ' page(s)';
  }

  function headingTag(tag) {
    const level = Math.min(Number(tag.slice(1)) + LEVEL_SHIFT, MAX_HEADING_LEVEL);
    return 'h' + level;
  }

  /* Groups consecutive list items into one <ul> and keeps every block addressable by id. */
  function blockNodes(blocks) {
    const h = ui();
    const nodes = [];
    let list = null;
    blocks.forEach((block, index) => {
      const [tag, text] = block;
      const id = 'blk-' + index;
      if (tag === 'li') {
        if (!list) { list = h.el('ul', { class: 'ref-list' }); nodes.push(list); }
        list.appendChild(h.el('li', { id, text }));
        return;
      }
      list = null;
      if (tag === 'pre') nodes.push(h.el('pre', { class: 'ref-code', id, text }));
      else if (tag === 'p') nodes.push(h.el('p', { class: 'ref-p', id, text }));
      else nodes.push(h.el(headingTag(tag), { class: 'ref-heading', id, text }));
    });
    return nodes;
  }

  function outlineBlock(reference, page) {
    const h = ui();
    const headings = DBT.pageOutline(page).filter((item) => item.level <= 3);
    if (!headings.length) return null;
    return h.el('nav', { class: 'ref-outline', 'aria-label': 'Sections on this page' },
      h.el('h3', { class: 'ref-outline-title', text: 'On this page' }),
      h.el('ul', {}, headings.map((item) => h.el('li', { style: '--depth:' + (item.level - 1) },
        h.el('button', { type: 'button', class: 'link ref-outline-link', text: item.text, onclick: () => scrollToBlock(item.index) })))));
  }

  function scrollToBlock(index) {
    const target = document.getElementById('blk-' + index);
    if (target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function renderPage(engineId, pageIndex) {
    const h = ui();
    const reference = DBT.referenceFor(engineId);
    const page = reference.pages[pageIndex];
    if (!page) return;
    state.pageIndex = pageIndex;
    $('ref-article').replaceChildren(
      h.el('header', { class: 'ref-article-head' },
        h.el('p', { class: 'muted', text: reference.name + ' ' + reference.version + ' documentation' }),
        h.el('h2', { text: page.title || 'Untitled page' })),
      outlineBlock(reference, page),
      h.el('div', { class: 'ref-body' }, blockNodes(page.blocks)),
      h.el('footer', { class: 'ref-notice muted', text: reference.copyright }));
  }

  function renderSearch(engineId) {
    const h = ui();
    const hits = DBT.searchReference(engineId, state.query);
    $('ref-status').textContent = hits.length
      ? hits.length + ' match(es) for "' + state.query.trim() + '", best first'
      : 'No passage contains all of those words. Try fewer words or a shorter term.';
    $('ref-article').replaceChildren(
      h.el('header', { class: 'ref-article-head' }, h.el('h2', { text: 'Search results' })),
      h.el('ol', { class: 'ref-hits' }, hits.map((hit) => {
        const page = DBT.referenceFor(engineId).pages[hit.pageIndex];
        return h.el('li', {}, h.el('button', {
          type: 'button',
          class: 'ref-hit',
          onclick: () => {
            state.query = '';
            $('ref-search').value = '';
            state.pageIndex = hit.pageIndex;
            render();
            scrollToBlock(hit.blockIndex);
          },
          text: page.title
        }), h.el('p', { class: 'muted', text: hit.snippet }));
      })));
  }

  function renderEmpty() {
    const h = ui();
    $('ref-page-list').replaceChildren();
    $('ref-page-count').textContent = '';
    $('ref-status').textContent = 'No manual is imported for any engine yet. Run tools\\import-postgres-docs.ps1 while online.';
    $('ref-article').replaceChildren(h.el('p', { class: 'muted', text: 'Nothing to show yet.' }));
    $('ref-meta').textContent = '';
  }

  function render() {
    const engineId = engineIdWithReference();
    if (!engineId) { renderEmpty(); return; }
    state.engine = engineId;
    const reference = DBT.referenceFor(engineId);
    $('ref-meta').textContent = reference.name + ' ' + reference.version + ' · ' + reference.pageCount + ' pages · retrieved ' + reference.retrieved;
    renderPageList(engineId);
    if (state.query.trim().length >= MIN_SEARCH_CHARS) { renderSearch(engineId); return; }
    $('ref-status').textContent = '';
    renderPage(engineId, Math.min(state.pageIndex, reference.pages.length - 1));
    if (state.pageIndex === 0) $('ref-article').scrollTop = 0;
  }

  function init() {
    renderEngineSelect();
    $('ref-engine').addEventListener('change', (event) => { state.engine = event.target.value; state.pageIndex = 0; state.query = ''; $('ref-search').value = ''; render(); });
    $('ref-search').addEventListener('input', (event) => { state.query = event.target.value; render(); });
    $('ref-filter').addEventListener('input', (event) => { state.filter = event.target.value; render(); });
  }

  DBT.reference = { init, render, openEngine(engineId) { state.engine = engineId; state.pageIndex = 0; state.query = ''; } };
})();
