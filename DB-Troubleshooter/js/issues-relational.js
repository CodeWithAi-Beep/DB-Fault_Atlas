/* Expert issues: Oracle, SQL Server, IBM Db2. Signal weights: 3 = decisive, 2 = supporting, 1 = context. */
(function (DBT) {
  'use strict';

  DBT.addIssues([

    /* ================================ ORACLE ================================ */
    {
      id: 'ora-tx-enqueue-chain',
      title: 'Row-lock chain: TX enqueue waits behind one uncommitted transaction',
      engines: ['oracle'],
      category: 'Locking & Blocking',
      severity: 'High',
      summary: 'One session holds row locks in block ITL slots and has not committed. Waiters queue on the TX enqueue, so throughput collapses while CPU stays low.',
      mechanism: 'A row lock is recorded in the block header through an ITL slot, not in a central lock table. A waiter sets blocking_session and sleeps on enq: TX - row lock contention until the holder commits or rolls back. If the holder is an idle client, the wait can last indefinitely. Deep chains form when each waiter also holds locks others need.',
      symptoms: [
        'Sessions show enq: TX - row lock contention with a blocking_session value',
        'CPU is low while application threads wait',
        'Blocked chains are short, but the head session shows INACTIVE for minutes'
      ],
      errors: ['ORA-00060 (deadlock, if the chain loops)', 'ORA-30006 (resource busy with NOWAIT or WAIT n)'],
      tags: ['enq', 'tx', 'itl', 'row lock', 'blocking_session', 'hang', 'inactive'],
      causes: [
        'Client opened a transaction and went idle without committing',
        'Batch job updates many rows in one commit',
        'Application holds a transaction across a remote call'
      ],
      signals: [
        { id: 'ora-enq-tx-waits', label: 'Sessions waiting on enq: TX - row lock contention', w: 3, group: 'Wait events' },
        { id: 'ora-blocking-session-present', label: 'blocking_session populated for waiters', w: 3, group: 'Wait events' },
        { id: 'ora-idle-open-txn', label: 'Blocker is INACTIVE with an open transaction', w: 3, group: 'Sessions' },
        { id: 'ora-low-cpu', label: 'Host CPU low while throughput is down', w: 1, group: 'Resources' },
        { id: 'ora-app-hang-reports', label: 'Users report hangs, not errors', w: 1, group: 'Reported symptom' }
      ],
      checks: {
        oracle: [
          {
            title: 'Blocking tree with the blocker SQL and its state', type: 'SQL',
            code: "SELECT s.sid, s.serial#, s.username, s.status, s.event, s.blocking_session,\n  s.seconds_in_wait, s.last_call_et, q.sql_text\nFROM v$session s LEFT JOIN v$sql q ON q.sql_id = s.sql_id\nWHERE s.blocking_session IS NOT NULL\n   OR s.sid IN (SELECT blocking_session FROM v$session WHERE blocking_session IS NOT NULL)\nORDER BY s.blocking_session NULLS FIRST, s.seconds_in_wait DESC;"
          },
          {
            title: 'How long each blocker has held its transaction', type: 'SQL',
            code: "SELECT s.sid, s.serial#, s.username, s.program, t.start_date,\n  ROUND((SYSDATE - t.start_date) * 1440) AS txn_age_min, t.used_ublk, t.used_urec\nFROM v$transaction t JOIN v$session s ON s.taddr = t.addr\nORDER BY t.start_date;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Map the chain to application owners before touching anything', steps: [
          'Identify the head blocker from the tree (blocking_session points to it and it points to nothing).',
          'Check program and machine: is it a batch, a pool connection, or a user?'
        ] },
        { risk: 'Caution', title: 'Ask the owner to commit or roll back, with a deadline', steps: [
          'Record the answer. If the owner cannot be reached, go to the DBA approval step.'
        ] },
        { risk: 'DBA approval', title: 'Kill the head blocker', steps: [
          'Rollback time is roughly the time the work took. Note the transaction age from the checks.'
        ], code: "ALTER SYSTEM KILL SESSION '<sid>,<serial#>' IMMEDIATE;" }
      ],
      escalate: 'Escalate when the head blocker is a production process or the chain grows across several application tiers.'
    },

    {
      id: 'ora-01555-undo-too-small',
      title: 'ORA-01555 snapshot too old: undo retention cannot cover long queries',
      engines: ['oracle'],
      category: 'Maintenance & Corruption',
      severity: 'High',
      summary: 'A long query needs undo to build a consistent read, but the undo for that point in time was overwritten. The query fails with ORA-01555 even though nothing is wrong with the data.',
      mechanism: 'Oracle reuses undo extents after UNDO_RETENTION expires, but only if the space is needed. A query that runs longer than the retention can lose the undo it needs to rebuild old block images. Undo space pressure shortens effective retention, because the undo tablespace is full and extents are recycled early.',
      symptoms: [
        'Report or export fails late in the run with a snapshot error',
        'Failure appears only for long queries against busy tables',
        'Undo tablespace is near full at peak'
      ],
      errors: ['ORA-01555: snapshot too old', 'ORA-30036 (unable to extend segment by n in undo tablespace)'],
      tags: ['undo', 'snapshot', '1555', 'retention', 'undo_retention', 'ora-30036', 'export'],
      causes: [
        'UNDO_RETENTION is shorter than the longest query runtime',
        'Undo tablespace is fixed size and too small for the write rate',
        'Long query on a table with heavy updates'
      ],
      signals: [
        { id: 'ora-01555-seen', label: 'ORA-01555 raised by a read', w: 3, group: 'Errors' },
        { id: 'ora-undo-space-pressure', label: 'Undo space errors (nospaceerrcnt > 0) or undo tablespace near full', w: 3, group: 'Resources' },
        { id: 'ora-long-running-query', label: 'Query runs longer than UNDO_RETENTION', w: 3, group: 'Sessions' },
        { id: 'ora-undo-small', label: 'Undo tablespace is fixed or small for the write rate', w: 2, group: 'Configuration' },
        { id: 'ora-heavy-updates', label: 'Heavy updates on the queried tables', w: 1, group: 'Workload' }
      ],
      checks: {
        oracle: [
          {
            title: 'Undo history: retention used against query length and space errors', type: 'SQL',
            code: "SELECT begin_time, end_time, undoblks, txncount, maxquerylen, nospaceerrcnt, maxconcurrency\nFROM v$undostat\nORDER BY begin_time DESC\nFETCH FIRST 30 ROWS ONLY;"
          },
          {
            title: 'Configured retention and whether the undo tablespace auto-extends', type: 'SQL',
            code: "SELECT name, value FROM v$parameter WHERE name IN ('undo_retention', 'undo_tablespace');\nSELECT tablespace_name, status, autoextensible FROM dba_data_files\nWHERE tablespace_name IN (SELECT value FROM v$parameter WHERE name = 'undo_tablespace');"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compare maxquerylen with UNDO_RETENTION from the checks', steps: [
          'If maxquerylen is above UNDO_RETENTION, the snapshot failure is expected for that query.'
        ] },
        { risk: 'Caution', title: 'Raise UNDO_RETENTION and let undo grow', steps: [
          'Size the undo tablespace for the retention at peak write rate, not for average load.'
        ], code: "ALTER SYSTEM SET undo_retention = 7200 SCOPE = BOTH;\nALTER DATABASE DATAFILE '<undo_file>' AUTOEXTEND ON MAXSIZE 32G;" },
        { risk: 'Caution', title: 'Move the long query off-peak or chunk it', steps: [
          'Split large exports into key ranges so each slice runs well inside the retention window.'
        ] },
        { risk: 'DBA approval', title: 'Enable guaranteed undo retention (side effects on undo growth)', steps: [
          'RETENTION GUARANTEE stops undo being reused early. Undo can fill and block DML, so approve capacity first.'
        ], code: "ALTER TABLESPACE <undo_ts> RETENTION GUARANTEE;" }
      ],
      escalate: 'Escalate when ORA-01555 hits a scheduled regulatory or financial extract, or when undo errors (ORA-30036) start blocking DML.'
    },

    {
      id: 'ora-hard-parse-storm',
      title: 'Hard-parse storm: literal SQL and library cache contention',
      engines: ['oracle'],
      category: 'Performance',
      severity: 'High',
      summary: 'Statements are sent as literals instead of bind variables, so each one is hard-parsed and takes library cache latches or mutexes. CPU goes to parsing, not to work.',
      mechanism: 'Each distinct statement text gets a cursor in the library cache. Literal SQL creates a new child cursor for each value, so the shared pool fills with near-identical cursors. Hard parses take library cache latches and mutexes, which become the bottleneck as concurrency grows. High version_count adds more work, because each lookup walks child cursors.',
      symptoms: [
        'CPU is high and most of it is parse time',
        'Waits on library cache lock, library cache pin or cursor: mutex S',
        'Throughput falls as concurrent sessions rise'
      ],
      errors: ['ORA-04031 (shared pool pressure, in severe cases)'],
      tags: ['hard parse', 'literal', 'bind variable', 'library cache', 'mutex', 'version_count', 'shared pool'],
      causes: [
        'Application builds SQL with string concatenation',
        'ORM setting disables bind variables',
        'Cursor sharing set to EXACT with varied literals'
      ],
      signals: [
        { id: 'ora-hard-parse-high', label: 'High hard-parse rate (parse count hard close to executions)', w: 3, group: 'Parse' },
        { id: 'ora-library-cache-waits', label: 'library cache lock or cursor: mutex waits dominate', w: 3, group: 'Wait events' },
        { id: 'ora-literal-sql', label: 'Many near-identical statements differing only by literals', w: 2, group: 'Workload' },
        { id: 'ora-cpu-high', label: 'CPU high on the database host', w: 2, group: 'Resources' },
        { id: 'ora-shared-pool-pressure', label: 'Shared pool under pressure or flushing', w: 1, group: 'Memory' }
      ],
      checks: {
        oracle: [
          {
            title: 'Statements with many child cursors (classic literal-SQL signature)', type: 'SQL',
            code: "SELECT sql_id, version_count, executions, parse_calls, SUBSTR(sql_text, 1, 120) AS sql_text\nFROM v$sqlarea\nWHERE version_count > 20\nORDER BY version_count DESC\nFETCH FIRST 15 ROWS ONLY;"
          },
          {
            title: 'Parse ratio since instance start', type: 'SQL',
            code: "SELECT name, value FROM v$sysstat\nWHERE name IN ('parse count (total)', 'parse count (hard)', 'execute count');"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Confirm with the parse ratio and the top version_count statements', steps: [
          'Hard parses above roughly 10% of executions on an OLTP system are a warning sign.'
        ] },
        { risk: 'Caution', title: 'Use CURSOR_SHARING=FORCE as a stopgap (test first)', steps: [
          'This converts literals to system binds. It can change plans, so test the top statements before and after.'
        ], code: "ALTER SYSTEM SET cursor_sharing = FORCE SCOPE = BOTH;" },
        { risk: 'Caution', title: 'Fix the application to use bind variables (the real fix)', steps: [
          'Give the developers the top sql_text list. Bind variables remove the literal-driven cursor explosion.'
        ] },
        { risk: 'DBA approval', title: 'Resize the shared pool only after the cursor count is understood', steps: [
          'A larger pool can hide the problem and raise memory cost. Confirm the cause first.'
        ] }
      ],
      escalate: 'Escalate to the application team with the top sql_text list. This is an application change, not a database setting.'
    },

    {
      id: 'ora-rac-gc-busy',
      title: 'RAC global cache waits: gc buffer busy and hot blocks',
      engines: ['oracle'],
      category: 'Performance',
      severity: 'High',
      summary: 'Several RAC nodes repeatedly request the same blocks. Each transfer goes over the interconnect, so latency rises with contention, and one hot block can slow the whole cluster.',
      mechanism: 'The Global Cache Service moves blocks between instances over the private interconnect. A gc buffer busy wait means a block is being transferred or held by another instance. Hot blocks come from sequence-like inserts into one index leaf, or from small reference tables updated from every node. Interconnect latency inflates each transfer.',
      symptoms: [
        'gc buffer busy acquire and gc current block busy dominate top waits',
        'Same few objects appear in ASH top segments',
        'Adding nodes does not raise throughput'
      ],
      errors: ['No error. Symptoms are latency and throughput loss across nodes.'],
      tags: ['rac', 'gc', 'interconnect', 'hot block', 'cache fusion', 'sequence', 'index leaf'],
      causes: [
        'Monotonic key inserts concentrate on one index leaf block',
        'Small hot table updated on every node',
        'Interconnect latency or packet loss'
      ],
      signals: [
        { id: 'ora-gc-buffer-busy-waits', label: 'gc buffer busy / gc current block busy among top waits', w: 3, group: 'Wait events' },
        { id: 'ora-interconnect-latency', label: 'Interconnect latency or retransmits elevated', w: 2, group: 'Network' },
        { id: 'ora-hot-block', label: 'Same segment or block dominates contention', w: 3, group: 'Data' },
        { id: 'ora-rac-node-cpu', label: 'CPU uneven across nodes', w: 1, group: 'Resources' }
      ],
      checks: {
        oracle: [
          {
            title: 'Global cache wait events across all instances', type: 'SQL',
            code: "SELECT inst_id, event, total_waits, ROUND(time_waited_micro / 1e6) AS time_waited_sec\nFROM gv$system_event\nWHERE event LIKE 'gc %'\nORDER BY time_waited_micro DESC\nFETCH FIRST 15 ROWS ONLY;"
          },
          {
            title: 'Segments causing the most cluster waits (ASH)', type: 'SQL',
            code: "SELECT o.object_name, o.object_type, COUNT(*) AS samples\nFROM gv$active_session_history h JOIN dba_objects o ON o.object_id = h.current_obj#\nWHERE h.event LIKE 'gc %' AND h.sample_time > SYSTIMESTAMP - INTERVAL '1' HOUR\nGROUP BY o.object_name, o.object_type\nORDER BY samples DESC\nFETCH FIRST 10 ROWS ONLY;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Identify the hot object and confirm it is a monotonic key or small table', steps: [
          'Use the ASH check to name the segment before you change anything.'
        ] },
        { risk: 'Caution', title: 'Spread monotonic inserts with a reverse-key or hash-partitioned index', steps: [
          'Reverse-key indexes help range scans less, so check the query pattern first. Test on a copy.'
        ] },
        { risk: 'Caution', title: 'Use a larger sequence cache per node or partition the hot table by instance', steps: [
          'Cache values let each node insert locally. Gaps are normal, so confirm the business allows them.'
        ] },
        { risk: 'DBA approval', title: 'Interconnect or node-affinity change', steps: [
          'Network and service placement changes need the infrastructure team and a change window.'
        ] }
      ],
      escalate: 'Escalate to the RAC administrator when interconnect latency is elevated, because application changes will not fix it.'
    },

    /* ============================== SQL SERVER ============================== */
    {
      id: 'ss-plan-cache-single-use',
      title: 'Plan cache flooded with single-use plans (ad hoc workload memory waste)',
      engines: ['sqlserver'],
      category: 'Memory & Cache',
      severity: 'Medium',
      summary: 'Most cached plans are used once and never again. They take memory that the buffer pool needs, and compile CPU is wasted on every new text variant.',
      mechanism: 'Each distinct statement text gets a compiled plan in the plan cache. Ad hoc statements with inline literals create one plan per value. Single-use plans are kept until memory pressure removes them, so the cache holds a large amount of memory for plans that are never reused. The setting optimize for ad hoc workloads stores only a stub on first execution.',
      symptoms: [
        'Plan cache uses a large share of max server memory',
        'Compilation CPU shows up in the top of the profile',
        'Buffer pool is smaller than expected'
      ],
      errors: ['No error. Symptoms are memory pressure and compile CPU.'],
      tags: ['plan cache', 'single use', 'ad hoc', 'memory', 'compile', 'optimize for ad hoc'],
      causes: [
        'Application sends inline literals instead of parameters',
        'ORM generates unparameterized SQL',
        'Option optimize for ad hoc workloads is off'
      ],
      signals: [
        { id: 'ss-single-use-plans', label: 'Most cached adhoc plans are single-use', w: 3, group: 'Plan cache' },
        { id: 'ss-memory-pressure', label: 'Memory pressure or low page life expectancy', w: 2, group: 'Resources' },
        { id: 'ss-adhoc-workload', label: 'Workload is mostly ad hoc or ORM-generated', w: 2, group: 'Workload' },
        { id: 'ss-compile-cpu', label: 'Compile and recompile CPU is high', w: 1, group: 'Resources' }
      ],
      checks: {
        sqlserver: [
          {
            title: 'Cached plans by type: count, size and single-use share', type: 'SQL',
            code: "SELECT objtype, COUNT(*) AS plans, SUM(size_in_bytes) / 1048576 AS size_mb,\n  SUM(CASE WHEN usecounts = 1 THEN 1 ELSE 0 END) AS single_use\nFROM sys.dm_exec_cached_plans\nGROUP BY objtype\nORDER BY size_mb DESC;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Quantify the waste from the single-use share', steps: [
          'If single-use plans are a large share of adhoc memory, the fix is worth doing.'
        ] },
        { risk: 'Caution', title: 'Enable optimize for ad hoc workloads', steps: [
          'Stores a small stub on first run and the full plan on the second. Safe and reversible.'
        ], code: "EXEC sp_configure 'show advanced options', 1; RECONFIGURE;\nEXEC sp_configure 'optimize for ad hoc workloads', 1; RECONFIGURE;" },
        { risk: 'Caution', title: 'Ask developers to parameterize the top statements', steps: [
          'Use the top statements from the plan cache to target the worst offenders.'
        ] },
        { risk: 'DBA approval', title: 'Clear the adhoc plans (temporary relief only)', steps: [
          'Clearing forces recompiles and can cause a short CPU spike. Do it in a quiet window.'
        ], code: "DBCC FREESYSTEMCACHE ('SQL Plans');" }
      ],
      escalate: 'Escalate to the application team when the single-use share stays high after the configuration change.'
    },

    {
      id: 'ss-tempdb-pagelatch',
      title: 'TempDB allocation contention: PAGELATCH on PFS, GAM and SGAM pages',
      engines: ['sqlserver'],
      category: 'Performance',
      severity: 'High',
      summary: 'Many sessions allocate or free temp objects at once, and they all queue on the same allocation bitmap pages in tempdb. Throughput flattens even though disks are fine.',
      mechanism: 'Tempdb allocates from shared allocation map pages (PFS, GAM, SGAM). A high rate of temp table creation and drop puts many sessions on the same page latch. SQL Server 2016 and later made uniform extents and more trace-flag defaults, but a single data file and heavy temp churn still cause it. The waits show as PAGELATCH_UP or PAGELATCH_EX on database id 2.',
      symptoms: [
        'Top waits include PAGELATCH_UP or PAGELATCH_EX',
        'Problem is worse under concurrent temp table use',
        'Disk latency for tempdb is normal'
      ],
      errors: ['No error. Symptoms are latency and throughput loss under concurrency.'],
      tags: ['tempdb', 'pagelatch', 'pfs', 'gam', 'sgam', 'allocation', 'contention', 'temp table'],
      causes: [
        'One tempdb data file for a multi-core server',
        'Procedures create and drop temp tables at high rate',
        'Table variables or sorts spill at scale'
      ],
      signals: [
        { id: 'ss-pagelatch-tempdb', label: 'PAGELATCH waits on tempdb allocation pages', w: 3, group: 'Wait stats' },
        { id: 'ss-tempdb-single-file', label: 'Tempdb has one data file or files of unequal size', w: 2, group: 'Configuration' },
        { id: 'ss-temp-object-churn', label: 'High rate of temp table create and drop', w: 2, group: 'Workload' },
        { id: 'ss-cpu-high', label: 'Many cores busy at once', w: 1, group: 'Resources' }
      ],
      checks: {
        sqlserver: [
          {
            title: 'PAGELATCH wait totals since restart', type: 'SQL',
            code: "SELECT wait_type, waiting_tasks_count, wait_time_ms, max_wait_time_ms\nFROM sys.dm_os_wait_stats\nWHERE wait_type LIKE 'PAGELATCH%'\nORDER BY wait_time_ms DESC;"
          },
          {
            title: 'Tempdb data files: count, size and growth', type: 'SQL',
            code: "SELECT name, physical_name, size * 8 / 1024 AS size_mb, growth, is_percent_growth\nFROM tempdb.sys.database_files\nWHERE type_desc = 'ROWS';\nSELECT cpu_count FROM sys.dm_os_sys_info;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Confirm the latch waits are on tempdb (database id 2 in the resource description)', steps: [
          'Waits on other databases point somewhere else.'
        ] },
        { risk: 'Caution', title: 'Add tempdb data files, equal size, up to one per core (maximum 8 to start)', steps: [
          'Equal size and growth keep proportional fill even. Adding files resets nothing; existing data is unaffected.'
        ], code: "ALTER DATABASE tempdb ADD FILE (NAME = N'tempdev2', FILENAME = N'<path>\\tempdev2.ndf', SIZE = 8GB, FILEGROWTH = 1GB);" },
        { risk: 'Caution', title: 'Reduce temp table churn in the top procedures', steps: [
          'Reuse temp tables, or move to table variables only where the row count is small.'
        ] }
      ],
      escalate: 'Escalate to the DBA lead if the waits persist after files are equalized, since the workload pattern needs redesign.'
    },

    {
      id: 'ss-version-store-growth',
      title: 'Version store growth: long snapshot transaction pins tempdb',
      engines: ['sqlserver'],
      category: 'Storage & Space',
      severity: 'High',
      summary: 'Under row versioning (RCSI or snapshot isolation), a long-running transaction keeps old row versions alive in tempdb. The version store grows, and tempdb can fill.',
      mechanism: 'Row versioning keeps every version a snapshot may still read. The cleanup thread can remove a version only when no active transaction needs it. A single long snapshot transaction, such as an open report or a forgotten session, pins the oldest needed version, so the store keeps growing across all tables that are being updated.',
      symptoms: [
        'Tempdb grows steadily while the workload is steady',
        'Version store reserved space rises during the day',
        'Updates get slower as the version chain grows'
      ],
      errors: ['Error 3959 (version store is full)', 'Error 1105 (tempdb cannot allocate space)'],
      tags: ['version store', 'rcsi', 'snapshot', 'tempdb', '3959', 'row versioning', 'long transaction'],
      causes: [
        'Long report or export under snapshot isolation',
        'Session left open with an active snapshot transaction',
        'Heavy updates on tables read by long snapshot queries'
      ],
      signals: [
        { id: 'ss-version-store-growth', label: 'Version store reserved space growing', w: 3, group: 'Storage' },
        { id: 'ss-long-si-transaction', label: 'Snapshot transaction open for a long time', w: 3, group: 'Sessions' },
        { id: 'ss-tempdb-growth', label: 'Tempdb files growing or near full', w: 2, group: 'Storage' },
        { id: 'ss-update-heavy', label: 'Update-heavy workload on the same tables', w: 1, group: 'Workload' }
      ],
      checks: {
        sqlserver: [
          {
            title: 'Version store usage in tempdb', type: 'SQL',
            code: "SELECT SUM(version_store_reserved_page_count) * 8 / 1024 AS version_store_mb\nFROM tempdb.sys.dm_db_file_space_usage;"
          },
          {
            title: 'Oldest active snapshot transactions', type: 'SQL',
            code: "SELECT TOP 10 session_id, transaction_id, elapsed_time_seconds, is_snapshot\nFROM sys.dm_tran_active_snapshot_database_transactions\nORDER BY elapsed_time_seconds DESC;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Find the oldest snapshot transaction and its owner', steps: [
          'Check host and program name for the session. Reports and forgotten sessions are the usual causes.'
        ] },
        { risk: 'Caution', title: 'Ask the owner to end or commit the transaction', steps: [
          'Move long reports to a replica or a snapshot restore copy where possible.'
        ] },
        { risk: 'DBA approval', title: 'Kill the session holding the oldest snapshot', steps: [
          'Confirm rollback cost first. Version store space is released only after the cleanup runs.'
        ], code: "KILL <session_id>;" }
      ],
      escalate: 'Escalate when tempdb is near full, since further growth can stop all sessions that need temp space.'
    },

    {
      id: 'ss-threadpool-runnable-queue',
      title: 'THREADPOOL waits and a runnable queue: worker starvation',
      engines: ['sqlserver'],
      category: 'Performance',
      severity: 'Critical',
      summary: 'SQL Server has run out of workers, or CPU schedulers have long runnable queues. New requests wait for a worker, so the entire server feels hung even when CPU is not at 100%.',
      mechanism: 'SQLOS maps each request onto a worker thread, and each worker is bound to a scheduler. When all workers are busy and blocked, new requests accumulate in the worker queue and show THREADPOOL waits. Runnable tasks that cannot get CPU pile up in the scheduler queue. Long blocking chains, parallel plans that starve each other, and too many concurrent requests all cause this.',
      symptoms: [
        'Everything slows at once, including simple queries',
        'THREADPOOL appears among top waits',
        'Runnable task count stays high on several schedulers'
      ],
      errors: ['Error 701 (insufficient system memory), in some severe cases', 'Connections time out without an error on the server'],
      tags: ['threadpool', 'worker', 'scheduler', 'runnable', 'sqlos', 'starvation', 'hung'],
      causes: [
        'Long blocking chain holding many workers',
        'Parallel plans or excessive concurrency',
        'Max worker threads too low for the connection count'
      ],
      signals: [
        { id: 'ss-threadpool-waits', label: 'THREADPOOL among top waits', w: 3, group: 'Wait stats' },
        { id: 'ss-runnable-queue', label: 'Scheduler runnable queue averages above 2', w: 3, group: 'Schedulers' },
        { id: 'ss-cpu-high', label: 'Many cores busy at once', w: 2, group: 'Resources' },
        { id: 'ss-blocking-chains', label: 'Blocking chains present at the same time', w: 2, group: 'Locking' }
      ],
      checks: {
        sqlserver: [
          {
            title: 'Scheduler queues: runnable and worker backlog per visible scheduler', type: 'SQL',
            code: "SELECT scheduler_id, current_tasks_count, runnable_tasks_count, work_queue_count, pending_disk_io_count\nFROM sys.dm_os_schedulers\nWHERE status = 'VISIBLE ONLINE';"
          },
          {
            title: 'THREADPOOL wait count', type: 'SQL',
            code: "SELECT wait_type, waiting_tasks_count, wait_time_ms\nFROM sys.dm_os_wait_stats\nWHERE wait_type = 'THREADPOOL';"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Find what is holding workers: blocking first, then the heaviest parallel requests', steps: [
          'Most THREADPOOL events trace back to a blocking chain or a runaway parallel plan.'
        ] },
        { risk: 'Caution', title: 'Reduce cost of the top parallel plans (MAXDOP and cost threshold)', steps: [
          'Review the server MAXDOP and cost threshold for parallelism. Change one at a time, and record the baseline.'
        ], code: "EXEC sp_configure 'cost threshold for parallelism', 50; RECONFIGURE;" },
        { risk: 'DBA approval', title: 'Raise max worker threads (last resort, adds memory and context switching)', steps: [
          'Each worker reserves stack memory. Raising the value without fixing the cause makes things worse.'
        ], code: "EXEC sp_configure 'max worker threads', <value>; RECONFIGURE;" }
      ],
      escalate: 'Treat as Critical. Escalate immediately with scheduler output and the top blocking chain.'
    },

    /* ================================ DB2 ================================ */
    {
      id: 'db2-lock-escalation',
      title: 'Lock escalation: row locks converted to table locks (LOCKLIST exhausted)',
      engines: ['db2'],
      category: 'Locking & Blocking',
      severity: 'High',
      summary: 'Db2 ran out of lock list memory, or one application held too many row locks. Row locks were escalated to a table lock, which blocks every other application that needs that table.',
      mechanism: 'Db2 keeps locks in a fixed-size lock list. A single application can use up to MAXLOCKS percent of it. When it crosses that threshold, or the list is full, Db2 escalates many row locks into one table lock. That is cheaper to hold, but it blocks concurrent access to the whole table, so unrelated applications start to time out.',
      symptoms: [
        'Sudden lock timeouts on a table that was fine a minute before',
        'One application has very many row locks',
        'Lock waits spike after a large batch'
      ],
      errors: ['SQL0912N (deadlock or timeout)', 'SQL0911N (rollback due to deadlock or lock timeout)'],
      tags: ['lock escalation', 'locklist', 'maxlocks', 'lock timeout', 'sql0911n', 'sql0912n', 'table lock'],
      causes: [
        'Large batch updates or deletes without commits',
        'LOCKLIST too small for the workload',
        'MAXLOCKS set low relative to LOCKLIST'
      ],
      signals: [
        { id: 'db2-lock-escalations', label: 'Lock escalations counted in the database monitor', w: 3, group: 'Monitor' },
        { id: 'db2-locklist-full', label: 'Lock list near full', w: 3, group: 'Memory' },
        { id: 'db2-many-row-locks-txn', label: 'One unit of work holds very many row locks', w: 2, group: 'Sessions' },
        { id: 'db2-lock-timeouts', label: 'Lock timeouts on unrelated applications', w: 2, group: 'Errors' }
      ],
      checks: {
        db2: [
          {
            title: 'Database-level lock counters', type: 'SQL',
            code: "SELECT LOCK_ESCALS, LOCK_TIMEOUTS, DEADLOCKS, LOCK_WAITS\nFROM TABLE(MON_GET_DATABASE(-2));"
          },
          {
            title: 'Applications with the most locks held', type: 'SQL',
            code: "SELECT APPLICATION_HANDLE, APPLICATION_NAME, LOCK_HELD_COUNT, LOCK_ESCALS, UOW_START_TIME\nFROM TABLE(MON_GET_CONNECTION(NULL, -2))\nORDER BY LOCK_HELD_COUNT DESC\nFETCH FIRST 10 ROWS ONLY;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Identify the application holding the most locks and its commit frequency', steps: [
          'Check whether the batch commits in chunks. Uncommitted batches are the usual cause.'
        ] },
        { risk: 'Caution', title: 'Commit in chunks in the batch job', steps: [
          'Commit every few thousand rows. Test the chunk size against lock list size.'
        ] },
        { risk: 'Caution', title: 'Increase LOCKLIST and review MAXLOCKS together', steps: [
          'Locklist is in 4 KB pages. Check memory headroom first; increasing it uses instance memory.'
        ], code: "UPDATE DB CFG FOR <db> USING LOCKLIST <pages> MAXLOCKS <percent>;" },
        { risk: 'DBA approval', title: 'Consider lock-level changes on the table (LOCKSIZE TABLE) only with design review', steps: [
          'Table-level locking trades concurrency for fewer locks. Do not apply it to busy OLTP tables without a review.'
        ] }
      ],
      escalate: 'Escalate when lock escalations recur after batch commits are fixed, since the design needs review.'
    },

    {
      id: 'db2-log-full',
      title: 'Transaction log full (SQL0964C) from a long unit of work',
      engines: ['db2'],
      category: 'Storage & Space',
      severity: 'Critical',
      summary: 'Active log space is exhausted. Db2 cannot write new log records, so every change fails until log space is freed by committing or rolling back the oldest unit of work.',
      mechanism: 'Db2 cannot reclaim active log files that still hold records for an uncommitted unit of work. A long or forgotten unit of work pins the log from its first change onward. With circular logging the log fills and writes stop. With archive logging the active log can wait for the archive to complete, so a slow archive destination produces the same symptom.',
      symptoms: [
        'Inserts and updates fail for all applications',
        'Reads still work',
        'One long-running unit of work is visible in the monitor'
      ],
      errors: ['SQL0964C (transaction log is full)', 'SQL0968C (file system full, when log or archive is on a full disk)'],
      tags: ['log full', 'sql0964c', 'active log', 'unit of work', 'archive', 'circular logging'],
      causes: [
        'Batch or application leaves a unit of work open',
        'Archive destination slow or full',
        'Log configuration too small for the change volume'
      ],
      signals: [
        { id: 'db2-log-full-sqlstate', label: 'SQL0964C returned to applications', w: 3, group: 'Errors' },
        { id: 'db2-long-uow', label: 'A unit of work older than the typical transaction length', w: 3, group: 'Sessions' },
        { id: 'db2-log-space-low', label: 'Used log space near total', w: 2, group: 'Storage' },
        { id: 'db2-archive-slow', label: 'Archive or log destination slow or full', w: 2, group: 'Storage' }
      ],
      checks: {
        db2: [
          {
            title: 'Log space used and available', type: 'SQL',
            code: "SELECT TOTAL_LOG_USED_KB, TOTAL_LOG_AVAILABLE_KB, DB_BACKUP_PENDING\nFROM TABLE(MON_GET_TRANSACTION_LOG(-2));"
          },
          {
            title: 'Oldest open units of work', type: 'SQL',
            code: "SELECT APPLICATION_HANDLE, UOW_START_TIME, UOW_STOP_TIME, UOW_EXEC_TIME\nFROM TABLE(MON_GET_UNIT_OF_WORK(NULL, -2))\nORDER BY UOW_START_TIME\nFETCH FIRST 10 ROWS ONLY;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Find the oldest unit of work and its application', steps: [
          'Confirm with the owner before any rollback.'
        ] },
        { risk: 'Caution', title: 'Ask the owner to commit or roll back', steps: [
          'Record the answer and time. Commit is preferred over forced rollback.'
        ] },
        { risk: 'DBA approval', title: 'Force the application off to release log space', steps: [
          'Forcing an application rolls back its work, which can take as long as the original work.'
        ], code: "FORCE APPLICATION (<application_handle>);" },
        { risk: 'DBA approval', title: 'Resize active log configuration (change window, instance restart may be required)', steps: [
          'Check the archive destination and disk headroom before increasing log size.'
        ], code: "UPDATE DB CFG FOR <db> USING LOGPRIMARY <count> LOGSECOND <count>;" }
      ],
      escalate: 'Treat as Critical. Escalate immediately because all writes are failing until log space is released.'
    }

  ]);
})(window.DBT);
