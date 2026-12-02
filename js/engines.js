/* Engine profiles. "base" makes an engine inherit checks and rules from another engine. */
(function (DBT) {
  'use strict';

  DBT.addEngines([
    {
      id: 'oracle', name: 'Oracle Database', short: 'ORA', family: 'Relational', color: '#c74634',
      internals: 'Read consistency comes from undo. Row locks live in block headers (ITL slots) and are released at commit. The buffer cache holds blocks in the SGA; redo gives durability. RAC keeps blocks coherent across nodes through the Global Cache Service.',
      start: 'v$session, v$sql, v$system_event, v$undostat, gv$ views for RAC, AWR and ASH (licensed)'
    },
    {
      id: 'sqlserver', name: 'SQL Server', short: 'MSSQL', family: 'Relational', color: '#cc2927',
      internals: 'Buffer pool and plan cache sit in one memory broker. Locks are held in the lock manager, or row versions go to tempdb when READ COMMITTED SNAPSHOT or snapshot isolation is on. The scheduler maps tasks to SQLOS workers, and Query Store records plan history.',
      start: 'sys.dm_exec_*, sys.dm_os_*, sys.dm_tran_*, Query Store views, msdb history tables'
    },
    {
      id: 'postgres', name: 'PostgreSQL', short: 'PG', family: 'Relational', color: '#336791',
      internals: 'MVCC stores row versions in the heap, with xmin and xmax on each tuple. Autovacuum removes dead tuples only when no snapshot still needs them. WAL gives durability, and each connection is its own backend process.',
      start: 'pg_stat_activity, pg_stat_*_tables, pg_locks, pg_stat_statements, pg_stat_bgwriter'
    },
    {
      id: 'epas', name: 'EDB Postgres Advanced Server', short: 'EPAS', family: 'Relational', base: 'postgres', color: '#6d3fc4',
      internals: 'PostgreSQL core with Oracle compatibility layers: Redwood mode changes DATE handling, the catalog exposes Oracle-style views, and packages and PL/SQL-style code run on the same engine. Problems can come from the compatibility layer as well as from PostgreSQL itself.',
      start: 'Same as PostgreSQL, plus Oracle-compatible dictionary views (dba_*, all_*) in Redwood mode'
    },
    {
      id: 'aurora-pg', name: 'Amazon Aurora PostgreSQL', short: 'AURPG', family: 'Relational', base: 'postgres', color: '#e07b1f',
      internals: 'PostgreSQL compute on a shared, distributed storage layer that replicates six copies across three availability zones. Readers attach to the same storage, so replica lag is measured in storage-level change propagation, not WAL replay.',
      start: 'Same as PostgreSQL, plus aurora_replica_status() and CloudWatch Aurora metrics'
    },
    {
      id: 'mysql', name: 'MySQL / MariaDB', short: 'MY', family: 'Relational', color: '#00758f',
      internals: 'InnoDB keeps data in a clustered index. MVCC uses undo logs and read views, so long read views stop purge from cleaning history. Metadata locks guard DDL, the redo log gives durability, and the binlog drives replication.',
      start: 'SHOW ENGINE INNODB STATUS, information_schema.innodb_trx, performance_schema, sys schema'
    },
    {
      id: 'aurora-mysql', name: 'Amazon Aurora MySQL', short: 'AURMY', family: 'Relational', base: 'mysql', color: '#e07b1f',
      internals: 'MySQL compute on shared, distributed storage. Replicas read the shared volume, so the lag profile differs from classic binlog replication. Some InnoDB behaviour and DDL timing differ from community MySQL.',
      start: 'Same as MySQL, plus Aurora replica status and CloudWatch Aurora metrics'
    },
    {
      id: 'db2', name: 'IBM Db2 (LUW)', short: 'DB2', family: 'Relational', color: '#054ada',
      internals: 'Buffer pools cache pages per table space. A lock list has a fixed size, and when it fills, row locks escalate to table locks. Circular or archive logging writes the active log, and a long unit of work pins log space until it commits.',
      start: 'MON_GET_* table functions, SNAPSHOT monitors, db2pd, db2diag.log'
    },
    {
      id: 'mongodb', name: 'MongoDB', short: 'MDB', family: 'Document', color: '#13aa52',
      internals: 'WiredTiger uses a shared cache with checkpoints about every 60 seconds. Replica sets replicate through the oplog, a capped collection. Sharded clusters route through mongos, with config servers and a balancer that moves chunks.',
      start: 'db.serverStatus(), db.currentOp(), rs.status(), sh.status(), system.profile, explain()'
    },
    {
      id: 'documentdb', name: 'Amazon DocumentDB', short: 'DOCDB', family: 'Document', base: 'mongodb', color: '#2f6fdb',
      internals: 'A MongoDB-compatible API over a distributed storage layer, not the MongoDB engine. Feature support differs by version, and performance tuning focuses on instance size, indexes and the query planner, not WiredTiger internals.',
      start: 'MongoDB shell and drivers, plus CloudWatch DocumentDB metrics and profiler output'
    },
    {
      id: 'cassandra', name: 'Apache Cassandra', short: 'CASS', family: 'Wide-column', color: '#1287b1',
      internals: 'Log-structured storage: writes go to a commit log and memtable, then flush to SSTables. Compaction merges SSTables. Deletes write tombstones, which reads must skip. Replication is leaderless, with quorum reads and writes and hinted handoff for missed replicas.',
      start: 'nodetool (tablestats, tablehistograms, compactionstats, tpstats, gcstats, repair), system logs'
    },
    {
      id: 'redis', name: 'Redis', short: 'RDS', family: 'Key-value', color: '#d82c20',
      internals: 'Command execution is single-threaded, so one slow command delays everything. Data lives in memory with maxmemory and an eviction policy. Persistence is RDB snapshots by fork, or AOF. A large fork on a big dataset can stall the process.',
      start: 'INFO (memory, stats, persistence), SLOWLOG, LATENCY, MEMORY USAGE, redis-cli --bigkeys'
    },
    {
      id: 'opensearch', name: 'OpenSearch / Elasticsearch', short: 'OS', family: 'Search', color: '#0b7bd1',
      internals: 'Each index is split into shards. Each shard is a Lucene index made of immutable segments that refresh and merge. The cluster state is held by the elected master. Circuit breakers protect the JVM heap, which is often the first thing to fail.',
      start: '_cluster/health, _cat APIs, _nodes/stats, _cluster/allocation/explain'
    },
    {
      id: 'couchbase', name: 'Couchbase Server', short: 'CB', family: 'Document', color: '#ea2328',
      internals: 'Memory-first key-value engine with a managed cache per bucket. Each bucket is split into 1024 vBuckets spread across nodes. Writes go to memory and replicate to replica vBuckets, then persist to disk. Data service handles KV, Query service runs N1QL, Index service maintains global secondary indexes, and XDCR replicates between clusters.',
      start: 'cbstats, couchbase-cli, REST API on port 8091, Couchbase Web Console, system:completed_requests and system:active_requests for N1QL'
    },
    {
      id: 'capella', name: 'Couchbase Capella', short: 'CAP', family: 'Document', base: 'couchbase', color: '#3b2b6f',
      internals: 'Couchbase Server run as a managed cloud service. The same data, query, and index services apply, but you do not have shell or node access. Diagnostics come from the Capella UI, the Capella Management API, cluster metrics, and the SDK. Network access is controlled by an allowed IP list, and connections use TLS.',
      start: 'Capella UI (Monitoring, Query Workbench, Indexes), Capella Management API, SDK logs, allowed IP list settings'
    }
  ]);
})(window.DBT);
