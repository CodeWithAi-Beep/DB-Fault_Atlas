/* Expert issues: PostgreSQL family (community, EDB Postgres Advanced Server, Aurora PostgreSQL) and MySQL family (community, Aurora MySQL). */
(function (DBT) {
  'use strict';

  const PG_SCOPE = ['postgres', 'epas', 'aurora-pg'];

  DBT.addIssues([

    /* ============================ POSTGRESQL FAMILY ============================ */
    {
      id: 'pg-checkpoint-storm',
      title: 'Checkpoint storm: requested checkpoints and WAL write spikes',
      engines: ['postgres', 'epas'],
      exclude: ['aurora-pg'],
      category: 'Performance',
      severity: 'High',
      summary: 'WAL fills faster than max_wal_size allows, so PostgreSQL triggers checkpoints early and all at once. Every checkpoint flushes many dirty buffers, which spikes I/O and latency.',
      mechanism: 'Checkpoints run on a timer (checkpoint_timeout) or when WAL reaches max_wal_size. When the second trigger dominates, checkpoints are requested rather than timed, so they bunch up and write more dirty pages in less time. After each checkpoint, the first write to a page writes a full page image to WAL (full_page_writes), which multiplies WAL volume in the window that follows.',
      symptoms: [
        'Latency spikes at regular intervals',
        'Most checkpoints are requested, not timed',
        'WAL generation rate is higher after each checkpoint'
      ],
      errors: ['LOG: checkpoints are occurring too frequently (N seconds apart)'],
      tags: ['checkpoint', 'max_wal_size', 'wal', 'full_page_writes', 'latency spike', 'bgwriter'],
      causes: [
        'max_wal_size too small for the write rate',
        'checkpoint_completion_target left low',
        'Bulk load that exceeds WAL headroom'
      ],
      signals: [
        { id: 'pg-checkpoints-requested', label: 'Requested checkpoints exceed half of timed checkpoints', w: 3, group: 'Checkpoints' },
        { id: 'pg-wal-write-spikes', label: 'WAL write rate spikes after checkpoints', w: 2, group: 'WAL' },
        { id: 'pg-io-latency-high', label: 'Storage write latency high during spikes', w: 2, group: 'Resources' },
        { id: 'pg-max-wal-size-small', label: 'max_wal_size small relative to write volume', w: 2, group: 'Configuration' }
      ],
      checks: {
        postgres: [
          {
            title: 'Timed versus requested checkpoints (PostgreSQL 16 and earlier)', type: 'SQL',
            code: "SELECT checkpoints_timed, checkpoints_req, buffers_checkpoint, buffers_backend\nFROM pg_stat_bgwriter;\n-- PostgreSQL 17+: use pg_stat_checkpointer instead"
          },
          {
            title: 'Checkpoint and WAL sizing parameters', type: 'SQL',
            code: "SHOW max_wal_size;\nSHOW checkpoint_timeout;\nSHOW checkpoint_completion_target;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compare requested and timed checkpoints over a full business cycle', steps: [
          'A ratio that stays high under normal load points to sizing, not to a one-off job.'
        ] },
        { risk: 'Caution', title: 'Raise max_wal_size and set completion target to 0.9', steps: [
          'Larger WAL means more disk and longer crash recovery. Check disk headroom first.'
        ], code: "ALTER SYSTEM SET max_wal_size = '8GB';\nALTER SYSTEM SET checkpoint_completion_target = 0.9;\nSELECT pg_reload_conf();" },
        { risk: 'DBA approval', title: 'Review storage latency and WAL placement', steps: [
          'Put pg_wal on its own volume with low write latency if it shares a disk with data files.'
        ] }
      ],
      escalate: 'Escalate when spikes coincide with storage latency alerts, since the fix may be on the storage side.'
    },

    {
      id: 'pg-lock-table-exhaustion',
      title: 'Out of shared memory: lock table exhausted (max_locks_per_transaction)',
      engines: PG_SCOPE,
      category: 'Memory & Cache',
      severity: 'Critical',
      summary: 'The shared lock table is full. Queries that touch many relations, typically partitioned tables or large schemas in one transaction, fail with out-of-shared-memory errors.',
      mechanism: 'The lock table is sized from max_locks_per_transaction times (max_connections + max_prepared_transactions). A single transaction that locks many relations takes one slot per lock. Partitioned tables multiply this, because each partition is locked even when a query touches one of them. When the table is full, any session can fail, not just the one holding the locks.',
      symptoms: [
        'Errors appear only for queries touching many partitions or tables',
        'Other sessions fail too when the lock table fills',
        'Problem began after partitioning or adding child tables'
      ],
      errors: ['ERROR: out of shared memory (SQLSTATE 53200)', 'HINT: You might need to increase max_locks_per_transaction.'],
      tags: ['53200', 'out of shared memory', 'max_locks_per_transaction', 'partition', 'lock table'],
      causes: [
        'Partitioned table with hundreds of partitions queried without pruning',
        'Long transaction touching many tables (migrations, DDL)',
        'max_locks_per_transaction left at default'
      ],
      signals: [
        { id: 'pg-out-of-shared-memory', label: 'SQLSTATE 53200 out of shared memory raised', w: 3, group: 'Errors' },
        { id: 'pg-many-partitions', label: 'Queries touch many partitions (pruning not effective)', w: 3, group: 'Data model' },
        { id: 'pg-long-txn-many-tables', label: 'Long transaction locking many relations', w: 2, group: 'Sessions' }
      ],
      checks: {
        postgres: [
          {
            title: 'Current lock count against the lock table size', type: 'SQL',
            code: "SELECT COUNT(*) AS locks_held FROM pg_locks;\nSHOW max_locks_per_transaction;\nSHOW max_connections;\nSHOW max_prepared_transactions;"
          },
          {
            title: 'Sessions holding the most locks', type: 'SQL',
            code: "SELECT pid, usename, application_name, COUNT(*) AS locks\nFROM pg_locks\nWHERE pid IS NOT NULL\nGROUP BY pid, usename, application_name\nORDER BY locks DESC\nLIMIT 10;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Find which session or query takes the most locks', steps: [
          'Use EXPLAIN on the failing query to see how many partitions it touches.'
        ] },
        { risk: 'Caution', title: 'Make queries prune partitions (filter on the partition key)', steps: [
          'The real fix is usually in the query. Add the partition key to WHERE, or move to fewer partitions.'
        ] },
        { risk: 'DBA approval', title: 'Raise max_locks_per_transaction (requires restart)', steps: [
          'The lock table grows by this value times max connections. Calculate the memory cost before changing it.'
        ], code: "ALTER SYSTEM SET max_locks_per_transaction = 256;\n-- restart PostgreSQL to apply" }
      ],
      escalate: 'Escalate when the failure hits unrelated sessions, since the lock table is shared and one query can break the cluster for everyone.'
    },

    {
      id: 'pg-vacuum-horizon-stuck',
      title: 'Autovacuum runs but dead rows stay: xmin horizon held back',
      engines: PG_SCOPE,
      category: 'Storage & Space',
      severity: 'High',
      summary: 'Autovacuum is running, yet dead tuples keep growing. The cleanup horizon is pinned by an old snapshot, an idle-in-transaction session, a stale replication slot, or a prepared transaction, so no row version older than that point can be removed.',
      mechanism: 'Vacuum can remove a dead tuple only if no running transaction, replica feedback, or replication slot still needs a snapshot older than the tuple. The oldest such xmin is the horizon. A single idle-in-transaction session holds it indefinitely, so vacuum cleans up everything newer than that point and nothing older. Tables grow even though autovacuum logs show success.',
      symptoms: [
        'Dead tuples rise steadily after vacuum runs',
        'Autovacuum logs show removable row versions it could not remove',
        'An old idle-in-transaction session exists'
      ],
      errors: ['DETAIL: 1234 dead row versions cannot be removed yet (in autovacuum log)'],
      tags: ['xmin', 'horizon', 'vacuum', 'dead tuples', 'idle in transaction', 'bloat', 'replication slot'],
      causes: [
        'Application leaves transaction open while waiting for a user or remote call',
        'Stale replication slot or standby with hot_standby_feedback',
        'Prepared transaction that was never committed or rolled back'
      ],
      signals: [
        { id: 'pg-idle-xact', label: 'Session idle in transaction for a long time', w: 3, group: 'Sessions' },
        { id: 'pg-dead-tuples-high', label: 'Dead tuples high relative to live tuples', w: 3, group: 'Storage' },
        { id: 'pg-xid-age-high', label: 'Database XID age rising toward autovacuum_freeze_max_age', w: 3, group: 'Storage' },
        { id: 'pg-prepared-xacts-old', label: 'Prepared transaction older than an hour', w: 2, group: 'Sessions' },
        { id: 'pg-vacuum-horizon-stuck', label: 'Autovacuum runs but cannot remove dead rows', w: 2, group: 'Maintenance' }
      ],
      checks: {
        postgres: [
          {
            title: 'Oldest backend xmin and transaction age (the horizon holders)', type: 'SQL',
            code: "SELECT pid, usename, application_name, state, backend_xmin,\n  now() - xact_start AS xact_age, LEFT(query, 120) AS query\nFROM pg_stat_activity\nWHERE backend_xmin IS NOT NULL\nORDER BY age(backend_xmin) DESC\nLIMIT 10;"
          },
          {
            title: 'Replication slots and prepared transactions that can hold xmin', type: 'SQL',
            code: "SELECT slot_name, active, xmin, catalog_xmin FROM pg_replication_slots;\nSELECT gid, prepared, owner, database FROM pg_prepared_xacts ORDER BY prepared;"
          },
          {
            title: 'Dead versus live tuples on the worst tables', type: 'SQL',
            code: "SELECT relname, n_live_tup, n_dead_tup, last_autovacuum\nFROM pg_stat_user_tables\nORDER BY n_dead_tup DESC\nLIMIT 10;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Identify the oldest horizon holder: backend, slot, or prepared transaction', steps: [
          'Only one of the three usually holds the horizon. Fix that one.'
        ] },
        { risk: 'Caution', title: 'Ask the owner to end idle-in-transaction sessions, or set a timeout for the role', steps: [
          'Idle-in-transaction timeouts stop future occurrences without killing current work.'
        ], code: "ALTER ROLE <app_role> SET idle_in_transaction_session_timeout = '5min';" },
        { risk: 'Caution', title: 'Tune autovacuum for the affected tables', steps: [
          'Once the horizon moves, more aggressive settings keep up with churn.'
        ], code: "ALTER TABLE <table> SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_vacuum_cost_limit = 1000);" },
        { risk: 'DBA approval', title: 'Terminate the horizon holder or drop a stale slot', steps: [
          'Dropping a slot breaks the consumer that uses it. Confirm the consumer is gone first.'
        ], code: "SELECT pg_terminate_backend(<pid>);\nSELECT pg_drop_replication_slot('<slot_name>');" }
      ],
      escalate: 'Escalate when xid age approaches the freeze limit (see wraparound guidance in the storage issues). Vacuum cannot protect the data while the horizon is pinned.'
    },

    {
      id: 'pg-prepared-transaction-orphans',
      title: 'Orphaned two-phase commit transactions (prepared transactions)',
      engines: ['postgres', 'epas'],
      category: 'Maintenance & Corruption',
      severity: 'High',
      summary: 'A prepared transaction was never committed or rolled back. It holds locks and a vacuum horizon indefinitely, and it survives restarts until someone resolves it.',
      mechanism: 'Two-phase commit (PREPARE TRANSACTION) writes the transaction to disk and keeps its locks in place until the coordinator sends COMMIT PREPARED or ROLLBACK PREPARED. If the transaction manager crashed or lost its state, the entry stays. It pins the xmin horizon, so vacuum cannot clean rows the transaction might still see, and any table it locked stays locked.',
      symptoms: [
        'Tables that a prepared transaction touched cannot be altered or dropped',
        'Vacuum horizon does not advance even with no long sessions',
        'Old entries in pg_prepared_xacts'
      ],
      errors: ['ERROR: cannot ... because it is being used by prepared transaction', 'Prepared transactions survive restart'],
      tags: ['two-phase', '2pc', 'prepared', 'xa', 'gid', 'orphan', 'transaction manager'],
      causes: [
        'Transaction coordinator crashed between prepare and commit',
        'XA transaction manager misconfigured or lost its log',
        'Application or middleware never sent the second phase'
      ],
      signals: [
        { id: 'pg-prepared-xacts-old', label: 'Prepared transactions older than an hour', w: 3, group: 'Sessions' },
        { id: 'pg-vacuum-horizon-stuck', label: 'Vacuum horizon not advancing', w: 2, group: 'Maintenance' },
        { id: 'pg-xid-age-high', label: 'XID age rising', w: 2, group: 'Storage' }
      ],
      checks: {
        postgres: [
          {
            title: 'Prepared transactions with age and owner', type: 'SQL',
            code: "SELECT gid, prepared, now() - prepared AS age, owner, database\nFROM pg_prepared_xacts\nORDER BY prepared;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Get the gid and check the transaction manager log for that gid', steps: [
          'Never resolve a prepared transaction without knowing whether the coordinator committed or rolled it back.'
        ] },
        { risk: 'DBA approval', title: 'Commit or roll back the prepared transaction as the coordinator decided', steps: [
          'Wrong resolution can split data across systems. Two approvals are a good idea here.'
        ], code: "COMMIT PREPARED '<gid>';\n-- or\nROLLBACK PREPARED '<gid>';" }
      ],
      escalate: 'Escalate to the middleware or distributed-transaction owner. Resolution must follow the coordinator decision.'
    },

    {
      id: 'pg-jit-overhead',
      title: 'JIT compilation costs more than it saves on short queries',
      engines: PG_SCOPE,
      category: 'Performance',
      severity: 'Medium',
      summary: 'PostgreSQL JIT-compiles expressions when estimated cost is above jit_above_cost. On many short OLTP queries the compile time is larger than the execution time, so latency rises without any plan change.',
      mechanism: 'JIT compilation (LLVM) adds generation and optimization time for each query whose estimated cost crosses jit_above_cost. The threshold is a cost estimate, not a time, so a wrongly estimated query can be compiled even when it runs in milliseconds. The JIT section in EXPLAIN ANALYZE shows the time spent generating and optimizing code.',
      symptoms: [
        'Short queries got slower after a version upgrade or a settings change',
        'EXPLAIN ANALYZE shows a large JIT section',
        'Long analytical queries are unaffected'
      ],
      errors: ['No error. Symptoms are latency increase on short statements.'],
      tags: ['jit', 'llvm', 'jit_above_cost', 'explain analyze', 'latency', 'oltp'],
      causes: [
        'JIT enabled globally on an OLTP workload',
        'Cost estimates too high for simple queries',
        'Default jit_above_cost lower than the workload needs'
      ],
      signals: [
        { id: 'pg-jit-overhead', label: 'JIT generation time is a large share of execution time', w: 3, group: 'Plan' },
        { id: 'pg-jit-enabled', label: 'JIT is enabled on this workload', w: 2, group: 'Configuration' },
        { id: 'pg-short-queries-slow', label: 'Short queries slower than before', w: 2, group: 'Performance' }
      ],
      checks: {
        postgres: [
          {
            title: 'JIT settings', type: 'SQL',
            code: "SHOW jit;\nSHOW jit_above_cost;\nSHOW jit_inline_above_cost;\nSHOW jit_optimize_above_cost;"
          },
          {
            title: 'Measure JIT share on the slow statement (wrap DML in a transaction)', type: 'SQL',
            code: "EXPLAIN (ANALYZE, COSTS OFF, TIMING ON) <query>;\n-- read the JIT section: Timing: Generation / Inlining / Optimization / Emission"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Confirm the JIT share in EXPLAIN ANALYZE before changing settings', steps: [
          'If JIT time is a small share, the problem is elsewhere.'
        ] },
        { risk: 'Caution', title: 'Raise jit_above_cost so only expensive queries compile', steps: [
          'Test a value on the affected role first. This is a reload-level change.'
        ], code: "ALTER ROLE <oltp_role> SET jit = off;\n-- or\nALTER SYSTEM SET jit_above_cost = 500000;\nSELECT pg_reload_conf();" },
        { risk: 'Caution', title: 'Keep JIT on for analytics by role, off for OLTP', steps: [
          'Per-role settings keep the benefit for reporting users without slowing the application.'
        ] }
      ],
      escalate: 'Escalate when the change is global and the application team needs a per-role configuration decision.'
    },

    {
      id: 'aurora-pg-replica-lag',
      title: 'Aurora PostgreSQL reader lag and long reader queries',
      engines: ['aurora-pg'],
      category: 'High Availability',
      severity: 'High',
      summary: 'Readers serve stale data because replica lag has grown. Often a long query on a reader holds back the replica apply, or the writer is generating changes faster than the reader can apply them.',
      mechanism: 'Aurora readers attach to the shared storage volume and apply cache invalidations from the writer. Lag grows when the reader is busy with long queries that conflict with applied changes, or when the writer generates a burst of changes. The aurora_replica_status() function reports lag per reader in milliseconds.',
      symptoms: [
        'Readers show stale data after writes',
        'Reader CPU high with long-running queries',
        'Replica lag alarm in CloudWatch'
      ],
      errors: ['No error. Symptoms are stale reads and lag alarms.'],
      tags: ['aurora', 'reader', 'replica lag', 'aurora_replica_status', 'stale read', 'cloudwatch'],
      causes: [
        'Long analytical query on a reader during a write burst',
        'Reader undersized for the writer workload',
        'Application routes writes-then-read to a reader'
      ],
      signals: [
        { id: 'aurora-replica-lag', label: 'Reader lag above 1000 ms in aurora_replica_status()', w: 3, group: 'Replication' },
        { id: 'aurora-reader-cpu-high', label: 'Reader CPU high', w: 2, group: 'Resources' },
        { id: 'aurora-long-reader-query', label: 'Long query running on the reader', w: 3, group: 'Sessions' }
      ],
      checks: {
        'aurora-pg': [
          {
            title: 'Lag per reader (run on the writer)', type: 'SQL',
            code: "SELECT server_id, replica_lag_in_msec, is_current, last_update_timestamp\nFROM aurora_replica_status();"
          },
          {
            title: 'Long-running queries on the reader', type: 'SQL',
            code: "SELECT pid, now() - query_start AS runtime, state, LEFT(query, 200) AS query\nFROM pg_stat_activity\nWHERE state <> 'idle' ORDER BY runtime DESC LIMIT 10;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Check whether lag tracks the long query runtime on the reader', steps: [
          'Correlate the lag spike with the reader query start time.'
        ] },
        { risk: 'Caution', title: 'Move long reports to a dedicated reader or to a restored snapshot', steps: [
          'Keep the read-scaling reader for short queries. Long reports get their own instance.'
        ] },
        { risk: 'Caution', title: 'Add reader capacity or change routing for read-after-write paths', steps: [
          'Route read-after-write requests to the writer, or wait for lag to clear.'
        ] },
        { risk: 'DBA approval', title: 'Cancel the long reader query', steps: [
          'Confirm with the owner first.'
        ], code: "SELECT pg_cancel_backend(<pid>);" }
      ],
      escalate: 'Escalate when lag alarms fire during business hours, because stale reads affect users directly.'
    },

    {
      id: 'epas-redwood-compat',
      title: 'EDB Advanced Server: Oracle compatibility (Redwood) breaks DATE and package code',
      engines: ['epas'],
      category: 'Compatibility',
      severity: 'High',
      summary: 'Oracle-compatible code behaves differently under EDB Redwood settings. DATE values change type or precision, and packages become invalid after a change to the compatibility layer.',
      mechanism: 'Redwood mode makes DATE map to timestamp with Oracle-like behaviour, which changes comparisons, arithmetic and implicit casts. Code written for one setting can compile yet return different results or fail at run time under the other. Packages depend on compile-time resolution, so a change to a referenced object invalidates the package until it is recompiled.',
      symptoms: [
        'Dates have time portions that the application did not expect',
        'Package or procedure fails after a schema change',
        'Same code behaves differently in another environment'
      ],
      errors: ['Invalid package body after a dependent object changed', 'Date comparison or truncation results differ between environments'],
      tags: ['epas', 'redwood', 'oracle compatibility', 'date', 'timestamp', 'package', 'plsql'],
      causes: [
        'edb_redwood_date setting differs between environments',
        'Dependent object changed without recompiling the package',
        'Application assumes Oracle DATE precision that is not set'
      ],
      signals: [
        { id: 'epas-redwood-date-mismatch', label: 'edb_redwood_date setting differs between environments', w: 3, group: 'Configuration' },
        { id: 'epas-package-invalid', label: 'Package or procedure marked invalid', w: 2, group: 'Objects' },
        { id: 'epas-plsql-port-errors', label: 'Errors after porting PL/SQL code', w: 2, group: 'Errors' }
      ],
      checks: {
        epas: [
          {
            title: 'Redwood DATE setting', type: 'SQL',
            code: "SHOW edb_redwood_date;"
          },
          {
            title: 'Invalid objects (Oracle-compatible dictionary view; confirm on your EPAS version)', type: 'SQL',
            code: "SELECT owner, object_type, object_name FROM dba_objects WHERE status = 'INVALID';"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compare edb_redwood_date between the failing and working environments', steps: [
          'A different value explains most date-related differences.'
        ] },
        { risk: 'Caution', title: 'Recompile invalid packages after dependency changes', steps: [
          'Recompile in dependency order, then check the invalid list again.'
        ], code: "ALTER PACKAGE <schema>.<package> COMPILE;\nALTER PACKAGE <schema>.<package> COMPILE BODY;" },
        { risk: 'DBA approval', title: 'Align the Redwood setting across environments (affects behaviour globally)', steps: [
          'Change in a test environment first and rerun the regression suite. This is an application-impacting change.'
        ] }
      ],
      escalate: 'Escalate to the application owner for any change to Redwood settings, since it changes query results.'
    },

    /* ================================ MYSQL FAMILY ================================ */
    {
      id: 'my-mdl-pileup',
      title: 'Metadata lock pileup: DDL waits behind a long transaction and blocks everything',
      engines: ['mysql', 'aurora-mysql'],
      category: 'Locking & Blocking',
      severity: 'Critical',
      summary: 'An ALTER or other DDL waits for a metadata lock held by a long transaction. Every new query on that table queues behind the pending DDL, so the whole application stalls.',
      mechanism: 'Metadata locks (MDL) protect table definitions. A DDL needs an exclusive MDL, which it cannot get while any open transaction holds a shared MDL on the table. The pending DDL then blocks all new statements on that table, even plain SELECTs, because they need a shared MDL that queues behind it. The stall appears small in CPU and large in wait time.',
      symptoms: [
        'Sudden hang on one table while other tables work',
        'A metadata lock wait appears in the processlist',
        'Schema change was started during business hours'
      ],
      errors: ['ERROR 1205 (Lock wait timeout exceeded)', 'Waiting for table metadata lock (processlist state)'],
      tags: ['mdl', 'metadata lock', 'alter table', 'ddl', 'hang', '1205', 'processlist'],
      causes: [
        'Long transaction left open on the table',
        'DDL run without a lock_wait_timeout',
        'Schema change executed with a blocking algorithm during peak'
      ],
      signals: [
        { id: 'my-mdl-pending', label: 'Pending metadata lock on a table', w: 3, group: 'Locks' },
        { id: 'my-ddl-running', label: 'DDL statement waiting or running on the same table', w: 3, group: 'Sessions' },
        { id: 'my-long-txn-holding-mdl', label: 'Open transaction older than the DDL wait', w: 3, group: 'Sessions' },
        { id: 'my-app-hang', label: 'Application queries on the table hang', w: 1, group: 'Reported symptom' }
      ],
      checks: {
        mysql: [
          {
            title: 'Pending metadata locks and who holds them', type: 'SQL',
            code: "SELECT object_schema, object_name, lock_type, lock_status, owner_thread_id\nFROM performance_schema.metadata_locks\nWHERE object_type = 'TABLE' AND lock_status IN ('PENDING', 'GRANTED')\nORDER BY lock_status;"
          },
          {
            title: 'Blocking tree (sys schema)', type: 'SQL',
            code: "SELECT * FROM sys.schema_table_lock_waits;"
          },
          {
            title: 'Open transactions older than 60 seconds', type: 'SQL',
            code: "SELECT trx_id, trx_started, trx_mysql_thread_id, trx_rows_modified, trx_query\nFROM information_schema.innodb_trx\nWHERE trx_started < NOW() - INTERVAL 60 SECOND\nORDER BY trx_started;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Identify the holder of the shared MDL and the pending DDL', steps: [
          'The holder is usually an open transaction from an application or a forgotten session.'
        ] },
        { risk: 'Caution', title: 'Ask the holder to commit or roll back, then let the DDL run', steps: [
          'Once the holder ends, queued statements drain in order.'
        ] },
        { risk: 'Caution', title: 'Always set a lock wait timeout before DDL on busy tables', steps: [
          'A DDL that cannot get its lock should fail fast, not block everything.'
        ], code: "SET SESSION lock_wait_timeout = 10;\nALTER TABLE <table> ADD COLUMN <col> INT, ALGORITHM=INPLACE, LOCK=NONE;" },
        { risk: 'DBA approval', title: 'Kill the pending DDL or the long transaction', steps: [
          'Killing a DDL can leave a partial change on some engines. Check the algorithm used before killing.'
        ], code: "KILL <processlist_id>;" }
      ],
      escalate: 'Treat as Critical when the table is central to the application. Escalate immediately with the processlist and the lock tree.'
    },

    {
      id: 'my-history-list-growth',
      title: 'InnoDB history list growing: purge cannot keep up with long read views',
      engines: ['mysql', 'aurora-mysql'],
      category: 'Storage & Space',
      severity: 'High',
      summary: 'Old row versions accumulate in undo because a long-running read view prevents purge from removing them. The history list length keeps growing, and reads and writes slow as version chains get longer.',
      mechanism: 'InnoDB keeps undo records for any row version a consistent read may still need. Purge removes those records only when no read view older than them exists. A single long read view, such as an open transaction from a reporting or idle session, stops the purge horizon. The History list length in SHOW ENGINE INNODB STATUS is the count of undo records not yet purged.',
      symptoms: [
        'History list length in the engine status grows over hours',
        'Reads slow down on frequently updated tables',
        'ibdata or undo tablespace grows without data growth'
      ],
      errors: ['No error. Symptoms are growing undo and slower reads.'],
      tags: ['history list', 'purge', 'undo', 'read view', 'innodb', 'long transaction', 'ibdata'],
      causes: [
        'Open transaction from a report or idle session',
        'Repeatable read with long-lived snapshots',
        'Purge threads too few for the write rate'
      ],
      signals: [
        { id: 'my-history-list-growing', label: 'History list length rising over time', w: 3, group: 'Engine status' },
        { id: 'my-long-read-view', label: 'Read view older than an hour', w: 3, group: 'Sessions' },
        { id: 'my-purge-lag', label: 'Purge lagging behind the write rate', w: 2, group: 'Engine status' }
      ],
      checks: {
        mysql: [
          {
            title: 'History list length (look for the History list length line)', type: 'SQL',
            code: "SHOW ENGINE INNODB STATUS\\G\n-- Find: History list length N"
          },
          {
            title: 'Oldest open InnoDB transactions', type: 'SQL',
            code: "SELECT trx_id, trx_started, trx_mysql_thread_id, trx_state, trx_rows_modified\nFROM information_schema.innodb_trx\nORDER BY trx_started\nLIMIT 10;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Track the history list length over several samples', steps: [
          'A steady rise confirms purge is blocked. A short spike during a batch is normal.'
        ] },
        { risk: 'Caution', title: 'Ask the owner to commit or close the oldest read view', steps: [
          'Reports should run on a replica where possible.'
        ] },
        { risk: 'Caution', title: 'Use READ COMMITTED for workloads that do not need repeatable snapshots', steps: [
          'Read committed releases read views per statement, so purge can advance.'
        ], code: "SET GLOBAL transaction_isolation = 'READ-COMMITTED';" },
        { risk: 'DBA approval', title: 'Kill the oldest read-view session', steps: [
          'Confirm rollback cost first. Killing a large transaction can take a long time to roll back.'
        ], code: "KILL <trx_mysql_thread_id>;" }
      ],
      escalate: 'Escalate when undo growth threatens disk space, or when reads degrade across many tables.'
    },

    {
      id: 'my-replica-sql-thread-stopped',
      title: 'Replica SQL thread stopped: duplicate key or writes on the replica',
      engines: ['mysql', 'aurora-mysql'],
      category: 'High Availability',
      severity: 'High',
      summary: 'The replica stopped applying events because one event failed, often a duplicate key caused by a write that reached the replica directly. Lag grows until someone resolves the error.',
      mechanism: 'The replica SQL thread applies binlog events in order. If an event fails, the thread stops and the error is recorded in Last_SQL_Error. Common causes are writes accepted on the replica (read_only and super_read_only not set), a row that already exists because of a manual fix, or a non-deterministic statement. Skipping the event makes the replica diverge from the source, so the fix needs a decision, not just a skip.',
      symptoms: [
        'Seconds_Behind_Source grows, or is NULL',
        'Replica_SQL_Running shows No',
        'Last_SQL_Error describes a key conflict or a missing row'
      ],
      errors: ['Last_SQL_Error: Could not execute Write_rows event (1062 Duplicate entry)', 'Last_SQL_Error: Could not execute Update_rows event (1032 Can\'t find record)'],
      tags: ['replica', 'replication', '1062', '1032', 'duplicate', 'read_only', 'sql thread', 'gtid'],
      causes: [
        'Application or user wrote to the replica',
        'Manual data fix applied to one side only',
        'Replica not set to read-only'
      ],
      signals: [
        { id: 'my-replica-sql-stopped', label: 'Replica_SQL_Running is No', w: 3, group: 'Replication' },
        { id: 'my-duplicate-key-on-replica', label: 'Last_SQL_Error is a duplicate or missing-row error', w: 3, group: 'Replication' },
        { id: 'my-replica-writes-allowed', label: 'Replica accepts writes (read_only off)', w: 2, group: 'Configuration' },
        { id: 'my-replica-lag', label: 'Seconds_Behind_Source high or NULL', w: 2, group: 'Replication' }
      ],
      checks: {
        mysql: [
          {
            title: 'Replica state and last error (run on the replica)', type: 'SQL',
            code: "SHOW REPLICA STATUS;\n-- Check: Replica_IO_Running, Replica_SQL_Running, Seconds_Behind_Source,\n--        Last_SQL_Error, Source_Log_File, Exec_Source_Log_Pos\n-- Versions before 8.0.22: SHOW SLAVE STATUS and *_Master_* names"
          },
          {
            title: 'Write protection on the replica', type: 'SQL',
            code: "SELECT @@global.read_only AS read_only, @@global.super_read_only AS super_read_only;"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Read the failing event and the row it touched before anything else', steps: [
          'Compare the row on source and replica. The error tells you which side diverged.'
        ] },
        { risk: 'Caution', title: 'Block writes on the replica', steps: [
          'Set both read-only flags so no application can write there.'
        ], code: "SET GLOBAL read_only = ON;\nSET GLOBAL super_read_only = ON;" },
        { risk: 'Caution', title: 'Restart the SQL thread once the cause is corrected', steps: [
          'Only after the divergence on the row is fixed, or the error will return.'
        ], code: "START REPLICA SQL_THREAD;" },
        { risk: 'DBA approval', title: 'Skip the failing event (creates divergence; document and reconcile)', steps: [
          'Skipping a transaction makes the replica different from the source. Use only with a reconciliation plan.'
        ] },
        { risk: 'DBA approval', title: 'Rebuild the replica from a fresh backup', steps: [
          'The clean fix when divergence is unknown. Use a consistent snapshot with its GTID or position.'
        ] }
      ],
      escalate: 'Escalate before any skip. Divergence is silent and shows up later as wrong reports or failed failovers.'
    },

    {
      id: 'my-gap-lock-deadlock',
      title: 'Gap-lock deadlocks from INSERT ... ON DUPLICATE KEY and REPEATABLE READ',
      engines: ['mysql'],
      category: 'Locking & Blocking',
      severity: 'Medium',
      summary: 'Under REPEATABLE READ, InnoDB takes gap locks to block phantom inserts. Two transactions that insert into the same index gap take gap locks in opposite order, and the engine picks a victim.',
      mechanism: 'Under REPEATABLE READ, locking reads and writes take next-key locks: record locks plus the gap before the record. INSERT ... ON DUPLICATE KEY UPDATE and SELECT ... FOR UPDATE on a range take gap locks even when no row matches. Two sessions that each take a gap lock and then try to insert into the other gap form a cycle. READ COMMITTED avoids most gap locks, because they are used only for foreign key and duplicate checks.',
      symptoms: [
        'Deadlock errors on upserts or range updates',
        'Deadlock graph shows gap locks on the same index',
        'Problem appears under concurrency, not with single sessions'
      ],
      errors: ['ERROR 1213 (Deadlock found when trying to get lock; try restarting transaction)'],
      tags: ['gap lock', 'next-key lock', 'repeatable read', 'upsert', 'on duplicate key', '1213', 'deadlock'],
      causes: [
        'Upserts in a transaction with a broad range read',
        'REPEATABLE READ used for OLTP writes',
        'No retry logic in the application'
      ],
      signals: [
        { id: 'my-gap-lock-deadlock', label: 'Deadlock involves gap or next-key locks', w: 3, group: 'Locks' },
        { id: 'my-insert-on-dup', label: 'Workload uses INSERT ... ON DUPLICATE KEY UPDATE', w: 2, group: 'Workload' },
        { id: 'my-rr-isolation', label: 'Isolation is REPEATABLE READ', w: 2, group: 'Configuration' },
        { id: 'my-deadlock-retries-missing', label: 'Application does not retry on error 1213', w: 1, group: 'Application' }
      ],
      checks: {
        mysql: [
          {
            title: 'Isolation level in effect', type: 'SQL',
            code: "SELECT @@transaction_isolation;"
          },
          {
            title: 'Latest deadlock with the locks involved', type: 'SQL',
            code: "SHOW ENGINE INNODB STATUS\\G\n-- Read the section: LATEST DETECTED DEADLOCK (lock modes: X, S, gap, insert intention)"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Capture the deadlock section and the two statements', steps: [
          'Developers need the statements and index names. Save them before the next deadlock overwrites the section.'
        ] },
        { risk: 'Caution', title: 'Use READ COMMITTED for the affected workload', steps: [
          'Test first: some code relies on repeatable reads. Check the application queries for that assumption.'
        ], code: "SET SESSION transaction_isolation = 'READ-COMMITTED';" },
        { risk: 'Caution', title: 'Retry on error 1213 with bounded backoff', steps: [
          'Three attempts with jitter is usually enough. Log every retry.'
        ] },
        { risk: 'Caution', title: 'Make both transactions take locks in the same key order', steps: [
          'Sort upsert batches by key before executing them.'
        ] }
      ],
      escalate: 'Escalate to the developers with the deadlock section. Isolation and ordering changes need application testing.'
    }

  ]);
})(window.DBT);
