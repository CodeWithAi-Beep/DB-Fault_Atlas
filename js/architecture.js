/*
 * Architecture diagrams for each engine: the main components and how a request, a write and a replica
 * relate. Layers run top to bottom: layer 0 is the client, higher layers are deeper inside the system.
 * Written in the app's own words. Edges are [from, to, label]. Pure data plus a builder, no DOM.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  /* Titles of official documentation sections to read next. Names only; no links are shown in the app. */
  DBT.ENGINE_SOURCES = {
    oracle: ['Oracle Database Concepts', 'Oracle Database Administrator\'s Guide'],
    sqlserver: ['SQL Server: Database Engine architecture guide', 'SQL Server: Transaction Log architecture'],
    postgres: ['PostgreSQL documentation: Server Administration', 'PostgreSQL documentation: Concurrency Control'],
    epas: ['EDB Postgres Advanced Server Guide', 'EDB Postgres Advanced Server: Oracle compatibility'],
    'aurora-pg': ['Amazon Aurora User Guide (PostgreSQL-compatible)'],
    mysql: ['MySQL Reference Manual: InnoDB Storage Engine', 'MySQL Reference Manual: Replication'],
    'aurora-mysql': ['Amazon Aurora User Guide (MySQL-compatible)'],
    db2: ['Db2 for Linux, UNIX and Windows: Database administration', 'Db2: Logging and recovery'],
    mongodb: ['MongoDB Manual: Replication', 'MongoDB Manual: Sharding'],
    documentdb: ['Amazon DocumentDB Developer Guide'],
    cassandra: ['Apache Cassandra documentation: Architecture', 'Apache Cassandra documentation: Operations'],
    redis: ['Redis documentation: Persistence', 'Redis documentation: Replication and high availability'],
    opensearch: ['OpenSearch documentation: Cluster concepts', 'OpenSearch documentation: Index and shard management'],
    couchbase: ['Couchbase Server: Architecture', 'Couchbase Server: Data and vBuckets'],
    capella: ['Couchbase Capella documentation: Clusters and networking']
  };

  DBT.ARCHITECTURE = {
    oracle: {
      title: 'Oracle Database architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'JDBC, OCI, ODP.NET' },
        { id: 'listener', layer: 1, kind: 'server', label: 'Listener', sub: 'Routes new connections' },
        { id: 'server', layer: 2, kind: 'process', label: 'Server process', sub: 'Runs your SQL for one session' },
        { id: 'sga', layer: 3, kind: 'server', label: 'SGA (shared memory)', sub: 'Buffer cache, shared pool, redo buffer' },
        { id: 'bg', layer: 3, kind: 'process', label: 'Background processes', sub: 'DBWn, LGWR, CKPT, SMON, PMON' },
        { id: 'datafiles', layer: 4, kind: 'storage', label: 'Datafiles and undo', sub: 'Blocks; undo gives read consistency' },
        { id: 'redo', layer: 4, kind: 'storage', label: 'Online redo logs', sub: 'Written at commit for durability' },
        { id: 'standby', layer: 5, kind: 'replica', label: 'Data Guard standby', sub: 'Receives and applies redo' }
      ],
      edges: [
        ['client', 'listener', 'connect'], ['listener', 'server', 'session'], ['server', 'sga', 'read and change blocks'],
        ['bg', 'datafiles', 'DBWn writes dirty blocks'], ['bg', 'redo', 'LGWR at commit'], ['redo', 'standby', 'redo shipping']
      ]
    },
    sqlserver: {
      title: 'SQL Server architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'ADO.NET, JDBC, ODBC (TDS)' },
        { id: 'query', layer: 1, kind: 'process', label: 'Query processor', sub: 'Parse, optimize, cache plans' },
        { id: 'sqlos', layer: 1, kind: 'process', label: 'SQLOS scheduler', sub: 'Maps tasks to worker threads' },
        { id: 'buffer', layer: 2, kind: 'server', label: 'Buffer pool', sub: 'Cached data and index pages' },
        { id: 'locks', layer: 2, kind: 'server', label: 'Lock manager', sub: 'Or row versions in tempdb (snapshot)' },
        { id: 'log', layer: 3, kind: 'storage', label: 'Transaction log', sub: 'Write-ahead log for every change' },
        { id: 'files', layer: 3, kind: 'storage', label: 'Data files and tempdb', sub: 'Pages on disk' },
        { id: 'ag', layer: 4, kind: 'replica', label: 'Availability Group replicas', sub: 'Log shipped to secondaries' }
      ],
      edges: [
        ['client', 'query', 'T-SQL batch'], ['query', 'sqlos', 'tasks'], ['sqlos', 'buffer', 'page access'],
        ['sqlos', 'locks', 'lock requests'], ['buffer', 'files', 'checkpoint and lazy writes'], ['locks', 'log', 'commit'],
        ['log', 'ag', 'log send']
      ]
    },
    postgres: {
      title: 'PostgreSQL architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'libpq, JDBC, psycopg, pgx' },
        { id: 'postmaster', layer: 1, kind: 'server', label: 'postmaster', sub: 'Accepts connections' },
        { id: 'backend', layer: 2, kind: 'process', label: 'Backend process per connection', sub: 'Parses, plans and runs SQL' },
        { id: 'shared', layer: 3, kind: 'server', label: 'shared_buffers', sub: 'Cache of table and index pages' },
        { id: 'walbuf', layer: 3, kind: 'server', label: 'WAL buffers', sub: 'Log records before they reach disk' },
        { id: 'bgw', layer: 3, kind: 'process', label: 'Background workers', sub: 'Checkpointer, bgwriter, autovacuum, walwriter' },
        { id: 'heap', layer: 4, kind: 'storage', label: 'Heap and index files', sub: 'Row versions (MVCC) on disk' },
        { id: 'walfiles', layer: 4, kind: 'storage', label: 'WAL segment files', sub: 'Durable record of every change' },
        { id: 'standby', layer: 5, kind: 'replica', label: 'Streaming replica', sub: 'Replays WAL to stay in sync' }
      ],
      edges: [
        ['client', 'postmaster', 'connect'], ['postmaster', 'backend', 'fork per connection'],
        ['backend', 'shared', 'read and change pages'], ['backend', 'walbuf', 'log each change'],
        ['walbuf', 'walfiles', 'flush at commit'], ['bgw', 'heap', 'checkpoint writes'], ['walfiles', 'standby', 'stream WAL']
      ]
    },
    epas: {
      title: 'EDB Postgres Advanced Server architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'Oracle-style or PostgreSQL drivers' },
        { id: 'postmaster', layer: 1, kind: 'server', label: 'postmaster', sub: 'Accepts connections' },
        { id: 'backend', layer: 2, kind: 'process', label: 'Backend process', sub: 'Runs SQL and PL/SQL-style code' },
        { id: 'compat', layer: 3, kind: 'server', label: 'Oracle compatibility layer', sub: 'Redwood mode, dba_* views, packages' },
        { id: 'shared', layer: 4, kind: 'server', label: 'shared_buffers', sub: 'Same core as PostgreSQL' },
        { id: 'walfiles', layer: 4, kind: 'storage', label: 'WAL and data files', sub: 'PostgreSQL storage format' },
        { id: 'standby', layer: 5, kind: 'replica', label: 'Streaming replica', sub: 'Same replication as PostgreSQL' }
      ],
      edges: [
        ['client', 'postmaster', 'connect'], ['postmaster', 'backend', 'fork'], ['backend', 'compat', 'Oracle-style SQL'],
        ['compat', 'shared', 'core engine'], ['shared', 'walfiles', 'WAL and checkpoints'], ['walfiles', 'standby', 'stream WAL']
      ]
    },
    'aurora-pg': {
      title: 'Amazon Aurora PostgreSQL architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'Writer and reader endpoints' },
        { id: 'writer', layer: 1, kind: 'process', label: 'Writer instance', sub: 'PostgreSQL compute; handles writes' },
        { id: 'reader', layer: 1, kind: 'replica', label: 'Reader instances', sub: 'Up to 15; read only' },
        { id: 'storage', layer: 2, kind: 'storage', label: 'Shared cluster storage', sub: 'Six copies across three zones' }
      ],
      edges: [
        ['client', 'writer', 'writes'], ['client', 'reader', 'reads'],
        ['writer', 'storage', 'redo records only'], ['reader', 'storage', 'read pages']
      ]
    },
    mysql: {
      title: 'MySQL / MariaDB (InnoDB) architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'MySQL connectors' },
        { id: 'sql', layer: 1, kind: 'process', label: 'Connection threads and SQL layer', sub: 'Parse, optimize, execute' },
        { id: 'innodb', layer: 2, kind: 'server', label: 'InnoDB storage engine', sub: 'Buffer pool, row locks, MVCC' },
        { id: 'redo', layer: 3, kind: 'storage', label: 'Redo log', sub: 'Durability for committed changes' },
        { id: 'undo', layer: 3, kind: 'storage', label: 'Undo logs', sub: 'Old row versions for consistent reads' },
        { id: 'data', layer: 3, kind: 'storage', label: 'Clustered index files', sub: 'Table rows in primary-key order' },
        { id: 'binlog', layer: 3, kind: 'storage', label: 'Binary log', sub: 'Change stream for replicas' },
        { id: 'replica', layer: 4, kind: 'replica', label: 'Replica (IO and SQL threads)', sub: 'Applies binlog events' }
      ],
      edges: [
        ['client', 'sql', 'query'], ['sql', 'innodb', 'row operations'], ['innodb', 'redo', 'log before commit'],
        ['innodb', 'undo', 'row versions'], ['innodb', 'data', 'page flush'], ['sql', 'binlog', 'commit writes binlog'],
        ['binlog', 'replica', 'stream events']
      ]
    },
    'aurora-mysql': {
      title: 'Amazon Aurora MySQL architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'Writer and reader endpoints' },
        { id: 'writer', layer: 1, kind: 'process', label: 'Writer instance', sub: 'MySQL-compatible compute' },
        { id: 'reader', layer: 1, kind: 'replica', label: 'Reader instances', sub: 'Up to 15; share the same volume' },
        { id: 'storage', layer: 2, kind: 'storage', label: 'Shared cluster volume', sub: 'Six copies across three zones' }
      ],
      edges: [
        ['client', 'writer', 'writes'], ['client', 'reader', 'reads'],
        ['writer', 'storage', 'redo records'], ['reader', 'storage', 'read pages']
      ]
    },
    db2: {
      title: 'IBM Db2 (LUW) architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'CLI, JDBC, ODBC' },
        { id: 'agents', layer: 1, kind: 'process', label: 'Db2 agents', sub: 'Run SQL for each connection' },
        { id: 'bp', layer: 2, kind: 'server', label: 'Buffer pools', sub: 'Cache per table space' },
        { id: 'locks', layer: 2, kind: 'server', label: 'Lock manager', sub: 'Lock list; escalation when full' },
        { id: 'logs', layer: 3, kind: 'storage', label: 'Transaction logs', sub: 'Active log and archive log' },
        { id: 'ts', layer: 3, kind: 'storage', label: 'Table spaces', sub: 'Containers on disk' },
        { id: 'hadr', layer: 4, kind: 'replica', label: 'HADR standby', sub: 'Receives log records; takeover' }
      ],
      edges: [
        ['client', 'agents', 'SQL'], ['agents', 'bp', 'read and change pages'], ['agents', 'locks', 'acquire locks'],
        ['agents', 'logs', 'log at commit'], ['bp', 'ts', 'page cleaners flush'], ['logs', 'hadr', 'ship log']
      ]
    },
    mongodb: {
      title: 'MongoDB architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'MongoDB driver' },
        { id: 'mongos', layer: 1, kind: 'process', label: 'mongos router', sub: 'Sharded clusters only' },
        { id: 'primary', layer: 2, kind: 'server', label: 'mongod primary', sub: 'Query planner and writes' },
        { id: 'wt', layer: 3, kind: 'storage', label: 'WiredTiger engine', sub: 'Cache; checkpoint about every 60 s' },
        { id: 'oplog', layer: 3, kind: 'storage', label: 'Oplog', sub: 'Capped change log for replication' },
        { id: 'config', layer: 2, kind: 'process', label: 'Config servers', sub: 'Cluster metadata (sharded)' },
        { id: 'secondary', layer: 4, kind: 'replica', label: 'Secondaries', sub: 'Replicate from the oplog' }
      ],
      edges: [
        ['client', 'primary', 'replica set'], ['client', 'mongos', 'sharded'], ['mongos', 'primary', 'routed'],
        ['mongos', 'config', 'metadata'], ['primary', 'wt', 'writes'], ['primary', 'oplog', 'append'],
        ['oplog', 'secondary', 'replicate']
      ]
    },
    documentdb: {
      title: 'Amazon DocumentDB architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'MongoDB-compatible driver' },
        { id: 'api', layer: 1, kind: 'process', label: 'DocumentDB query layer', sub: 'MongoDB-compatible API' },
        { id: 'storage', layer: 2, kind: 'storage', label: 'Distributed storage', sub: 'Six copies across three zones' },
        { id: 'replicas', layer: 2, kind: 'replica', label: 'Read replicas', sub: 'Up to 15 per cluster' }
      ],
      edges: [
        ['client', 'api', 'documents'], ['api', 'storage', 'reads and writes'], ['storage', 'replicas', 'shared storage']
      ]
    },
    cassandra: {
      title: 'Apache Cassandra architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'Cassandra driver' },
        { id: 'coord', layer: 1, kind: 'process', label: 'Coordinator node', sub: 'Any node can coordinate' },
        { id: 'replicas', layer: 2, kind: 'server', label: 'Replica nodes', sub: 'Replication factor, often 3; gossip and hints' },
        { id: 'commit', layer: 3, kind: 'storage', label: 'Commit log and memtable', sub: 'Writes land here first' },
        { id: 'sst', layer: 4, kind: 'storage', label: 'SSTables', sub: 'Immutable files on disk' },
        { id: 'compact', layer: 5, kind: 'process', label: 'Compaction', sub: 'Merges SSTables; drops tombstones' }
      ],
      edges: [
        ['client', 'coord', 'request'], ['coord', 'replicas', 'replicate to RF nodes'], ['replicas', 'commit', 'append, then memtable'],
        ['commit', 'sst', 'flush'], ['sst', 'compact', 'merge']
      ]
    },
    redis: {
      title: 'Redis architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'Redis client' },
        { id: 'loop', layer: 1, kind: 'process', label: 'Main event loop', sub: 'One thread runs every command in order' },
        { id: 'data', layer: 2, kind: 'server', label: 'In-memory dataset', sub: 'Strings, hashes, lists, sets, streams' },
        { id: 'rdb', layer: 3, kind: 'storage', label: 'RDB snapshot', sub: 'Point-in-time file via fork' },
        { id: 'aof', layer: 3, kind: 'storage', label: 'AOF log', sub: 'Append-only command log' },
        { id: 'replica', layer: 3, kind: 'replica', label: 'Replicas', sub: 'Asynchronous replication' },
        { id: 'sentinel', layer: 2, kind: 'cloud', label: 'Sentinel or Cluster', sub: 'Failover and sharding' }
      ],
      edges: [
        ['client', 'loop', 'commands'], ['loop', 'data', 'execute'], ['data', 'rdb', 'snapshot'], ['data', 'aof', 'log writes'],
        ['data', 'replica', 'replicate'], ['sentinel', 'replica', 'promote on failure']
      ]
    },
    opensearch: {
      title: 'OpenSearch architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Application', sub: 'REST client' },
        { id: 'coord', layer: 1, kind: 'process', label: 'Coordinating node', sub: 'Routes requests and merges results' },
        { id: 'cm', layer: 1, kind: 'process', label: 'Cluster manager', sub: 'Cluster state and shard placement' },
        { id: 'data', layer: 2, kind: 'server', label: 'Data nodes', sub: 'Hold primary and replica shards' },
        { id: 'lucene', layer: 3, kind: 'storage', label: 'Lucene segments', sub: 'Inverted index and doc values' },
        { id: 'translog', layer: 3, kind: 'storage', label: 'Translog', sub: 'Per-shard write log' },
        { id: 'snap', layer: 4, kind: 'storage', label: 'Snapshot repository', sub: 'Backups to external storage' }
      ],
      edges: [
        ['client', 'coord', 'REST'], ['coord', 'data', 'scatter query'], ['cm', 'data', 'shard allocation'],
        ['data', 'lucene', 'index documents'], ['data', 'translog', 'append before acknowledging'], ['data', 'snap', 'snapshot']
      ]
    },
    couchbase: {
      title: 'Couchbase Server architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'SDK (smart client)', sub: 'Holds the cluster map' },
        { id: 'data', layer: 1, kind: 'process', label: 'Data service (KV)', sub: 'Memory-first key-value access' },
        { id: 'query', layer: 1, kind: 'process', label: 'Query and index services', sub: 'N1QL queries, global indexes' },
        { id: 'vb', layer: 2, kind: 'storage', label: 'vBuckets (1024)', sub: 'Key space split into partitions' },
        { id: 'disk', layer: 3, kind: 'storage', label: 'Disk persistence', sub: 'Writes persisted asynchronously' },
        { id: 'replicas', layer: 3, kind: 'replica', label: 'Replica vBuckets', sub: 'Failover promotes a replica' },
        { id: 'xdcr', layer: 4, kind: 'replica', label: 'Cross Data Center Replication', sub: 'Between clusters' }
      ],
      edges: [
        ['client', 'data', 'key-value ops'], ['client', 'query', 'N1QL'], ['data', 'vb', 'owns active vBuckets'],
        ['vb', 'disk', 'persist'], ['vb', 'replicas', 'replicate'], ['vb', 'xdcr', 'cross-cluster']
      ]
    },
    capella: {
      title: 'Couchbase Capella architecture',
      nodes: [
        { id: 'client', layer: 0, kind: 'client', label: 'Your application', sub: 'SDK over TLS' },
        { id: 'net', layer: 1, kind: 'cloud', label: 'Private endpoint or allowed IPs', sub: 'Network access control' },
        { id: 'control', layer: 1, kind: 'cloud', label: 'Capella control plane', sub: 'Provisioning, upgrades, backups' },
        { id: 'cluster', layer: 2, kind: 'server', label: 'Capella cluster', sub: 'Managed Couchbase services' },
        { id: 'data', layer: 3, kind: 'process', label: 'Data, query and index services', sub: 'Same engine as Couchbase Server' },
        { id: 'backups', layer: 4, kind: 'storage', label: 'Managed backups', sub: 'Scheduled; restore to a point' }
      ],
      edges: [
        ['client', 'net', 'TLS'], ['net', 'cluster', 'SDK connects'], ['control', 'cluster', 'manages'],
        ['cluster', 'data', 'runs'], ['cluster', 'backups', 'backup schedule']
      ]
    }
  };

  /* Turns an engine's architecture into the bands and edges the layout code draws. Null if none is defined. */
  DBT.architectureFlow = function architectureFlow(engineId) {
    const spec = DBT.ARCHITECTURE[engineId];
    if (!spec) return null;
    const layers = new Map();
    spec.nodes.forEach((node) => {
      if (!layers.has(node.layer)) layers.set(node.layer, []);
      layers.get(node.layer).push({ ...node });
    });
    const bands = [...layers.keys()].sort((a, b) => a - b).map((layer) => layers.get(layer));
    const edges = spec.edges.map(([from, to, label]) => ({ from, to, label: label || '' }));
    return { title: spec.title, bands, edges };
  };
})(typeof window !== 'undefined' ? window : globalThis);
