/* Home view data: groups engines into relational (RDBMS) and NoSQL/search, with counts for each engine. */
(function (global) {
  'use strict';

  const DBT = global.DBT;

  const RELATIONAL_FAMILY = 'Relational';

  /* Returns two groups in engine order: relational engines first, then NoSQL and search engines. */
  DBT.homeGroups = function homeGroups() {
    const groups = [
      { id: 'rdbms', title: 'Relational databases (RDBMS)', blurb: 'Tables, SQL, transactions and locks.', engines: [] },
      { id: 'nosql', title: 'NoSQL and search', blurb: 'Documents, key-value, wide-column and search clusters.', engines: [] }
    ];
    for (const id of DBT.engineOrder) {
      const engine = DBT.engines[id];
      const group = engine.family === RELATIONAL_FAMILY ? groups[0] : groups[1];
      group.engines.push(id);
    }
    return groups;
  };

  /* Counts shown on each engine card. */
  DBT.engineStats = function engineStats(engineId) {
    return {
      hypotheses: DBT.issuesFor(engineId).length,
      rules: DBT.rulesFor(engineId).length,
      commands: DBT.commandsFor(engineId).length
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
