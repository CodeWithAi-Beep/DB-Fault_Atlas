/*
 * Evidence rules: each rule reads pasted command output and reports a finding.
 * "implies" lists hypothesis signal ids the finding supports; the Evidence Lab can
 * push those into the Workbench. Thresholds are starting points, not universal limits.
 */
(function (DBT) {
  'use strict';

  const DEAD_ROW_FLOOR = 10000;
  const DEAD_TO_LIVE_RATIO = 0.2;
  const PG_XID_AGE_LIMIT = 1500000000;
  const PG_CHECKPOINT_REQUEST_SHARE = 0.5;
  const PG_CHECKPOINT_REQUEST_FLOOR = 100;
  const PG_PREPARED_AGE_MS = 60 * 60 * 1000;
  const PG_JIT_SHARE = 0.3;
  const AURORA_LAG_MS = 1000;
  const MYSQL_LAG_SECONDS = 60;
  const MYSQL_HISTORY_LIMIT = 1000000;
  const MONGO_SECONDARY_LAG_SECONDS = 10;
  const MONGO_OPLOG_MIN_SECONDS = 86400;
  const MONGO_CACHE_FULL_SHARE = 0.95;
  const MONGO_CACHE_DIRTY_SHARE = 0.2;
  const SS_SINGLE_USE_SHARE = 0.5;
  const SS_SINGLE_USE_MB = 200;
  const SS_VERSION_STORE_MB = 1024;
  const RUNNABLE_QUEUE_LIMIT = 2;
  const REDIS_MEMORY_SHARE = 0.9;
  const REDIS_HIT_FLOOR = 0.8;
  const REDIS_FORK_USEC = 100000;
  const CASS_PENDING_LIMIT = 20;
  const CASS_SSTABLE_LIMIT = 10;
  const CASS_TOMBSTONE_LIMIT = 100;
  const OS_HEAP_PERCENT = 85;
  const ORA_VERSION_LIMIT = 20;
  const ORA_GC_SECONDS = 10;

  function toMs(value) {
    if (value && typeof value === 'object' && value.$date) return Date.parse(value.$date);
    if (typeof value === 'string') return Date.parse(value);
    return NaN;
  }

  function pgTimestamp(text) {
    return Date.parse(String(text).replace(' ', 'T').replace(/\+(\d\d)$/, '+$1:00'));
  }

  function mongoCache(json) {
    if (!json) return null;
    if (json.wiredTiger && json.wiredTiger.cache) return json.wiredTiger.cache;
    if (json['bytes currently in the cache'] !== undefined) return json;
    return null;
  }

  function opensearchNodes(json) {
    return json && json.nodes ? Object.values(json.nodes) : [];
  }

  DBT.addRules([

    /* ================================ ORACLE ================================ */
    {
      id: 'ora-blocking-rows',
      engines: ['oracle'], title: 'Blocked sessions present', severity: 'High',
      implies: ['ora-blocking-session-present'],
      test(u) {
        const blocked = u.rows().filter((r) => r.blocking_session && r.blocking_session.toLowerCase() !== 'null');
        if (!blocked.length) return null;
        return { detail: blocked.length + ' session(s) report a blocking_session. Trace the chain to its head.' };
      }
    },
    {
      id: 'ora-01555-text',
      engines: ['oracle'], title: 'ORA-01555 snapshot too old in output', severity: 'High',
      implies: ['ora-01555-seen'],
      test(u) {
        if (!u.has(/ORA-01555/)) return null;
        return { detail: 'ORA-01555 found in the pasted output. A read needed undo that was already overwritten.' };
      }
    },
    {
      id: 'ora-undo-space-errors',
      engines: ['oracle'], title: 'Undo space errors in v$undostat', severity: 'High',
      implies: ['ora-undo-space-pressure'],
      test(u) {
        const bad = u.rows().filter((r) => u.num(r.nospaceerrcnt) > 0);
        if (!bad.length) return null;
        return { detail: bad.length + ' sample(s) show undo no-space errors. Undo is too small for the retention or the write rate.' };
      }
    },
    {
      id: 'ora-literal-sql-cursors',
      engines: ['oracle'], title: 'Statements with many child cursors', severity: 'High',
      implies: ['ora-hard-parse-high', 'ora-literal-sql'],
      test(u) {
        const heavy = u.rows().filter((r) => u.num(r.version_count) > ORA_VERSION_LIMIT);
        if (!heavy.length) return null;
        const worst = Math.max(...heavy.map((r) => u.num(r.version_count)));
        return { detail: heavy.length + ' statement(s) with more than ' + ORA_VERSION_LIMIT + ' child cursors (worst: ' + worst + '). Likely literal SQL.' };
      }
    },
    {
      id: 'ora-gc-waits',
      engines: ['oracle'], title: 'Global cache waits (RAC) elevated', severity: 'High',
      implies: ['ora-gc-buffer-busy-waits'],
      test(u) {
        const hot = u.rows().filter((r) => /gc/i.test(r.event || '') && u.num(r.time_waited_sec) > ORA_GC_SECONDS);
        if (!hot.length) return null;
        return { detail: hot.length + ' global cache wait event(s) above ' + ORA_GC_SECONDS + ' s. Check the hot segment in ASH.' };
      }
    },

    /* ============================== SQL SERVER ============================== */
    {
      id: 'ss-single-use-share',
      engines: ['sqlserver'], title: 'Plan cache dominated by single-use plans', severity: 'Medium',
      implies: ['ss-single-use-plans'],
      test(u) {
        const bad = u.rows().filter((r) => {
          const plans = u.num(r.plans);
          const singleUse = u.num(r.single_use);
          return plans > 0 && singleUse / plans > SS_SINGLE_USE_SHARE && u.num(r.size_mb) > SS_SINGLE_USE_MB;
        });
        if (!bad.length) return null;
        return { detail: bad.map((r) => r.objtype + ': ' + r.single_use + ' of ' + r.plans + ' plans single-use, ' + r.size_mb + ' MB').join('; ') };
      }
    },
    {
      id: 'ss-version-store-size',
      engines: ['sqlserver'], title: 'Version store large in tempdb', severity: 'High',
      implies: ['ss-version-store-growth'],
      test(u) {
        const big = u.rows().filter((r) => u.num(r.version_store_mb) > SS_VERSION_STORE_MB);
        if (!big.length) return null;
        return { detail: 'Version store is ' + big[0].version_store_mb + ' MB. A long snapshot transaction is likely pinning it.' };
      }
    },
    {
      id: 'ss-threadpool-text',
      engines: ['sqlserver'], title: 'THREADPOOL waits in output', severity: 'Critical',
      implies: ['ss-threadpool-waits'],
      test(u) {
        if (!u.has(/THREADPOOL/)) return null;
        return { detail: 'THREADPOOL appears in the output. Workers are exhausted or blocked.' };
      }
    },
    {
      id: 'ss-runnable-average',
      engines: ['sqlserver'], title: 'Scheduler runnable queue high', severity: 'High',
      implies: ['ss-runnable-queue'],
      test(u) {
        const rows = u.rows().filter((r) => r.runnable_tasks_count !== undefined);
        if (!rows.length) return null;
        const average = rows.reduce((sum, r) => sum + u.num(r.runnable_tasks_count), 0) / rows.length;
        if (!(average > RUNNABLE_QUEUE_LIMIT)) return null;
        return { detail: 'Average runnable tasks per scheduler is ' + average.toFixed(1) + ' (limit ' + RUNNABLE_QUEUE_LIMIT + ').' };
      }
    },

    /* ============================ POSTGRESQL FAMILY ============================ */
    {
      id: 'pg-idle-in-transaction',
      engines: ['postgres'], title: 'Sessions idle in transaction', severity: 'High',
      implies: ['pg-idle-xact'],
      test(u) {
        const idle = u.rows().filter((r) => /idle in transaction/i.test(r.state || ''));
        if (!idle.length) return null;
        return { detail: idle.length + ' session(s) idle in transaction. Each one holds a snapshot that blocks vacuum cleanup.' };
      }
    },
    {
      id: 'pg-dead-tuple-ratio',
      engines: ['postgres'], title: 'Dead tuples high relative to live rows', severity: 'High',
      implies: ['pg-dead-tuples-high'],
      test(u) {
        const bloated = u.rows().filter((r) => {
          const live = u.num(r.n_live_tup);
          const dead = u.num(r.n_dead_tup);
          return dead > DEAD_ROW_FLOOR && live > 0 && dead / live > DEAD_TO_LIVE_RATIO;
        });
        if (!bloated.length) return null;
        return { detail: bloated.length + ' table(s) with dead rows above ' + DEAD_TO_LIVE_RATIO * 100 + '% of live rows.' };
      }
    },
    {
      id: 'pg-xid-age',
      engines: ['postgres'], title: 'Transaction ID age near freeze limit', severity: 'Critical',
      implies: ['pg-xid-age-high'],
      test(u) {
        const old = u.rows().filter((r) => u.num(r.xid_age) > PG_XID_AGE_LIMIT);
        if (!old.length) return null;
        return { detail: 'Highest XID age is ' + old[0].xid_age + '. Vacuum must freeze before the wraparound limit.' };
      }
    },
    {
      id: 'pg-requested-checkpoints',
      engines: ['postgres'], exclude: ['aurora-pg'], title: 'Checkpoints mostly requested, not timed', severity: 'High',
      implies: ['pg-checkpoints-requested'],
      test(u) {
        const row = u.rows().find((r) => r.checkpoints_req !== undefined && r.checkpoints_timed !== undefined);
        if (!row) return null;
        const requested = u.num(row.checkpoints_req);
        const timed = u.num(row.checkpoints_timed);
        if (!(requested > PG_CHECKPOINT_REQUEST_FLOOR && requested > timed * PG_CHECKPOINT_REQUEST_SHARE)) return null;
        return { detail: 'Requested ' + requested + ' vs timed ' + timed + ' checkpoints. WAL volume is driving checkpoints.' };
      }
    },
    {
      id: 'pg-prepared-old',
      engines: ['postgres'], title: 'Prepared transactions older than one hour', severity: 'High',
      implies: ['pg-prepared-xacts-old'],
      test(u) {
        const now = Date.now();
        const old = u.rows().filter((r) => {
          const started = pgTimestamp(r.prepared || '');
          return Number.isFinite(started) && now - started > PG_PREPARED_AGE_MS;
        });
        if (!old.length) return null;
        return { detail: old.length + ' prepared transaction(s) older than an hour. Confirm their coordinator decision.' };
      }
    },
    {
      id: 'pg-jit-share',
      engines: ['postgres'], title: 'JIT time is a large share of execution time', severity: 'Medium',
      implies: ['pg-jit-overhead'],
      test(u) {
        const jitTotal = u.capture(/Timing:[^\n]*Total\s+([\d.]+)\s*ms/);
        const execution = u.capture(/Execution Time:\s*([\d.]+)\s*ms/);
        if (!Number.isFinite(jitTotal) || !Number.isFinite(execution) || execution <= 0) return null;
        const share = jitTotal / execution;
        if (share < PG_JIT_SHARE) return null;
        return { detail: 'JIT total ' + jitTotal + ' ms of ' + execution + ' ms execution (' + Math.round(share * 100) + '%).' };
      }
    },
    {
      id: 'aurora-pg-reader-lag',
      engines: ['aurora-pg'], title: 'Aurora reader lag above threshold', severity: 'High',
      implies: ['aurora-replica-lag'],
      test(u) {
        const lagging = u.rows().filter((r) => u.num(r.replica_lag_in_msec) > AURORA_LAG_MS);
        if (!lagging.length) return null;
        return { detail: lagging.length + ' reader(s) above ' + AURORA_LAG_MS + ' ms lag (worst ' + lagging[0].replica_lag_in_msec + ' ms).' };
      }
    },

    /* ================================ MYSQL FAMILY ================================ */
    {
      id: 'my-replica-lag-kv',
      engines: ['mysql'], title: 'Replica lag high or unknown', severity: 'High',
      implies: ['my-replica-lag'],
      test(u) {
        const kv = u.kv();
        const raw = kv.seconds_behind_source !== undefined ? kv.seconds_behind_source : kv.seconds_behind_master;
        if (raw === undefined) return null;
        if (raw.toUpperCase() === 'NULL') return { detail: 'Seconds_Behind_Source is NULL. The replica is not applying events.' };
        if (u.num(raw) >= MYSQL_LAG_SECONDS) return { detail: 'Replica is ' + raw + ' seconds behind the source.' };
        return null;
      }
    },
    {
      id: 'my-replica-sql-stopped-kv',
      engines: ['mysql'], title: 'Replica SQL thread stopped', severity: 'Critical',
      implies: ['my-replica-sql-stopped'],
      test(u) {
        const kv = u.kv();
        const running = kv.replica_sql_running !== undefined ? kv.replica_sql_running : kv.slave_sql_running;
        if (!running || running.toLowerCase() !== 'no') return null;
        return { detail: 'SQL thread is not running. Read Last_SQL_Error before doing anything else.' };
      }
    },
    {
      id: 'my-replica-duplicate-error',
      engines: ['mysql'], title: 'Replica error is a duplicate or missing row', severity: 'Critical',
      implies: ['my-duplicate-key-on-replica'],
      test(u) {
        const kv = u.kv();
        const error = kv.last_sql_error || '';
        if (!/1062|1032|Duplicate entry|Can't find record/i.test(error)) return null;
        return { detail: 'Last_SQL_Error reports a duplicate or missing-row conflict. The replica has diverged from the source.' };
      }
    },
    {
      id: 'my-replica-writable',
      engines: ['mysql'], title: 'Replica accepts writes', severity: 'High',
      implies: ['my-replica-writes-allowed'],
      test(u) {
        const kv = u.kv();
        const readOnly = kv.read_only !== undefined ? kv.read_only : kv.super_read_only;
        if (readOnly === undefined) return null;
        if (readOnly !== '0' && readOnly.toLowerCase() !== 'off') return null;
        return { detail: 'read_only is off on this server. Application writes can reach a replica.' };
      }
    },
    {
      id: 'my-mdl-pending-rows',
      engines: ['mysql'], title: 'Pending metadata lock', severity: 'Critical',
      implies: ['my-mdl-pending'],
      test(u) {
        const pending = u.rows().filter((r) => (r.lock_status || '').toUpperCase() === 'PENDING');
        if (!pending.length) return null;
        return { detail: pending.length + ' pending metadata lock(s). A DDL or a queued statement is waiting behind a transaction.' };
      }
    },
    {
      id: 'my-history-list-length',
      engines: ['mysql'], title: 'InnoDB history list length high', severity: 'High',
      implies: ['my-history-list-growing'],
      test(u) {
        const length = u.capture(/History list length\s+(\d+)/);
        if (!(length > MYSQL_HISTORY_LIMIT)) return null;
        return { detail: 'History list length is ' + length + '. Purge is blocked by an old read view.' };
      }
    },
    {
      id: 'my-gap-lock-deadlock-text',
      engines: ['mysql'], title: 'Deadlock involving gap or next-key locks', severity: 'High',
      implies: ['my-gap-lock-deadlock'],
      test(u) {
        if (!u.has(/LATEST DETECTED DEADLOCK/) || !u.has(/gap lock|next-key lock|insert intention/i)) return null;
        return { detail: 'The latest deadlock section involves gap or next-key locks.' };
      }
    },

    /* ================================ DB2 ================================ */
    {
      id: 'db2-lock-escalation-rows',
      engines: ['db2'], title: 'Lock escalations recorded', severity: 'High',
      implies: ['db2-lock-escalations'],
      test(u) {
        const row = u.rows().find((r) => r.lock_escals !== undefined);
        if (!row || !(u.num(row.lock_escals) > 0)) return null;
        return { detail: 'LOCK_ESCALS is ' + row.lock_escals + '. Lock list or MAXLOCKS is too small for the batch pattern.' };
      }
    },
    {
      id: 'db2-log-full-code',
      engines: ['db2'], title: 'SQL0964C transaction log full', severity: 'Critical',
      implies: ['db2-log-full-sqlstate'],
      test(u) {
        if (!u.has(/SQL0964C/)) return null;
        return { detail: 'SQL0964C in the output. Active log space is exhausted; find the oldest unit of work.' };
      }
    },

    /* ================================ MONGODB ================================ */
    {
      id: 'mongo-cache-full',
      engines: ['mongodb'], exclude: ['documentdb'], title: 'WiredTiger cache nearly full', severity: 'High',
      implies: ['mongo-cache-full'],
      test(u) {
        const cache = mongoCache(u.json());
        if (!cache) return null;
        const used = u.num(cache['bytes currently in the cache']);
        const max = u.num(cache['maximum bytes configured']);
        if (!(max > 0) || used / max < MONGO_CACHE_FULL_SHARE) return null;
        return { detail: 'Cache is ' + Math.round((used / max) * 100) + '% full.' };
      }
    },
    {
      id: 'mongo-cache-dirty',
      engines: ['mongodb'], exclude: ['documentdb'], title: 'Dirty bytes high in WiredTiger cache', severity: 'High',
      implies: ['mongo-cache-dirty-high'],
      test(u) {
        const cache = mongoCache(u.json());
        if (!cache) return null;
        const used = u.num(cache['bytes currently in the cache']);
        const dirty = u.num(cache['tracked dirty bytes in the cache']);
        if (!(used > 0) || dirty / used < MONGO_CACHE_DIRTY_SHARE) return null;
        return { detail: 'Dirty bytes are ' + Math.round((dirty / used) * 100) + '% of cache.' };
      }
    },
    {
      id: 'mongo-secondary-lag-json',
      engines: ['mongodb'], exclude: ['documentdb'], title: 'Secondary lags the primary (rs.status)', severity: 'High',
      implies: ['mongo-secondary-lag'],
      test(u) {
        const json = u.json();
        if (!json || !Array.isArray(json.members)) return null;
        const primary = json.members.find((m) => m.stateStr === 'PRIMARY');
        if (!primary) return null;
        const primaryMs = toMs(primary.optimeDate);
        const laggards = json.members
          .filter((m) => m.stateStr === 'SECONDARY')
          .map((m) => ({ name: m.name, lag: (primaryMs - toMs(m.optimeDate)) / 1000 }))
          .filter((m) => Number.isFinite(m.lag) && m.lag > MONGO_SECONDARY_LAG_SECONDS);
        if (!laggards.length) return null;
        return { detail: laggards.map((m) => m.name + ' ' + Math.round(m.lag) + ' s behind').join('; ') };
      }
    },
    {
      id: 'mongo-collscan-text',
      engines: ['mongodb'], title: 'COLLSCAN in query plan', severity: 'High',
      implies: ['mongo-collscan'],
      test(u) {
        if (!u.has(/COLLSCAN/)) return null;
        return { detail: 'A COLLSCAN stage appears in the pasted plan. No index serves this query shape.' };
      }
    },
    {
      id: 'mongo-oplog-window-text',
      engines: ['mongodb'], exclude: ['documentdb'], title: 'Oplog window shorter than one day', severity: 'High',
      implies: ['mongo-oplog-window-short'],
      test(u) {
        const seconds = u.capture(/log length start to end:\s*(\d+)\s*secs/);
        if (!(seconds < MONGO_OPLOG_MIN_SECONDS)) return null;
        return { detail: 'Oplog covers ' + Math.round(seconds / 3600 * 10) / 10 + ' hours of writes.' };
      }
    },
    {
      id: 'mongo-jumbo-text',
      engines: ['mongodb'], exclude: ['documentdb'], title: 'Jumbo chunks reported', severity: 'High',
      implies: ['mongo-jumbo-chunks'],
      test(u) {
        if (!u.has(/jumbo/i)) return null;
        return { detail: 'The output mentions jumbo chunks. The balancer cannot move them.' };
      }
    },

    /* ================================ DOCUMENTDB ================================ */
    {
      id: 'docdb-unsupported-text',
      engines: ['documentdb'], title: 'Operator or command reported unsupported', severity: 'Medium',
      implies: ['docdb-unsupported-op'],
      test(u) {
        if (!u.has(/not (supported|implemented)|unsupported/i)) return null;
        return { detail: 'The output says an operator or command is not supported on this engine version.' };
      }
    },

    /* ================================ CASSANDRA ================================ */
    {
      id: 'cass-pending-compactions',
      engines: ['cassandra'], title: 'Compaction backlog', severity: 'High',
      implies: ['cass-compaction-backlog'],
      test(u) {
        const pending = u.capture(/pending tasks:\s*(\d+)/i);
        if (!(pending > CASS_PENDING_LIMIT)) return null;
        return { detail: pending + ' pending compaction tasks (limit ' + CASS_PENDING_LIMIT + ').' };
      }
    },
    {
      id: 'cass-sstables-per-read-count',
      engines: ['cassandra'], title: 'High SSTable count per table', severity: 'High',
      implies: ['cass-sstables-per-read'],
      test(u) {
        const count = u.capture(/SSTable count:\s*(\d+)/i);
        if (!(count > CASS_SSTABLE_LIMIT)) return null;
        return { detail: 'SSTable count is ' + count + '. Each read checks more files than it should.' };
      }
    },
    {
      id: 'cass-dropped-mutation-count',
      engines: ['cassandra'], title: 'Dropped MUTATION messages', severity: 'Critical',
      implies: ['cass-dropped-mutations'],
      test(u) {
        const dropped = u.capture(/^MUTATION\s+(\d+)/im);
        if (!(dropped > 0)) return null;
        return { detail: dropped + ' MUTATION messages dropped. Run repair after the load is reduced.' };
      }
    },
    {
      id: 'cass-tombstone-ratio',
      engines: ['cassandra'], title: 'Tombstones per slice above warning level', severity: 'High',
      implies: ['cass-tombstone-warnings'],
      test(u) {
        const average = u.capture(/tombstones per slice[^\n:]*:\s*([\d.]+)/i);
        if (!(average > CASS_TOMBSTONE_LIMIT)) return null;
        return { detail: 'Average tombstones per slice is ' + average + '. Reads scan deleted data.' };
      }
    },
    {
      id: 'cass-tombstone-exception',
      engines: ['cassandra'], title: 'Tombstone failure in output', severity: 'Critical',
      implies: ['cass-tombstone-warnings', 'cass-read-timeouts'],
      test(u) {
        if (!u.has(/TombstoneOverwhelming|tombstone_failure_threshold|tombstone.*failure/i)) return null;
        return { detail: 'Tombstone failure text found. Reads are being aborted over the failure threshold.' };
      }
    },

    /* ================================ REDIS ================================ */
    {
      id: 'redis-memory-near-limit',
      engines: ['redis'], title: 'Memory at or near maxmemory', severity: 'High',
      implies: ['redis-maxmemory-hit'],
      test(u) {
        const kv = u.kv();
        const used = u.num(kv.used_memory);
        const max = u.num(kv.maxmemory);
        if (!(max > 0) || used / max < REDIS_MEMORY_SHARE) return null;
        return { detail: 'Used memory is ' + Math.round((used / max) * 100) + '% of maxmemory.' };
      }
    },
    {
      id: 'redis-evicting',
      engines: ['redis'], title: 'Keys being evicted', severity: 'High',
      implies: ['redis-evictions'],
      test(u) {
        const evicted = u.num(u.kv().evicted_keys);
        if (!(evicted > 0)) return null;
        return { detail: evicted + ' keys evicted so far.' };
      }
    },
    {
      id: 'redis-hit-ratio',
      engines: ['redis'], title: 'Keyspace hit ratio below floor', severity: 'High',
      implies: ['redis-hit-ratio-low'],
      test(u) {
        const kv = u.kv();
        const hits = u.num(kv.keyspace_hits);
        const misses = u.num(kv.keyspace_misses);
        if (!(hits + misses > 0) || hits / (hits + misses) >= REDIS_HIT_FLOOR) return null;
        return { detail: 'Hit ratio is ' + Math.round((hits / (hits + misses)) * 100) + '%.' };
      }
    },
    {
      id: 'redis-fork-duration',
      engines: ['redis'], title: 'Last fork took longer than 100 ms', severity: 'High',
      implies: ['redis-fork-slow'],
      test(u) {
        const usec = u.num(u.kv().latest_fork_usec);
        if (!(usec > REDIS_FORK_USEC)) return null;
        return { detail: 'latest_fork_usec is ' + usec + '. The main thread stalled during the fork.' };
      }
    },
    {
      id: 'redis-bgsave-error',
      engines: ['redis'], title: 'Last background save failed', severity: 'High',
      implies: ['redis-bgsave-failing'],
      test(u) {
        if ((u.kv().rdb_last_bgsave_status || '').toLowerCase() !== 'err') return null;
        return { detail: 'rdb_last_bgsave_status is err. Persistence is failing; check disk space and permissions.' };
      }
    },

    /* ================================ OPENSEARCH ================================ */
    {
      id: 'os-cluster-red',
      engines: ['opensearch'], title: 'Cluster status red', severity: 'Critical',
      implies: ['os-red-cluster'],
      test(u) {
        const json = u.json();
        if (!json || json.status !== 'red') return null;
        return { detail: 'Cluster status is red. At least one primary shard is unavailable.' };
      }
    },
    {
      id: 'os-unassigned-count',
      engines: ['opensearch'], title: 'Unassigned shards present', severity: 'Critical',
      implies: ['os-unassigned'],
      test(u) {
        const json = u.json();
        if (!json || !(json.unassigned_shards > 0)) return null;
        return { detail: json.unassigned_shards + ' unassigned shard(s). Run the allocation explain API.' };
      }
    },
    {
      id: 'os-heap-json',
      engines: ['opensearch'], title: 'JVM heap above threshold on a node', severity: 'Critical',
      implies: ['os-heap-high'],
      test(u) {
        const hot = opensearchNodes(u.json()).filter((node) => {
          const heap = node.jvm && node.jvm.mem ? node.jvm.mem.heap_used_percent : NaN;
          return heap > OS_HEAP_PERCENT;
        });
        const fromRows = u.rows().filter((r) => u.num(r['heap.percent']) > OS_HEAP_PERCENT);
        const count = hot.length + fromRows.length;
        if (!count) return null;
        return { detail: count + ' node(s) above ' + OS_HEAP_PERCENT + '% heap.' };
      }
    },
    {
      id: 'os-breaker-trips',
      engines: ['opensearch'], title: 'Circuit breakers have tripped', severity: 'Critical',
      implies: ['os-circuit-breaker-trips'],
      test(u) {
        const tripped = opensearchNodes(u.json()).reduce((sum, node) => {
          const breakers = node.breakers ? Object.values(node.breakers) : [];
          return sum + breakers.reduce((inner, breaker) => inner + (breaker.tripped || 0), 0);
        }, 0);
        if (!(tripped > 0)) return null;
        return { detail: tripped + ' breaker trip(s) recorded across nodes.' };
      }
    }

  ]);

  /* Sample inputs for the Evidence Lab. Shaped like real command output, trimmed. */
  DBT.samples = [
    {
      engine: 'postgres', label: 'Idle-in-transaction session holding the vacuum horizon',
      text: [
        'pid   | usename | state                | xact_age    | query',
        '------+---------+----------------------+-------------+-----------------------------',
        '4120  | app     | idle in transaction  | 01:42:10    | UPDATE orders SET status = ',
        '4188  | app     | active               | 00:00:00    | SELECT 1',
        '4201  | app     | idle                 | 00:00:00    | '
      ].join('\n')
    },
    {
      engine: 'mysql', label: 'Replica stopped on a duplicate key',
      text: [
        'Replica_IO_Running: Yes',
        'Replica_SQL_Running: No',
        'Seconds_Behind_Source: NULL',
        "Last_SQL_Error: Could not execute Write_rows event on table shop.orders; Duplicate entry '10231' for key 'PRIMARY', Error_code: 1062",
        'read_only: 0'
      ].join('\n')
    },
    {
      engine: 'sqlserver', label: 'Plan cache full of ad hoc plans',
      text: [
        'objtype   | plans  | size_mb | single_use',
        '----------+--------+---------+-----------',
        'Adhoc     | 184220 | 3120    | 171004',
        'Prepared  | 2210   | 180     | 120'
      ].join('\n')
    },
    {
      engine: 'mongodb', label: 'Secondary about two minutes behind (rs.status)',
      text: JSON.stringify({
        set: 'rs0',
        members: [
          { name: 'db1:27017', stateStr: 'PRIMARY', optimeDate: '2026-12-01T10:00:20.000Z' },
          { name: 'db2:27017', stateStr: 'SECONDARY', optimeDate: '2026-12-01T09:58:10.000Z' },
          { name: 'db3:27017', stateStr: 'SECONDARY', optimeDate: '2026-12-01T10:00:18.000Z' }
        ]
      }, null, 2)
    },
    {
      engine: 'redis', label: 'INFO excerpt under memory pressure',
      text: [
        '# Memory',
        'used_memory:1932735283',
        'maxmemory:2000000000',
        '# Stats',
        'evicted_keys:482913',
        'keyspace_hits:120000',
        'keyspace_misses:98000',
        '# Persistence',
        'rdb_last_bgsave_status:ok',
        'latest_fork_usec:250000'
      ].join('\n')
    },
    {
      engine: 'oracle', label: 'Literal SQL with many child cursors',
      text: [
        'SQL_ID  | VERSION_COUNT | EXECUTIONS | SQL_TEXT',
        '--------+---------------+------------+------------------------------------',
        '8k2a9   | 412           | 9800       | SELECT * FROM orders WHERE id = 1021',
        '3hq7c   | 2             | 120        | SELECT COUNT(*) FROM customers'
      ].join('\n')
    }
  ];
})(window.DBT);
