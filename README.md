# Fault Atlas (DB Troubleshooter)

Hypothesis-driven database troubleshooting for DBAs. Describe a problem in plain words, or pick an engine and mark what you observe. The tool ranks likely root causes, suggests the check that best separates the top candidates, gives read-only diagnostics with risk-graded fixes, and reads pasted command output.

## Open the app

**Live app: https://codewithai-beep.github.io/DB-Fault_Atlas/**

Open it in any browser. No install is needed. On Android or iPhone, add it to your home screen to use it like an app.

## Install

- **Windows:** run `Setup-FaultAtlas.ps1` from this repository, or use the one-file `FaultAtlas-Setup.exe` once it is attached to a release. See [INSTALL.md](INSTALL.md).
- **Android, iPhone, or any browser:** open the [live app](https://codewithai-beep.github.io/DB-Fault_Atlas/) in Chrome, Edge or Safari and add it to your home screen. See [INSTALL.md](INSTALL.md).
- **Any computer with a browser:** double-click `index.html`. No server, install, or database connection is needed. The only external request is Google Fonts; without it the page uses system fonts.

## Views

- **Home**: engines grouped into relational and NoSQL, each with its issues, learning and commands.
- **Ask**: type a problem in your own words. Typos, synonyms ("slow", "frozen", "behind"), error codes (ORA-01555, SQL0964C), and engine names are all understood.
- **Learn**: per engine, an architecture diagram, plain-language core concepts with a Beginner and Advanced level, and known issues.
- **Flow**: flowcharts of an issue's diagnosis, an engine's architecture, or a core concept, with a text version of each.
- **Evidence Lab**: paste output from psql, MySQL status, mongosh JSON, redis INFO, cbstats, or grid results. Rules report what they find.
- **Commands**: searchable reference per engine, tagged Read-only, Changes state, or Destructive.
- **Journal**: timestamped incident notes, saved on this device.
- **Atlas**: browse all issues with filters.
- **Protocol**: first-ten-minutes checklist and ground rules.
- **Reference**: official manuals, read and searched offline. PostgreSQL 19 is included, with its copyright notice.

Keyboard: `1` to `9` switch the first nine views, `/` or Ctrl+K opens Ask, `?` lists the shortcuts.

## Engines

Oracle, SQL Server, PostgreSQL, EDB Postgres Advanced Server, Aurora PostgreSQL, MySQL/MariaDB, Aurora MySQL, IBM Db2, MongoDB, Amazon DocumentDB, Apache Cassandra, Redis, OpenSearch/Elasticsearch, Couchbase Server, Couchbase Capella.

Aliases inherit from a base engine (EPAS and Aurora PostgreSQL from PostgreSQL, Aurora MySQL from MySQL, DocumentDB from MongoDB, Capella from Couchbase). Set `exclude` on an item to stop it applying to an alias that manages that internal itself.

## Files

| Path | Purpose |
|------|---------|
| `index.html` | Views and layout |
| `css/styles.css` | Visual design, responsive layout, light and dark, reduced motion |
| `js/core.js` | Registry, engine resolution, scoring, next check, evidence parsing, command lookup |
| `js/search.js` | Natural-language search: typos, stemming, synonyms, engine and error-code detection |
| `js/engines.js` | Engine profiles (internals, diagnostic sources) |
| `js/issues-relational.js` | Oracle, SQL Server, Db2 hypotheses |
| `js/issues-postgres-mysql.js` | PostgreSQL family and MySQL family hypotheses |
| `js/issues-nosql.js` | MongoDB, DocumentDB, Cassandra, Redis, OpenSearch hypotheses |
| `js/issues-couchbase.js` | Couchbase and Capella hypotheses |
| `js/rules.js`, `js/rules-couchbase.js` | Evidence rules and sample inputs |
| `js/commands.js` | Command reference |
| `js/knowledge.js` | Original 26 starter issues (still loaded) |
| `js/app.js` | UI rendering, events, animations, escalation summary |
| `js/architecture.js`, `js/concepts.js`, `js/concepts-advanced.js` | Engine architecture diagrams and core concepts (beginner and advanced) |
| `js/flow.js`, `js/views-learn-flow.js` | Flowchart model, layout and the Learn and Flow views |
| `js/reference.js`, `js/reference-postgres.js`, `js/views-reference.js` | Offline manual: search, outline, and the imported PostgreSQL 19 reference |
| `js/incidents.js` | Generated from `data/incidents` by `tools/build-incidents.ps1` |
| `js/pwa.js`, `sw.js`, `manifest.webmanifest`, `icons/` | Installable app and offline support for browsers and Android |
| `desktop/` | Windows app host (WebView2), build and installer scripts |
| `Setup-FaultAtlas.ps1` | One-step Windows setup |
| `tools/` | Import and build scripts: PostgreSQL manual, field incidents, icons |

## Adding content

Hypotheses: call `DBT.addIssues([...])` with `id`, `title`, `engines`, `category`, `severity`, `summary`, `mechanism`, `symptoms`, `errors`, `tags`, `causes`, `signals` (with `id`, `label`, `w` 1 to 3, `group`), `checks`, `fixes` (`risk`: Safe, Caution or DBA approval), and `escalate`.

Evidence rules: `DBT.addRules([{ id, engines, title, severity, implies, test(u) }])`. `test` returns `{ detail }` or `null`. Helpers: `u.rows()`, `u.kv()`, `u.json()`, `u.capture(regex)`, `u.has(regex)`.

Commands: `DBT.addCommands([{ engine, name, purpose, example, risk, tags }]).`

Search tuning lives in `js/search.js` (synonyms, stopwords, concept overrides).

## Limits

- It cannot see live state. Users run the checks and paste or mark what they see.
- The command reference is curated (about 100 commands), not every command for every product and version. Verify commands against your version before production use.
- Some checks are flagged for confirmation, such as DocumentDB CloudWatch metric names, EPAS dictionary views, and Capella access steps.
- Scoring and search rank evidence; they do not prove a root cause.
- Do not put real hostnames, credentials, or customer data into the knowledge files.
