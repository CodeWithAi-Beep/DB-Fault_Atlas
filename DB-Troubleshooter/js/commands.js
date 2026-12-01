/*
 * Command reference: the commands DBAs reach for most when troubleshooting, per engine.
 * risk: "Read-only" | "Changes state" | "Destructive". Engine aliases inherit (e.g. EPAS and Aurora PG use PostgreSQL entries).
 */
(function (DBT) {
  'use strict';

  const RO = 'Read-only';
  const CS = 'Changes state';
  const DX = 'Destructive';

  DBT.addCommands([
    /* -------- Oracle -------- */
    { engine: 'oracle', name: 'Sessions and waits', purpose: 'List sessions with their current wait event and blocker.', example: "SELECT sid, serial#, username, status, event, blocking_session FROM v$session WHERE username IS NOT NULL;", risk: RO, tags: ['session', 'wait', 'blocking', 'v$session'] },
    { engine: 'oracle', name: 'Long operations', purpose: 'Progress of long-running operations such as backups, index builds and scans.', example: "SELECT sid, opname, sofar, totalwork, ROUND(sofar/totalwork*100,1) AS pct FROM v$session_longops WHERE sofar < totalwork;", risk: RO, tags: ['progress', 'longops', 'backup', 'index build'] },
    { engine: 'oracle', name: 'Top SQL by elapsed time', purpose: 'Find the statements consuming the most time.', example: "SELECT sql_id, executions, ROUND(elapsed_time/1e6,1) AS elapsed_sec FROM v$sql ORDER BY elapsed_time DESC FETCH FIRST 10 ROWS ONLY;", risk: RO, tags: ['top sql', 'v$sql', 'slow'] },
    { engine: 'oracle', name: 'Execution plan from cursor cache', purpose: 'Show the actual plan of a cached statement.', example: "SELECT * FROM TABLE(DBMS_XPLAN.DISPLAY_CURSOR('<sql_id>', NULL, 'ALLSTATS LAST'));", risk: RO, tags: ['plan', 'explain', 'xplan', 'cursor'] },
    { engine: 'oracle', name: 'Kill a session', purpose: 'End a session and roll back its transaction.', example: "ALTER SYSTEM KILL SESSION '<sid>,<serial#>' IMMEDIATE;", risk: DX, tags: ['kill', 'session', 'rollback'] },
    { engine: 'oracle', name: 'Listener status and services', purpose: 'Check the listener is up and which services it serves.', example: 'lsnrctl status\nlsnrctl services', risk: RO, tags: ['listener', 'lsnrctl', 'connect', 'service'] },
    { engine: 'oracle', name: 'Alert log tail via ADRCI', purpose: 'Read recent alert log entries without opening the file.', example: 'adrci exec="show alert -tail 100"', risk: RO, tags: ['alert log', 'adrci', 'error', 'diag'] },
    { engine: 'oracle', name: 'Gather schema statistics', purpose: 'Refresh optimizer statistics for a schema.', example: "EXEC DBMS_STATS.GATHER_SCHEMA_STATS('<OWNER>', cascade => TRUE);", risk: CS, tags: ['stats', 'dbms_stats', 'optimizer', 'stale'] },
    { engine: 'oracle', name: 'RAC instance and service status', purpose: 'Show the state of every instance and service on the cluster.', example: 'srvctl status database -d <db> -v', risk: RO, tags: ['rac', 'srvctl', 'instance', 'cluster'] },
    { engine: 'oracle', name: 'RMAN backup status', purpose: 'Review recent backup jobs and their outcome.', example: "SELECT start_time, status, input_type FROM v$rman_backup_job_details ORDER BY start_time DESC FETCH FIRST 10 ROWS ONLY;", risk: RO, tags: ['rman', 'backup', 'status'] },

    /* -------- SQL Server -------- */
    { engine: 'sqlserver', name: 'Current sessions (built-in)', purpose: 'List sessions, their state and blocking session.', example: 'EXEC sp_who2;', risk: RO, tags: ['sp_who2', 'session', 'blocking'] },
    { engine: 'sqlserver', name: 'Active requests (DMV)', purpose: 'Requests running right now with waits and the SQL text.', example: "SELECT r.session_id, r.blocking_session_id, r.wait_type, r.wait_time, SUBSTRING(t.text,1,300) AS sql_text FROM sys.dm_exec_requests r CROSS APPLY sys.dm_exec_sql_text(r.sql_handle) t WHERE r.session_id <> @@SPID;", risk: RO, tags: ['dmv', 'requests', 'waits', 'running'] },
    { engine: 'sqlserver', name: 'Wait statistics', purpose: 'Top waits since restart or since the last clear.', example: "SELECT TOP 15 wait_type, waiting_tasks_count, wait_time_ms FROM sys.dm_os_wait_stats WHERE wait_type NOT LIKE 'SLEEP%' ORDER BY wait_time_ms DESC;", risk: RO, tags: ['waits', 'wait stats', 'bottleneck'] },
    { engine: 'sqlserver', name: 'Open transactions', purpose: 'Show the oldest open transaction in the current database.', example: 'DBCC OPENTRAN;', risk: RO, tags: ['open transaction', 'log', 'dbcc'] },
    { engine: 'sqlserver', name: 'Log space by database', purpose: 'Log size and percent used for every database.', example: 'DBCC SQLPERF (LOGSPACE);', risk: RO, tags: ['log', 'logspace', 'full'] },
    { engine: 'sqlserver', name: 'Error log search', purpose: 'Search the SQL Server error log for a text.', example: "EXEC xp_readerrorlog 0, 1, N'<text>';", risk: RO, tags: ['errorlog', 'xp_readerrorlog', 'error'] },
    { engine: 'sqlserver', name: 'Integrity check', purpose: 'Consistency check of a database. Heavy: run off-peak or on a restored copy.', example: "DBCC CHECKDB ('<db>') WITH NO_INFOMSGS, ALL_ERRORMSGS;", risk: RO, tags: ['checkdb', 'corruption', 'integrity'] },
    { engine: 'sqlserver', name: 'Show I/O and time per statement', purpose: 'Print logical reads and CPU time for the statements that follow in this session.', example: 'SET STATISTICS IO, TIME ON;', risk: RO, tags: ['statistics io', 'reads', 'cpu', 'tuning'] },
    { engine: 'sqlserver', name: 'Kill a session', purpose: 'End a session by its session id.', example: 'KILL <session_id>;', risk: DX, tags: ['kill', 'spid', 'rollback'] },
    { engine: 'sqlserver', name: 'Full statistics update', purpose: 'Rebuild statistics for one table from all rows.', example: 'UPDATE STATISTICS dbo.<table> WITH FULLSCAN;', risk: CS, tags: ['statistics', 'stale', 'plan'] },

    /* -------- PostgreSQL (also EPAS and Aurora PG) -------- */
    { engine: 'postgres', name: 'Current activity', purpose: 'Every backend, its state, wait event and query.', example: "SELECT pid, usename, state, wait_event_type, wait_event, now() - query_start AS runtime, LEFT(query,120) FROM pg_stat_activity WHERE pid <> pg_backend_pid();", risk: RO, tags: ['pg_stat_activity', 'activity', 'running', 'wait'] },
    { engine: 'postgres', name: 'Locks and blockers', purpose: 'Which sessions block which.', example: "SELECT pid, pg_blocking_pids(pid) AS blocked_by, LEFT(query,120) FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid)) > 0;", risk: RO, tags: ['locks', 'blocking', 'pg_locks'] },
    { engine: 'postgres', name: 'Plan with actual timing', purpose: 'Run the query and show actual rows, timing and buffers. Wrap DML in a transaction and roll back.', example: 'EXPLAIN (ANALYZE, BUFFERS) <query>;', risk: RO, tags: ['explain', 'analyze', 'plan', 'buffers'] },
    { engine: 'postgres', name: 'Top statements (pg_stat_statements)', purpose: 'Most expensive statements by total time. Needs the extension.', example: 'SELECT calls, total_exec_time, mean_exec_time, LEFT(query,120) FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 10;', risk: RO, tags: ['pg_stat_statements', 'top', 'slow'] },
    { engine: 'postgres', name: 'Cancel a query (soft)', purpose: 'Cancel the running statement but keep the session.', example: 'SELECT pg_cancel_backend(<pid>);', risk: CS, tags: ['cancel', 'query', 'kill'] },
    { engine: 'postgres', name: 'Terminate a session', purpose: 'Close a backend connection and roll back its transaction.', example: 'SELECT pg_terminate_backend(<pid>);', risk: DX, tags: ['terminate', 'kill', 'rollback'] },
    { engine: 'postgres', name: 'Vacuum and analyze a table', purpose: 'Remove dead rows and refresh statistics. Plain VACUUM does not shrink the file on disk.', example: 'VACUUM (VERBOSE, ANALYZE) <table>;', risk: CS, tags: ['vacuum', 'analyze', 'bloat', 'dead tuples'] },
    { engine: 'postgres', name: 'Rebuild an index without locking writes', purpose: 'Rebuild a bloated index online (PostgreSQL 12 and later).', example: 'REINDEX INDEX CONCURRENTLY <index_name>;', risk: CS, tags: ['reindex', 'bloat', 'concurrently'] },
    { engine: 'postgres', name: 'Database and table sizes', purpose: 'Size of the current database and largest tables.', example: "SELECT pg_size_pretty(pg_database_size(current_database())); SELECT relname, pg_size_pretty(pg_total_relation_size(relid)) FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 10;", risk: RO, tags: ['size', 'disk', 'table size'] },
    { engine: 'postgres', name: 'Reload configuration', purpose: 'Apply changes to settings that do not need a restart.', example: 'SELECT pg_reload_conf();', risk: CS, tags: ['reload', 'config', 'settings'] },
    { engine: 'postgres', name: 'Logical backup (custom format)', purpose: 'Dump a database in compressed custom format. Run from the OS shell.', example: 'pg_dump -Fc -f <file>.dump <db>', risk: RO, tags: ['backup', 'pg_dump', 'logical'] },
    { engine: 'postgres', name: 'Restore a custom-format dump', purpose: 'Restore into a database. Test on a copy first.', example: 'pg_restore -d <db> --clean --if-exists <file>.dump', risk: DX, tags: ['restore', 'pg_restore', 'recovery'] },

    /* -------- EPAS-specific -------- */
    { engine: 'epas', name: 'Redwood (Oracle compatibility) setting', purpose: 'Check the Redwood DATE behaviour in this session.', example: 'SHOW edb_redwood_date;', risk: RO, tags: ['redwood', 'date', 'oracle compatibility'] },
    { engine: 'epas', name: 'EDB command-line client', purpose: 'Connect with the EDB client, which is the supported psql-compatible tool for Advanced Server.', example: 'edb-psql -h <host> -p 5444 -U enterprisedb <db>', risk: RO, tags: ['edb-psql', 'client', 'connect'] },

    /* -------- Aurora PostgreSQL -------- */
    { engine: 'aurora-pg', name: 'Reader replica lag', purpose: 'Lag per reader in milliseconds, run on the writer.', example: 'SELECT server_id, replica_lag_in_msec, is_current FROM aurora_replica_status();', risk: RO, tags: ['aurora', 'replica', 'lag', 'reader'] },
    { engine: 'aurora-pg', name: 'Describe cluster (AWS CLI)', purpose: 'Cluster endpoints, members and status.', example: 'aws rds describe-db-clusters --db-cluster-identifier <cluster_id>', risk: RO, tags: ['aws', 'rds', 'cluster', 'describe'] },
    { engine: 'aurora-pg', name: 'Failover a cluster (AWS CLI)', purpose: 'Promote a reader to writer. Use only in an approved failover.', example: 'aws rds failover-db-cluster --db-cluster-identifier <cluster_id>', risk: DX, tags: ['failover', 'aws', 'promote'] },

    /* -------- MySQL / MariaDB -------- */
    { engine: 'mysql', name: 'Process list', purpose: 'Connections, their state and running statement.', example: 'SHOW FULL PROCESSLIST;', risk: RO, tags: ['processlist', 'sessions', 'running'] },
    { engine: 'mysql', name: 'InnoDB status', purpose: 'Lock waits, latest deadlock, history list length, buffer pool.', example: 'SHOW ENGINE INNODB STATUS\\G', risk: RO, tags: ['innodb', 'deadlock', 'history list', 'status'] },
    { engine: 'mysql', name: 'Statement analysis (sys schema)', purpose: 'Statements ranked by total latency.', example: 'SELECT * FROM sys.statement_analysis ORDER BY total_latency DESC LIMIT 10;', risk: RO, tags: ['sys', 'statement', 'latency', 'slow'] },
    { engine: 'mysql', name: 'Plan with actual timing', purpose: 'Run the query and show actual timings per plan node (MySQL 8.0.18 and later).', example: 'EXPLAIN ANALYZE <query>;', risk: RO, tags: ['explain', 'analyze', 'plan'] },
    { engine: 'mysql', name: 'Replica status', purpose: 'Replication threads, lag and last error. Run on the replica.', example: 'SHOW REPLICA STATUS\\G', risk: RO, tags: ['replica', 'replication', 'lag', 'error'] },
    { engine: 'mysql', name: 'Kill a connection or query', purpose: 'End a connection by its id, or use KILL QUERY to stop only the statement.', example: 'KILL <id>;\nKILL QUERY <id>;', risk: DX, tags: ['kill', 'query', 'connection'] },
    { engine: 'mysql', name: 'Metadata lock waits (sys schema)', purpose: 'Who blocks a DDL or query on a table.', example: 'SELECT * FROM sys.schema_table_lock_waits;', risk: RO, tags: ['mdl', 'metadata lock', 'ddl', 'blocking'] },
    { engine: 'mysql', name: 'Logical backup with consistent snapshot', purpose: 'Dump InnoDB tables without locking them. Run from the OS shell.', example: 'mysqldump --single-transaction --routines --triggers <db> > <db>.sql', risk: RO, tags: ['backup', 'mysqldump', 'logical'] },
    { engine: 'mysql', name: 'Check tables for corruption', purpose: 'Run a check on one or more tables.', example: 'mysqlcheck -c <db> <table>', risk: RO, tags: ['check', 'corruption', 'mysqlcheck'] },

    /* -------- Aurora MySQL -------- */
    { engine: 'aurora-mysql', name: 'Replica host status', purpose: 'Lag and status for each Aurora reader.', example: 'SELECT server_id, replica_lag_in_milliseconds, last_update_timestamp FROM information_schema.replica_host_status;', risk: RO, tags: ['aurora', 'replica', 'lag', 'reader'] },
    { engine: 'aurora-mysql', name: 'Describe cluster (AWS CLI)', purpose: 'Cluster members and endpoints.', example: 'aws rds describe-db-clusters --db-cluster-identifier <cluster_id>', risk: RO, tags: ['aws', 'rds', 'cluster'] },

    /* -------- Db2 -------- */
    { engine: 'db2', name: 'Lock snapshot', purpose: 'Locks held and waited on, from the lock manager.', example: 'db2pd -db <db> -locks', risk: RO, tags: ['locks', 'db2pd', 'waits'] },
    { engine: 'db2', name: 'Connections and their work', purpose: 'Applications, current statement and lock counts.', example: "SELECT APPLICATION_HANDLE, APPLICATION_NAME, LOCK_HELD_COUNT, LOCK_ESCALS FROM TABLE(MON_GET_CONNECTION(NULL,-2));", risk: RO, tags: ['connections', 'mon_get', 'application'] },
    { engine: 'db2', name: 'Log space used', purpose: 'Active log used and available.', example: "SELECT TOTAL_LOG_USED_KB, TOTAL_LOG_AVAILABLE_KB FROM TABLE(MON_GET_TRANSACTION_LOG(-2));", risk: RO, tags: ['log', 'space', 'sql0964c'] },
    { engine: 'db2', name: 'Force an application off', purpose: 'Roll back and disconnect an application by handle.', example: 'FORCE APPLICATION (<application_handle>);', risk: DX, tags: ['force', 'kill', 'rollback'] },
    { engine: 'db2', name: 'Filter the diagnostic log', purpose: 'Show only severe entries from db2diag.log.', example: 'db2diag -g level=Severe', risk: RO, tags: ['db2diag', 'log', 'error'] },
    { engine: 'db2', name: 'Update statistics', purpose: 'Refresh table and index statistics for the optimizer.', example: 'db2 "RUNSTATS ON TABLE <schema>.<table> AND INDEXES ALL"', risk: CS, tags: ['runstats', 'statistics', 'optimizer'] },
    { engine: 'db2', name: 'Online backup', purpose: 'Back up the database while it stays available.', example: 'db2 "BACKUP DATABASE <db> ONLINE TO <path> INCLUDE LOGS"', risk: CS, tags: ['backup', 'online'] },

    /* -------- MongoDB -------- */
    { engine: 'mongodb', name: 'Long-running operations', purpose: 'Operations running longer than a threshold, with their query shape.', example: 'db.currentOp({ secs_running: { $gt: 5 }, op: { $in: ["query", "command"] } })', risk: RO, tags: ['currentop', 'running', 'slow'] },
    { engine: 'mongodb', name: 'Kill an operation', purpose: 'Stop an operation by its opid.', example: 'db.killOp(<opid>)', risk: DX, tags: ['killop', 'kill', 'operation'] },
    { engine: 'mongodb', name: 'Execution stats for a query', purpose: 'Docs examined versus returned, and the winning plan.', example: "db.<coll>.find(<filter>).sort(<sort>).explain('executionStats')", risk: RO, tags: ['explain', 'plan', 'collscan', 'executionstats'] },
    { engine: 'mongodb', name: 'Index list and usage', purpose: 'Indexes on a collection and how often each is used.', example: 'db.<coll>.getIndexes();\ndb.<coll>.aggregate([{ $indexStats: {} }]);', risk: RO, tags: ['index', 'indexstats', 'unused'] },
    { engine: 'mongodb', name: 'Replica set status', purpose: 'Member states, optimes and heartbeats.', example: 'rs.status()', risk: RO, tags: ['replica set', 'rs.status', 'primary', 'election'] },
    { engine: 'mongodb', name: 'Oplog window', purpose: 'Hours of writes the oplog can hold.', example: 'rs.printReplicationInfo()', risk: RO, tags: ['oplog', 'window', 'replication'] },
    { engine: 'mongodb', name: 'Sharded cluster status', purpose: 'Shards, chunks, jumbo chunks and balancer state.', example: 'sh.status()', risk: RO, tags: ['sharding', 'chunks', 'jumbo', 'balancer'] },
    { engine: 'mongodb', name: 'Server status', purpose: 'Server-wide counters including the WiredTiger cache.', example: "db.serverStatus().wiredTiger.cache", risk: RO, tags: ['serverstatus', 'wiredtiger', 'cache', 'memory'] },
    { engine: 'mongodb', name: 'Enable slow-query profiling', purpose: 'Log operations slower than the threshold to system.profile.', example: 'db.setProfilingLevel(1, { slowms: 100 })', risk: CS, tags: ['profiler', 'slow', 'profiling'] },
    { engine: 'mongodb', name: 'Logical backup', purpose: 'Export a database with mongodump. Run from the OS shell.', example: 'mongodump --uri "<uri>" --db <db> --out <dir>', risk: RO, tags: ['backup', 'mongodump', 'export'] },

    /* -------- Amazon DocumentDB -------- */
    { engine: 'documentdb', name: 'Cluster and instance state (AWS CLI)', purpose: 'Cluster endpoints, member instances and status.', example: 'aws docdb describe-db-clusters --db-cluster-identifier <cluster_id>\naws docdb describe-db-instances --filters Name=db-cluster-id,Values=<cluster_id>', risk: RO, tags: ['aws', 'docdb', 'cluster', 'instance'] },
    { engine: 'documentdb', name: 'Connect with TLS and the CA bundle', purpose: 'Connect with mongosh using the Amazon CA bundle.', example: 'mongosh "mongodb://<user>@<endpoint>:27017/?tls=true&tlsCAFile=global-bundle.pem&replicaSet=rs0&readPreference=secondaryPreferred" --username <user>', risk: RO, tags: ['tls', 'connect', 'mongosh', 'ca'] },

    /* -------- Cassandra -------- */
    { engine: 'cassandra', name: 'Cluster status', purpose: 'Each node: up or down, load, and ownership.', example: 'nodetool status', risk: RO, tags: ['status', 'nodes', 'ring', 'load'] },
    { engine: 'cassandra', name: 'Thread pools and dropped messages', purpose: 'Queue depth and dropped counts per pool.', example: 'nodetool tpstats', risk: RO, tags: ['tpstats', 'dropped', 'mutation', 'queue'] },
    { engine: 'cassandra', name: 'Compaction activity', purpose: 'Running and pending compactions.', example: 'nodetool compactionstats', risk: RO, tags: ['compaction', 'pending', 'sstable'] },
    { engine: 'cassandra', name: 'Table statistics', purpose: 'SSTable count, read latency, tombstones per slice.', example: 'nodetool tablestats <keyspace>.<table>', risk: RO, tags: ['tablestats', 'sstable', 'tombstone', 'latency'] },
    { engine: 'cassandra', name: 'Partition and latency histograms', purpose: 'Partition size and tombstones per read.', example: 'nodetool tablehistograms <keyspace> <table>', risk: RO, tags: ['histogram', 'partition', 'tombstone'] },
    { engine: 'cassandra', name: 'Primary-range repair', purpose: 'Repair each node in rotation to converge replicas. Run off-peak.', example: 'nodetool repair -pr <keyspace>', risk: CS, tags: ['repair', 'consistency', 'anti-entropy'] },
    { engine: 'cassandra', name: 'Garbage collection stats', purpose: 'GC pause history to correlate with timeouts.', example: 'nodetool gcstats', risk: RO, tags: ['gc', 'pause', 'jvm'] },
    { engine: 'cassandra', name: 'Schema of a keyspace', purpose: 'Table definitions, compaction and TTL settings.', example: 'cqlsh -e "DESCRIBE KEYSPACE <keyspace>;"', risk: RO, tags: ['cqlsh', 'schema', 'describe'] },
    { engine: 'cassandra', name: 'Drain a node before shutdown', purpose: 'Flush and stop accepting writes before a planned restart.', example: 'nodetool drain', risk: CS, tags: ['drain', 'shutdown', 'restart'] },

    /* -------- Redis -------- */
    { engine: 'redis', name: 'Server information', purpose: 'Memory, stats, persistence, replication and clients.', example: 'redis-cli INFO', risk: RO, tags: ['info', 'memory', 'stats', 'persistence'] },
    { engine: 'redis', name: 'Slow command log', purpose: 'Recent commands slower than the threshold.', example: 'redis-cli SLOWLOG GET 10', risk: RO, tags: ['slowlog', 'slow', 'latency'] },
    { engine: 'redis', name: 'Latency doctor', purpose: 'Plain-language advice about latency spikes.', example: 'redis-cli LATENCY DOCTOR', risk: RO, tags: ['latency', 'doctor', 'spikes'] },
    { engine: 'redis', name: 'Big keys per type (sampled)', purpose: 'Largest keys per data type using a non-blocking scan.', example: 'redis-cli --bigkeys', risk: RO, tags: ['bigkeys', 'big key', 'memory'] },
    { engine: 'redis', name: 'Memory used by one key', purpose: 'Bytes used by a key including overhead.', example: 'redis-cli MEMORY USAGE <key>', risk: RO, tags: ['memory', 'usage', 'key'] },
    { engine: 'redis', name: 'Client connections', purpose: 'Connected clients with name, age and last command.', example: 'redis-cli CLIENT LIST', risk: RO, tags: ['client', 'connections', 'list'] },
    { engine: 'redis', name: 'Incremental key scan', purpose: 'Iterate keys without blocking the server.', example: 'redis-cli SCAN 0 MATCH <pattern> COUNT 500', risk: RO, tags: ['scan', 'keys', 'pattern'] },
    { engine: 'redis', name: 'Eviction policy', purpose: 'Read or change what Redis evicts at maxmemory.', example: 'redis-cli CONFIG GET maxmemory-policy\nredis-cli CONFIG SET maxmemory-policy allkeys-lfu', risk: CS, tags: ['eviction', 'maxmemory', 'policy'] },
    { engine: 'redis', name: 'Asynchronous delete', purpose: 'Remove a big key in the background instead of blocking.', example: 'redis-cli UNLINK <key>', risk: DX, tags: ['unlink', 'delete', 'big key'] },
    { engine: 'redis', name: 'Monitor live commands', purpose: 'Stream every command. Heavy and exposes data: use briefly, never on a busy production node.', example: 'redis-cli MONITOR', risk: CS, tags: ['monitor', 'debug', 'traffic'] },

    /* -------- OpenSearch / Elasticsearch -------- */
    { engine: 'opensearch', name: 'Cluster health', purpose: 'Overall status and unassigned shard count.', example: 'GET _cluster/health?pretty', risk: RO, tags: ['health', 'status', 'red', 'yellow'] },
    { engine: 'opensearch', name: 'Nodes: heap, CPU and load', purpose: 'Resource view per node.', example: 'GET _cat/nodes?v&h=name,node.role,heap.percent,ram.percent,cpu,load_1m', risk: RO, tags: ['nodes', 'heap', 'cpu', 'load'] },
    { engine: 'opensearch', name: 'Indices by size', purpose: 'Largest indices first.', example: 'GET _cat/indices?v&s=store.size:desc', risk: RO, tags: ['indices', 'size', 'store'] },
    { engine: 'opensearch', name: 'Why a shard is not allocated', purpose: 'Names the decider that blocks placement.', example: 'GET _cluster/allocation/explain', risk: RO, tags: ['allocation', 'unassigned', 'explain'] },
    { engine: 'opensearch', name: 'Shards and unassigned reasons', purpose: 'Every shard with its state and reason.', example: 'GET _cat/shards?v&h=index,shard,prirep,state,unassigned.reason', risk: RO, tags: ['shards', 'unassigned', 'reason'] },
    { engine: 'opensearch', name: 'Hot threads', purpose: 'Which threads consume CPU right now, per node.', example: 'GET _nodes/hot_threads', risk: RO, tags: ['hot threads', 'cpu', 'threads'] },
    { engine: 'opensearch', name: 'Running tasks', purpose: 'Long-running searches, reindexes and other tasks.', example: 'GET _tasks?detailed=true&actions=*search*', risk: RO, tags: ['tasks', 'running', 'search'] },
    { engine: 'opensearch', name: 'Breaker statistics', purpose: 'Circuit breaker usage and trips per node.', example: 'GET _nodes/stats/breaker', risk: RO, tags: ['breaker', 'circuit', 'memory'] },
    { engine: 'opensearch', name: 'Retry failed allocations', purpose: 'Retry shards that failed to allocate after the cause is fixed.', example: 'POST _cluster/reroute?retry_failed=true', risk: CS, tags: ['reroute', 'retry', 'allocation'] },

    /* -------- Couchbase (also Capella) -------- */
    { engine: 'couchbase', name: 'Per-bucket engine statistics', purpose: 'Memory, resident ratio, disk queue and operation counters for a bucket on one node.', example: "cbstats <node>:11210 -u <admin> -p '<password>' -b <bucket> all", risk: RO, tags: ['cbstats', 'memory', 'resident', 'disk queue'] },
    { engine: 'couchbase', name: 'Latency timings', purpose: 'Histogram of KV operation timings on one node.', example: "cbstats <node>:11210 -u <admin> -p '<password>' -b <bucket> timings", risk: RO, tags: ['timings', 'latency', 'kv'] },
    { engine: 'couchbase', name: 'Cluster servers and roles', purpose: 'Nodes with services and status.', example: 'couchbase-cli server-list -c <node>:8091 -u <admin> -p <password>', risk: RO, tags: ['server-list', 'nodes', 'services'] },
    { engine: 'couchbase', name: 'Rebalance status', purpose: 'Progress and state of the current rebalance.', example: 'couchbase-cli rebalance-status -c <node>:8091 -u <admin> -p <password>', risk: RO, tags: ['rebalance', 'status', 'progress'] },
    { engine: 'couchbase', name: 'Stop a rebalance', purpose: 'Stop a running rebalance cleanly.', example: 'couchbase-cli rebalance-stop -c <node>:8091 -u <admin> -p <password>', risk: CS, tags: ['rebalance', 'stop'] },
    { engine: 'couchbase', name: 'Active and completed N1QL requests', purpose: 'Running queries and the slowest completed statements.', example: 'SELECT * FROM system:active_requests;\nSELECT statement, elapsed FROM system:completed_requests ORDER BY elapsed DESC LIMIT 10;', risk: RO, tags: ['n1ql', 'query', 'system', 'slow', 'active'] },
    { engine: 'couchbase', name: 'Index state', purpose: 'Indexes that are building, deferred or offline.', example: "SELECT name, keyspace_id, state FROM system:indexes WHERE state <> 'online';", risk: RO, tags: ['index', 'gsi', 'state'] },
    { engine: 'couchbase', name: 'Query plan', purpose: 'Plan the statement and see whether it scans the primary index.', example: 'EXPLAIN SELECT ... FROM <bucket> WHERE <predicate>;', risk: RO, tags: ['explain', 'plan', 'primaryscan', 'covering'] },
    { engine: 'couchbase', name: 'XDCR tasks and changes left', purpose: 'Replication tasks and how much is still to send.', example: 'curl -s -u <admin>:<password> http://<node>:8091/pools/default/tasks', risk: RO, tags: ['xdcr', 'tasks', 'replication', 'changes left'] },
    { engine: 'couchbase', name: 'Collect logs for support', purpose: 'Gather diagnostic logs from every node into one archive.', example: 'cbcollect_info <output>.zip', risk: RO, tags: ['logs', 'support', 'cbcollect'] },
    { engine: 'couchbase', name: 'Back up a bucket', purpose: 'Create a backup archive with cbbackupmgr.', example: 'cbbackupmgr backup -a <archive_dir> -r <repo> -c <node>:8091 -u <admin> -p <password>', risk: CS, tags: ['backup', 'cbbackupmgr', 'restore'] }
  ]);
})(window.DBT);
