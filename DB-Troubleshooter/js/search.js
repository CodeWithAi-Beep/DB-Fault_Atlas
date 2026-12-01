/*
 * Natural-language search: typo tolerance, light stemming, synonyms, engine detection
 * and error-code matching across hypotheses, commands and evidence rules.
 * Pure logic, no DOM, so it can be tested in any JavaScript runtime.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  const WEIGHTS = {
    issueTitle: 3, issueTags: 2.5, issueErrors: 2.5, issueSymptoms: 1.5,
    issueCategory: 1.2, issueText: 1, issueSignals: 1, issueEngine: 1.5,
    commandName: 3, commandTags: 2.5, commandPurpose: 1.5, commandExample: 0.6,
    ruleTitle: 2.5, ruleImplies: 1
  };
  const SYNONYM_FACTOR = 0.7;
  const PREFIX_QUALITY = 0.8;
  const FUZZY_QUALITY = 0.55;
  const EXACT_QUALITY = 1;
  const ERROR_CODE_BOOST = 6;
  const MIN_SCORE = 1.0;
  const RESULT_LIMIT = 12;
  const MIN_PREFIX_LENGTH = 3;
  const SHORT_WORD = 4;
  const FUZZY_LONG = 8;
  const FUZZY_MID = 5;
  const STEM_MIN_LENGTH = 4;

  const STOPWORDS = new Set([
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'my', 'our', 'your', 'to', 'of', 'in', 'on',
    'for', 'with', 'and', 'or', 'it', 'i', 'we', 'when', 'why', 'how', 'what', 'does', 'do', 'did', 'not',
    'no', 'this', 'that', 'at', 'from', 'there', 'some', 'so', 'very', 'please', 'help', 'me', 'after',
    'before', 'while', 'again', 'keeps', 'keep', 'getting', 'get', 'got', 'can', 'cant', 'won', 'why',
    'page', 'pages', 'app', 'application', 'site', 'website', 'system', 'server', 'database', 'db', 'data',
    'user', 'users', 'customer', 'customers', 'order', 'orders', 'screen', 'thing', 'stuff', 'issue', 'problem'
  ]);

  // Error-code prefixes that identify an engine on their own.
  const CODE_ENGINE_PATTERNS = [
    { pattern: /\bora-\d{4,5}\b/i, engineId: 'oracle' },
    { pattern: /\bsql\d{4}[a-z]\b/i, engineId: 'db2' }
  ];

  // Synonym groups: each word maps to related words. Expanded at index time with stemming.
  const SYNONYM_SEEDS = {
    slow: ['latency', 'performance', 'hang', 'timeout', 'cpu', 'lag'],
    latency: ['slow', 'performance', 'lag'],
    hang: ['blocking', 'lock', 'stuck', 'freeze', 'slow', 'waiting'],
    freeze: ['hang', 'stuck', 'blocking'],
    stuck: ['hang', 'blocking', 'freeze'],
    waiting: ['wait', 'blocking', 'hang'],
    lock: ['blocking', 'deadlock', 'waiting', 'mdl'],
    blocking: ['lock', 'hang', 'blocked'],
    deadlock: ['lock', 'victim'],
    disk: ['storage', 'space', 'full', 'volume'],
    space: ['storage', 'full', 'disk', 'quota'],
    storage: ['disk', 'space'],
    full: ['space', 'disk', 'quota', 'filled'],
    crash: ['down', 'recovery', 'fail', 'start'],
    down: ['outage', 'unavailable', 'crash', 'refused'],
    outage: ['down', 'unavailable'],
    refused: ['connection', 'unreachable', 'listener'],
    connect: ['connection', 'login', 'refused', 'timeout'],
    connection: ['connect', 'session', 'pool', 'refused'],
    login: ['auth', 'password', 'access', 'account'],
    password: ['login', 'auth', 'credential'],
    permission: ['privilege', 'grant', 'denied', 'access'],
    denied: ['permission', 'privilege'],
    replica: ['replication', 'standby', 'secondary', 'lag', 'reader'],
    replication: ['replica', 'lag', 'standby'],
    standby: ['replica', 'replication', 'secondary'],
    secondary: ['replica', 'standby'],
    behind: ['lag', 'replication'],
    backup: ['restore', 'recovery', 'archive'],
    restore: ['backup', 'recovery'],
    corrupt: ['corruption', 'checksum', 'bad'],
    corruption: ['corrupt', 'checksum'],
    memory: ['ram', 'cache', 'oom', 'heap', 'eviction'],
    ram: ['memory'],
    cache: ['memory', 'eviction', 'resident'],
    evict: ['eviction', 'memory', 'cache'],
    eviction: ['evict', 'memory', 'cache'],
    index: ['scan', 'missing', 'gsi'],
    scan: ['index', 'collscan', 'fullscan'],
    plan: ['explain', 'optimizer', 'statistics'],
    explain: ['plan'],
    statistic: ['stats', 'stale', 'analyze'],
    bloat: ['vacuum', 'dead', 'tuple', 'space'],
    vacuum: ['bloat', 'dead', 'autovacuum'],
    wal: ['log', 'archive', 'checkpoint'],
    log: ['wal', 'transaction', 'binlog', 'archive'],
    shard: ['sharding', 'hot', 'chunk', 'jumbo'],
    election: ['primary', 'failover', 'stepdown', 'flap'],
    failover: ['election', 'primary', 'promote'],
    timeout: ['slow', 'latency', 'expired'],
    error: ['exception', 'fail', 'failed'],
    exception: ['error'],
    fail: ['error', 'failed', 'failing'],
    memo: ['memory'],
    tombstone: ['delete', 'deleted'],
    delete: ['tombstone', 'deleted', 'purge'],
    queue: ['backlog', 'pending', 'dropped'],
    backlog: ['queue', 'pending'],
    dropped: ['drop', 'queue', 'mutation'],
    breaker: ['circuit', 'heap', 'memory'],
    unassigned: ['allocation', 'shard', 'red'],
    red: ['unassigned', 'down'],
    resident: ['cache', 'eviction', 'memory'],
    ejection: ['eviction', 'resident'],
    xdcr: ['replication', 'lag', 'remote'],
    durability: ['replica', 'timeout', 'ambiguous'],
    ip: ['allowed', 'network', 'firewall'],
    firewall: ['ip', 'network', 'port'],
    tls: ['ssl', 'certificate', 'encrypt'],
    ssl: ['tls', 'certificate'],
    certificate: ['tls', 'ssl'],
    kill: ['terminate', 'cancel'],
    terminate: ['kill'],
    orders: ['order']
  };

  const ENGINE_ALIASES = {
    oracle: ['oracle', 'ora', 'rac', 'exadata'],
    sqlserver: ['sqlserver', 'mssql', 'sql server', 'ms sql'],
    postgres: ['postgres', 'postgresql', 'pg', 'psql'],
    epas: ['epas', 'edb', 'enterprisedb', 'advanced server', 'edb postgres'],
    'aurora-pg': ['aurora postgres', 'aurora postgresql', 'aurora pg', 'aurora-pg', 'aurorapg'],
    mysql: ['mysql', 'mariadb', 'innodb'],
    'aurora-mysql': ['aurora mysql', 'aurora-mysql', 'auroramysql'],
    db2: ['db2', 'ibm db2'],
    mongodb: ['mongodb', 'mongo'],
    documentdb: ['documentdb', 'docdb', 'amazon documentdb'],
    cassandra: ['cassandra', 'cql', 'scylla'],
    redis: ['redis', 'valkey'],
    opensearch: ['opensearch', 'elasticsearch', 'elastic', 'kibana'],
    couchbase: ['couchbase', 'couch base', 'n1ql', 'cbstats'],
    capella: ['capella', 'couchbase capella', 'couchbase cloud']
  };

  // Words whose everyday meaning differs from their literal database-jargon match.
  // "freezes" from a user almost always means a hang, not VACUUM FREEZE.
  const CONCEPT_OVERRIDES = {
    freez: 'hang',
    stuck: 'hang',
    hung: 'hang',
    crawl: 'slow',
    choke: 'slow'
  };

  function applyConceptOverride(token) {
    const target = CONCEPT_OVERRIDES[token.stem];
    return target ? { raw: token.raw, stem: stem(target) } : token;
  }

  const ERROR_CODE_PATTERN =/\b(ora-\d{4,5}|sql\d{4}[a-z]|sqlstate\s?[0-9a-z]{4,5}|[a-z]{2,4}-?\d{4,5}|\d{4,5})\b/gi;

  /* ---------- text normalization ---------- */

  function normalizeText(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[_\s]+/g, ' ')
      .replace(/[^a-z0-9#$.\-' ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stem(word) {
    if (word.length <= STEM_MIN_LENGTH) return word;
    return word.replace(/(ing|ed|es|s|e)$/, '') || word;
  }

  function rawWords(text) {
    return normalizeText(text)
      .split(' ')
      .map((word) => word.replace(/^[.\-']+|[.\-']+$/g, ''))
      .filter((word) => word.length > 0);
  }

  function tokenize(text) {
    return rawWords(text).map((raw) => ({ raw, stem: stem(raw) }));
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i += 1) {
      const current = [i];
      for (let j = 1; j <= b.length; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      }
      previous = current;
    }
    return previous[b.length];
  }

  function allowedDistance(word) {
    if (word.length >= FUZZY_LONG) return 2;
    if (word.length >= FUZZY_MID) return 1;
    return 0;
  }

  /* ---------- synonyms (stemmed both ways) ---------- */

  const SYNONYMS = new Map();
  for (const [key, values] of Object.entries(SYNONYM_SEEDS)) {
    const keyStem = stem(key);
    const bucket = SYNONYMS.get(keyStem) || new Set();
    for (const value of values) bucket.add(stem(value));
    SYNONYMS.set(keyStem, bucket);
  }

  function expandSynonyms(stems) {
    const extra = new Set();
    for (const s of stems) {
      for (const related of SYNONYMS.get(s) || []) {
        if (!stems.includes(related)) extra.add(related);
      }
    }
    return [...extra];
  }

  /* ---------- engine and error-code detection ---------- */

  function detectEngine(query) {
    const normalized = ' ' + normalizeText(query) + ' ';
    let best = null;
    for (const [engineId, aliases] of Object.entries(ENGINE_ALIASES)) {
      for (const alias of aliases) {
        if (normalized.includes(' ' + alias + ' ')) {
          if (!best || alias.length > best.alias.length) best = { engineId, alias };
        }
      }
    }
    if (best) return best.engineId;
    const byCode = CODE_ENGINE_PATTERNS.find((entry) => entry.pattern.test(query));
    return byCode ? byCode.engineId : null;
  }

  function stripEngineWords(query) {
    let text = ' ' + normalizeText(query) + ' ';
    const aliases = Object.values(ENGINE_ALIASES).flat().sort((a, b) => b.length - a.length);
    for (const alias of aliases) {
      text = text.split(' ' + alias + ' ').join(' ');
    }
    return text.trim();
  }

  function extractErrorCodes(query) {
    const found = String(query).match(ERROR_CODE_PATTERN) || [];
    return [...new Set(found.map((code) => code.toLowerCase().replace(/\s+/g, '')))];
  }

  /* ---------- document index ---------- */

  let indexCache = null;

  function fieldTokens(text, weight) {
    return tokenize(text).map((token) => Object.assign({ weight }, token));
  }

  function buildIssueDoc(issue) {
    const fields = [
      ...fieldTokens(issue.title, WEIGHTS.issueTitle),
      ...issue.tags.flatMap((tag) => fieldTokens(tag, WEIGHTS.issueTags)),
      ...issue.errors.flatMap((error) => fieldTokens(error, WEIGHTS.issueErrors)),
      ...issue.symptoms.flatMap((symptom) => fieldTokens(symptom, WEIGHTS.issueSymptoms)),
      ...fieldTokens(issue.category, WEIGHTS.issueCategory),
      ...fieldTokens(issue.summary, WEIGHTS.issueText),
      ...fieldTokens(issue.mechanism, WEIGHTS.issueText),
      ...issue.signals.flatMap((signal) => fieldTokens(signal.label, WEIGHTS.issueSignals))
    ];
    return { kind: 'issue', item: issue, fields, errorText: issue.errors.join(' ').toLowerCase() };
  }

  function buildCommandDoc(command) {
    const fields = [
      ...fieldTokens(command.name, WEIGHTS.commandName),
      ...command.tags.flatMap((tag) => fieldTokens(tag, WEIGHTS.commandTags)),
      ...fieldTokens(command.purpose, WEIGHTS.commandPurpose),
      ...fieldTokens(command.example, WEIGHTS.commandExample)
    ];
    return { kind: 'command', item: command, fields, errorText: '' };
  }

  function buildRuleDoc(rule) {
    const fields = [
      ...fieldTokens(rule.title, WEIGHTS.ruleTitle),
      ...rule.implies.flatMap((id) => fieldTokens(id.replace(/-/g, ' '), WEIGHTS.ruleImplies))
    ];
    return { kind: 'rule', item: rule, fields, errorText: '' };
  }

  function buildIndex() {
    return {
      issues: DBT.issues.map(buildIssueDoc),
      commands: DBT.commands.map(buildCommandDoc),
      rules: DBT.rules.map(buildRuleDoc)
    };
  }

  function getIndex() {
    if (!indexCache) indexCache = buildIndex();
    return indexCache;
  }

  /* ---------- scoring ---------- */

  function bestQuality(queryToken, field) {
    if (field.stem === queryToken.stem) return EXACT_QUALITY;
    if (queryToken.stem.length >= MIN_PREFIX_LENGTH && field.stem.startsWith(queryToken.stem)) return PREFIX_QUALITY;
    if (queryToken.raw.length >= SHORT_WORD) {
      const limit = allowedDistance(queryToken.raw);
      if (limit > 0 && Math.abs(queryToken.raw.length - field.raw.length) <= limit
        && levenshtein(queryToken.raw, field.raw) <= limit) {
        return FUZZY_QUALITY;
      }
    }
    return 0;
  }

  function scoreDoc(doc, queryTokens, synonymStems) {
    let total = 0;
    let matched = 0;
    const reasons = [];
    const perToken = [];

    for (const token of queryTokens) {
      let best = 0;
      let bestField = null;
      for (const field of doc.fields) {
        const quality = bestQuality(token, field) * field.weight;
        if (quality > best) {
          best = quality;
          bestField = field;
        }
      }
      if (best > 0) {
        matched += 1;
        total += best;
        perToken.push(token.raw);
        if (bestField) reasons.push(token.raw + ' in ' + bestField.raw);
      }
    }

    for (const stemValue of synonymStems) {
      let best = 0;
      let bestField = null;
      for (const field of doc.fields) {
        if (field.stem !== stemValue) continue;
        const quality = EXACT_QUALITY * field.weight * SYNONYM_FACTOR;
        if (quality > best) {
          best = quality;
          bestField = field;
        }
      }
      if (best > 0) {
        total += best;
        if (bestField) reasons.push('related: ' + bestField.raw);
      }
    }

    return { total, matched, reasons: [...new Set(reasons)].slice(0, 4), perToken };
  }

  function errorCodeBoost(doc, codes) {
    if (!codes.length || !doc.errorText) return 0;
    return codes.some((code) => doc.errorText.includes(code)) ? ERROR_CODE_BOOST : 0;
  }

  DBT.search = function search(query, options) {
    const opts = options || {};
    const raw = String(query || '').trim();
    if (!raw) return { engineHint: null, tokens: [], issues: [], commands: [], rules: [] };

    const engineHint = detectEngine(raw);
    const codes = extractErrorCodes(raw);
    const core = stripEngineWords(raw);
    let queryTokens = tokenize(core).filter((token) => !STOPWORDS.has(token.raw));
    if (!queryTokens.length) queryTokens = tokenize(core);
    queryTokens = queryTokens.map(applyConceptOverride);
    const synonymStems = expandSynonyms(queryTokens.map((token) => token.stem));
    const index = getIndex();
    const engineFilter = engineHint || opts.engine || null;

    const rank = (docs, appliesTo) => docs
      .filter((doc) => !engineFilter || appliesTo(doc.item, engineFilter))
      .map((doc) => {
        const result = scoreDoc(doc, queryTokens, synonymStems);
        const coverage = queryTokens.length ? result.matched / queryTokens.length : 0;
        const score = result.total + errorCodeBoost(doc, codes) + coverage * 2;
        return { item: doc.item, kind: doc.kind, score, coverage, reasons: result.reasons };
      })
      .filter((hit) => hit.coverage > 0 && hit.score >= MIN_SCORE)
      .sort((a, b) => b.score - a.score)
      .slice(0, RESULT_LIMIT);

    const commandAppliesTo = (command, engineId) => DBT.engineChain(engineId).includes(command.engine);
    const ruleAppliesTo = (rule, engineId) => {
      const chain = DBT.engineChain(engineId);
      return rule.engines.some((scope) => chain.includes(scope));
    };

    return {
      engineHint,
      codes,
      tokens: queryTokens.map((token) => token.raw),
      issues: rank(index.issues, DBT.appliesTo),
      commands: rank(index.commands, commandAppliesTo),
      rules: rank(index.rules, ruleAppliesTo)
    };
  };

  DBT.searchInternals = { normalizeText, stem, levenshtein, detectEngine, extractErrorCodes, stripEngineWords, tokenize };

  global.DBT = DBT;
})(typeof window !== 'undefined' ? window : globalThis);
