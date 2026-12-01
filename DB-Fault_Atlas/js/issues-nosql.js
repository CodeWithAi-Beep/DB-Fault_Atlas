/* Expert issues: MongoDB, Amazon DocumentDB, Apache Cassandra, Redis, OpenSearch / Elasticsearch. */
(function (DBT) {
  'use strict';

  DBT.addIssues([

    /* ================================ MONGODB ================================ */
    {
      id: 'mongo-wt-cache-pressure',
      title: 'WiredTiger cache pressure: eviction, dirty bytes and slow checkpoints',
      engines: ['mongodb'],
      exclude: ['documentdb'],
      category: 'Memory & Cache',
      severity: 'High',
      summary: 'The WiredTiger cache is full and mostly dirty. Application threads are asked to help evict pages, so ordinary reads and writes slow down.',
      mechanism: 'WiredTiger caches uncompressed pages in memory and writes changes at checkpoints about every 60 seconds. When the cache reaches its limit, application threads perform eviction work inline. A high share of dirty bytes means checkpoints have a lot to write, which competes with user I/O. Large documents that grow on update cause whole-page rewrites, which fill the cache faster.',
      symptoms: [
        'Latency rises with the same query volume',
        'Application threads show eviction work in serverStatus',
        'Checkpoints take longer each interval'
      ],
      errors: ['No error. Symptoms are latency and throughput loss under cache pressure.'],
      tags: ['wiredtiger', 'cache', 'eviction', 'dirty', 'checkpoint', 'cachesizegb', 'memory'],
      causes: [
        'Working set larger than the configured cache',
        'Documents grow on update and rewrite whole pages',
        'Write burst that outruns checkpoints'
      ],
      signals: [
        { id: 'mongo-cache-full', label: 'Cache used is over 95% of the configured maximum', w: 3, group: 'Cache' },
        { id: 'mongo-cache-dirty-high', label: 'Dirty bytes above 20% of cache', w: 3, group: 'Cache' },
        { id: 'mongo-checkpoint-slow', label: 'Checkpoints taking longer than their interval', w: 2, group: 'Checkpoints' },
        { id: 'mongo-large-doc-updates', label: 'Documents grow on update (padding or large arrays)', w: 2, group: 'Data model' }
      ],
      checks: {
        mongodb: [
          {
            title: 'Cache used, dirty and configured maximum (mongosh)', type: 'Mongo shell',
            code: "const c = db.serverStatus().wiredTiger.cache;\n({\n  usedBytes: c['bytes currently in the cache'],\n  dirtyBytes: c['tracked dirty bytes in the cache'],\n  maxBytes: c['maximum bytes configured']\n});"
          },
          {
            title: 'Eviction activity by application threads', type: 'Mongo shell',
            code: "const c2 = db.serverStatus().wiredTiger.cache;\n({\n  appEvictions: c2['application threads page read from disk to cache count'],\n  pagesEvicted: c2['pages evicted by application threads']\n});"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compare used and dirty bytes with the configured maximum over time', steps: [
          'A dirty share that stays high across checkpoints is the real signal, not one peak.'
        ] },
        { risk: 'Caution', title: 'Fix documents that grow on update', steps: [
          'Pre-size fields, cap unbounded arrays, and split hot subdocuments into their own collection.'
        ] },
        { risk: 'Caution', title: 'Add cache or move the working set to a larger instance', steps: [
          'Check cacheSizeGB on the node first. WiredTiger takes 50% of RAM minus 1 GB by default.'
        ], code: "# mongod.conf (requires restart)\nstorage:\n  wiredTiger:\n    engineConfig:\n      cacheSizeGB: <value>" },
        { risk: 'DBA approval', title: 'Plan a resize window for the cluster', steps: [
          'Rolling resize across replica members, secondaries first, primary last with a planned election.'
        ] }
      ],
      escalate: 'Escalate when the cache stays full at off-peak hours. That means the working set no longer fits the instance.'
    },

    {
      id: 'mongo-collscan-missing-index',
      title: 'Collection scans: missing index or a compound index in the wrong order (ESR rule)',
      engines: ['mongodb'],
      category: 'Performance',
      severity: 'High',
      summary: 'Queries read whole collections because no index fits the filter and sort. The fix is usually a compound index in Equality, Sort, Range order.',
      mechanism: 'The planner can use an index prefix only when the leading fields match the filter. A range field placed before the sort field forces an in-memory sort, and a sort on a field outside the index forces a blocking sort. The ESR rule (equality, sort, range) orders compound keys so the index serves the filter and returns sorted results without extra work.',
      symptoms: [
        'Profiler shows COLLSCAN or high docsExamined compared with nReturned',
        'Slow queries with sorts on large collections',
        'Same query fast on a small test collection'
      ],
      errors: ['Query exceeded memory limit for blocking sort (sort stage limited to 100 MB)'],
      tags: ['collscan', 'esr', 'compound index', 'explain', 'profiler', 'sort', 'docsExamined'],
      causes: [
        'Index created on single fields that do not match the query shape',
        'Range field placed before the sort field',
        'New query added without an index review'
      ],
      signals: [
        { id: 'mongo-collscan', label: 'COLLSCAN in the query plan', w: 3, group: 'Plan' },
        { id: 'mongo-no-supporting-index', label: 'No index starts with the filter fields', w: 3, group: 'Plan' },
        { id: 'mongo-high-keys-examined', label: 'docsExamined far above nReturned', w: 2, group: 'Plan' }
      ],
      checks: {
        mongodb: [
          {
            title: 'Long-running operations (find the query shape)', type: 'Mongo shell',
            code: "db.currentOp({ secs_running: { $gt: 5 }, op: { $in: ['query', 'command'] } });"
          },
          {
            title: 'Execution stats for the suspect query', type: 'Mongo shell',
            code: "db.<collection>.find(<filter>).sort(<sort>).explain('executionStats');\n// Compare totalDocsExamined with nReturned, and look for COLLSCAN or SORT stages"
          },
          {
            title: 'Existing indexes on the collection', type: 'Mongo shell',
            code: "db.<collection>.getIndexes();"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Read the winning plan and count the stages', steps: [
          'A SORT stage after an IXSCAN means the index does not cover the sort.'
        ] },
        { risk: 'Caution', title: 'Create a compound index in ESR order, then re-check the plan', steps: [
          'Equality fields first, sort fields next, range fields last. Build on a replica or during low traffic.'
        ], code: "db.<collection>.createIndex({ <equality_field>: 1, <sort_field>: 1, <range_field>: 1 });" },
        { risk: 'Caution', title: 'Drop indexes that no query uses (after evidence over a full cycle)', steps: [
          'Each index slows writes. Use $indexStats to confirm zero accesses before removing.'
        ], code: "db.<collection>.aggregate([{ $indexStats: {} }]);" }
      ],
      escalate: 'Escalate when the query comes from a shared service, because the fix may require changing the query shape.'
    },

    {
      id: 'mongo-oplog-window-short',
      title: 'Oplog window too short: secondaries fall off and need a full resync',
      engines: ['mongodb'],
      exclude: ['documentdb'],
      category: 'High Availability',
      severity: 'Critical',
      summary: 'The oplog holds only a few hours of writes. A secondary that lags more than the window cannot catch up from the oplog and must perform an initial sync, which is slow and heavy.',
      mechanism: 'The oplog is a capped collection of replicated operations. A secondary replays it to stay current. If the secondary falls behind by more than the oplog window, the operations it needs are overwritten, and it goes stale. Recovery is a full initial sync, which copies all data and puts load on the primary. Bursts of large writes shrink the window quickly.',
      symptoms: [
        'Secondary reports RECOVERING with a message about the oplog',
        'Replication lag alarms during batch loads',
        'Oplog window shorter than the maintenance or backup duration'
      ],
      errors: ['RS102 too stale to catch up', 'Oplog window is shorter than the longest expected secondary outage'],
      tags: ['oplog', 'window', 'rs102', 'stale', 'initial sync', 'replica set', 'replSetResizeOplog'],
      causes: [
        'Oplog size not set for the write volume',
        'Large batch writes or bulk loads',
        'Secondary offline longer than the window'
      ],
      signals: [
        { id: 'mongo-oplog-window-short', label: 'Oplog window shorter than expected outage or maintenance', w: 3, group: 'Replication' },
        { id: 'mongo-secondary-lag', label: 'Secondary lag growing', w: 2, group: 'Replication' },
        { id: 'mongo-large-batch-writes', label: 'Large batch writes on the primary', w: 2, group: 'Workload' }
      ],
      checks: {
        mongodb: [
          {
            title: 'Oplog window and sizing (run on the primary)', type: 'Mongo shell',
            code: "rs.printReplicationInfo();\ndb.getSiblingDB('local').oplog.rs.stats().maxSize;"
          },
          {
            title: 'Secondary lag per member', type: 'Mongo shell',
            code: "rs.printSecondaryReplicationInfo();"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compare the window with the longest planned outage plus backup time', steps: [
          'The window must cover your worst realistic outage, not the average.'
        ] },
        { risk: 'Caution', title: 'Resize the oplog online (MongoDB 4.4 and later)', steps: [
          'Size is in MB. Plan for disk space on every member, since each keeps its own oplog.'
        ], code: "db.adminCommand({ replSetResizeOplog: 1, size: <size_in_MB> });" },
        { risk: 'DBA approval', title: 'Reduce large batch writes or split them over time', steps: [
          'Smaller batches keep the secondaries inside the window without a resize.'
        ] }
      ],
      escalate: 'Treat as Critical if a secondary is already stale. Escalate immediately and plan a resync window.'
    },

    {
      id: 'mongo-jumbo-chunks-hot-shard',
      title: 'Sharded cluster: jumbo chunks and a hot shard from a poor shard key',
      engines: ['mongodb'],
      exclude: ['documentdb'],
      category: 'Data Model & Query',
      severity: 'High',
      summary: 'One shard takes most of the writes. Chunks that cannot be split (jumbo chunks) stop the balancer from spreading data, so one shard stays hot while the others are idle.',
      mechanism: 'Data is partitioned into chunks by shard key range. A monotonically increasing shard key sends all new inserts to the chunk with the highest range, which lives on one shard. If a chunk holds many documents with the same key value, it cannot be split and is marked jumbo, so the balancer will not move it. The result is a hot shard that the balancer cannot fix.',
      symptoms: [
        'One shard shows much higher CPU and write rate than the others',
        'Balancer reports jumbo chunks',
        'Adding shards does not reduce latency'
      ],
      errors: ['Balancer: chunk is too big to migrate (jumbo)'],
      tags: ['sharding', 'shard key', 'jumbo', 'hot shard', 'balancer', 'monotonic', 'chunk'],
      causes: [
        'Monotonic shard key such as an ObjectId timestamp or sequence',
        'Low-cardinality shard key with a few heavy values',
        'Balancer disabled during a window and not re-enabled'
      ],
      signals: [
        { id: 'mongo-jumbo-chunks', label: 'Jumbo chunks in sh.status()', w: 3, group: 'Sharding' },
        { id: 'mongo-hot-shard', label: 'One shard takes most writes', w: 3, group: 'Sharding' },
        { id: 'mongo-monotonic-shard-key', label: 'Shard key increases monotonically', w: 3, group: 'Data model' }
      ],
      checks: {
        mongodb: [
          {
            title: 'Chunk distribution and jumbo markers (run on mongos)', type: 'Mongo shell',
            code: "sh.status();\nsh.isBalancerRunning();"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Confirm the balancer is enabled and the hot shard owns the top range', steps: [
          'A disabled balancer or a time-bound window is a common cause.'
        ] },
        { risk: 'Caution', title: 'Use a hashed shard key for write-heavy monotonic data', steps: [
          'Hashed keys spread inserts evenly but lose efficient range queries on that key.'
        ], code: "sh.shardCollection('<db>.<collection>', { <key_field>: 'hashed' });" },
        { risk: 'DBA approval', title: 'Reshard the collection to a better key (MongoDB 5.0 and later)', steps: [
          'Resharding copies the collection, so plan capacity and a window. Test on a copy first.'
        ], code: "db.adminCommand({ reshardCollection: '<db>.<collection>', key: { <new_key>: 1 } });" }
      ],
      escalate: 'Escalate to the data architect. A poor shard key cannot be fixed by tuning alone.'
    },

    {
      id: 'mongo-election-flapping',
      title: 'Replica set election flapping: heartbeat timeouts and repeated stepdowns',
      engines: ['mongodb'],
      exclude: ['documentdb'],
      category: 'High Availability',
      severity: 'High',
      summary: 'The primary keeps losing its role because members miss heartbeats. Each election pauses writes and causes errors in the application until a new primary is elected.',
      mechanism: 'Members exchange heartbeats every two seconds. A member that misses heartbeats for electionTimeoutMillis (default 10 seconds) calls an election. Frequent elections come from network jitter, a member starved of CPU or I/O, or a primary that cannot reach a majority. Each election stops writes until the new primary is ready, and w:majority writes can time out during the gap.',
      symptoms: [
        'Application sees not primary or write concern errors in bursts',
        'Primary changes several times per day',
        'Logs show heartbeat timeouts or stepdowns'
      ],
      errors: ['NotWritablePrimary', 'NotPrimaryNoSecondaryOk', 'Write concern timeout during an election'],
      tags: ['election', 'stepdown', 'heartbeat', 'primary', 'notwritableprimary', 'replica set', 'flapping'],
      causes: [
        'Network jitter or packet loss between members',
        'Member starved of CPU or disk, so it misses heartbeats',
        'Uneven priorities or votes causing unnecessary elections'
      ],
      signals: [
        { id: 'mongo-election-frequent', label: 'Primary changed more than once in an hour', w: 3, group: 'Replication' },
        { id: 'mongo-heartbeat-timeouts', label: 'Heartbeat timeouts in logs', w: 3, group: 'Replication' },
        { id: 'mongo-net-latency', label: 'Network latency or loss between members', w: 2, group: 'Network' },
        { id: 'mongo-secondary-lag', label: 'Secondary lag appears alongside elections', w: 1, group: 'Replication' }
      ],
      checks: {
        mongodb: [
          {
            title: 'Member state, health and heartbeat age', type: 'Mongo shell',
            code: "rs.status().members.map(m => ({ name: m.name, state: m.stateStr, health: m.health, lastHeartbeat: m.lastHeartbeat, electionDate: m.electionDate }));"
          },
          {
            title: 'Replica set election settings and priorities', type: 'Mongo shell',
            code: "rs.config().settings;\nrs.config().members.map(m => ({ host: m.host, priority: m.priority, votes: m.votes }));"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Check the network path and host resources for the member that loses heartbeats', steps: [
          'Packet loss and CPU starvation are the common root causes, not the database.'
        ] },
        { risk: 'Caution', title: 'Keep the primary on the most stable host and set priorities to match', steps: [
          'Priorities decide who should become primary. Change them one at a time.'
        ] },
        { risk: 'DBA approval', title: 'Raise electionTimeoutMillis only after the network issue is understood', steps: [
          'A higher timeout hides the symptom and slows failover when a real failure happens.'
        ] }
      ],
      escalate: 'Escalate to the network team with heartbeat timestamps. Flapping is usually a network or host problem.'
    },

    /* ============================== DOCUMENTDB ============================== */
    {
      id: 'docdb-unsupported-operator',
      title: 'Amazon DocumentDB: operator or feature not supported by this engine version',
      engines: ['documentdb'],
      category: 'Compatibility',
      severity: 'Medium',
      summary: 'The application uses a MongoDB operator, index type or feature that Amazon DocumentDB does not implement for this version. The query fails or behaves differently from MongoDB.',
      mechanism: 'Amazon DocumentDB implements the MongoDB API on its own storage engine, so not every operator, index option, or command exists. Support is version-specific. Code tested against MongoDB can fail on DocumentDB, or silently return different results when an operator is partially supported.',
      symptoms: [
        'Application works on MongoDB but errors on DocumentDB',
        'Error names an operator or command as not supported',
        'Results differ between the two engines'
      ],
      errors: ['Command or operator is not supported (text varies by version)'],
      tags: ['documentdb', 'compatibility', 'unsupported', 'operator', 'mongodb api', 'version'],
      causes: [
        'Operator from a newer MongoDB version used on an older DocumentDB version',
        'Index type or option not implemented',
        'Driver feature assumed but not supported on the cluster'
      ],
      signals: [
        { id: 'docdb-unsupported-op', label: 'Error says the operator or command is not supported', w: 3, group: 'Errors' },
        { id: 'docdb-app-driver-error', label: 'Application driver raises the error on a specific query', w: 2, group: 'Application' },
        { id: 'docdb-version-mismatch', label: 'Cluster version older than the feature needs', w: 2, group: 'Configuration' }
      ],
      checks: {
        documentdb: [
          {
            title: 'Server version (compare with the DocumentDB compatibility list for your engine version)', type: 'Mongo shell',
            code: "db.version();"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Reproduce the exact failing operator in mongosh against the same cluster', steps: [
          'Confirms the cause is the engine, not the driver or the application.'
        ] },
        { risk: 'Caution', title: 'Rewrite with a supported operator or aggregation stage', steps: [
          'Check the compatibility list for your engine version before rewriting.'
        ] },
        { risk: 'DBA approval', title: 'Upgrade the engine version in a window', steps: [
          'Test the full application suite on a restored copy first.'
        ] }
      ],
      escalate: 'Escalate to the application owner when a rewrite changes results. Behaviour differences need a test decision.'
    },

    {
      id: 'docdb-replica-lag',
      title: 'Amazon DocumentDB reader lag under write-heavy load',
      engines: ['documentdb'],
      category: 'High Availability',
      severity: 'High',
      summary: 'Read replicas in the cluster fall behind the primary. Reads from replicas return old data, and the lag shows in CloudWatch.',
      mechanism: 'Replicas in a DocumentDB cluster apply changes from shared storage. Lag grows when the writer produces changes faster than a reader can apply them, or when the reader is overloaded by its own queries. Instance size is usually the constraint, because replicas are sized independently of the writer.',
      symptoms: [
        'Replica reads return stale data',
        'Replica lag alarm in CloudWatch',
        'Reader CPU high while writer load is steady'
      ],
      errors: ['No error. Symptoms are stale reads and lag alarms.'],
      tags: ['documentdb', 'replica', 'lag', 'reader', 'cloudwatch', 'stale'],
      causes: [
        'Reader instance smaller than the writer',
        'Heavy analytical queries on the reader',
        'Write burst on the writer'
      ],
      signals: [
        { id: 'docdb-replica-lag', label: 'Replica lag rising in CloudWatch', w: 3, group: 'Replication' },
        { id: 'docdb-reader-cpu-high', label: 'Reader CPU high', w: 2, group: 'Resources' },
        { id: 'docdb-write-heavy', label: 'Write-heavy workload on the writer', w: 2, group: 'Workload' }
      ],
      checks: {
        documentdb: [
          {
            title: 'Replica lag and CPU from CloudWatch (use the metric names shown in your console)', type: 'CLI',
            code: "aws cloudwatch get-metric-statistics --namespace AWS/DocDB --metric-name <replica_lag_metric> --dimensions Name=DBInstanceIdentifier,Value=<reader_instance> --start-time <start_utc> --end-time <end_utc> --period 300 --statistics Average"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compare lag with writer write rate over the same period', steps: [
          'If lag follows the write burst, the reader is undersized. If it follows reader CPU, the reader queries are the cause.'
        ] },
        { risk: 'Caution', title: 'Move long reads to a dedicated reader or a separate instance', steps: [
          'Keep reader endpoints for short queries and give reports their own instance.'
        ] },
        { risk: 'DBA approval', title: 'Resize the reader instance class', steps: [
          'Plan a failover-safe change window. Resizing a reader restarts that instance.'
        ] }
      ],
      escalate: 'Escalate when stale reads affect users during business hours.'
    },

    /* ============================== CASSANDRA ============================== */
    {
      id: 'cass-tombstone-read-failures',
      title: 'Tombstone overload: reads scan deleted data and time out',
      engines: ['cassandra'],
      category: 'Data Model & Query',
      severity: 'High',
      summary: 'Reads must skip large numbers of deletion markers before finding live data. Past the tombstone failure threshold, Cassandra aborts the read, and the application sees timeouts or read failures.',
      mechanism: 'Deletes are written as tombstones and remain until gc_grace_seconds has passed and compaction removes them. A read has to merge data from every SSTable that holds the partition, and tombstones along the way are counted. The warn and failure thresholds (tombstone_warn_threshold and tombstone_failure_threshold) protect the node. Wide partitions with frequent deletes, or queue-like access patterns, produce the largest tombstone counts.',
      symptoms: [
        'Reads on one table time out, while writes are fine',
        'Server log shows tombstone warnings for a partition',
        'Queue-style tables where rows are deleted after processing'
      ],
      errors: ['TombstoneOverwhelmingException / read failure: scanned over the tombstone failure threshold', 'ReadTimeoutException'],
      tags: ['tombstone', 'delete', 'gc_grace_seconds', 'read timeout', 'queue', 'wide partition', 'compaction'],
      causes: [
        'Queue pattern: insert, read, delete on the same partition',
        'Wide partitions with many deleted cells',
        'Compaction not removing tombstones (gc_grace or strategy)'
      ],
      signals: [
        { id: 'cass-tombstone-warnings', label: 'Tombstone warnings in logs or cfstats', w: 3, group: 'Logs' },
        { id: 'cass-read-timeouts', label: 'Read timeouts on this table', w: 3, group: 'Errors' },
        { id: 'cass-delete-heavy', label: 'Frequent deletes on the same partitions', w: 3, group: 'Workload' },
        { id: 'cass-wide-partition', label: 'Partitions with very many rows', w: 2, group: 'Data model' }
      ],
      checks: {
        cassandra: [
          {
            title: 'Tombstones per read and partition size histograms', type: 'Shell',
            code: "nodetool tablehistograms <keyspace> <table>\nnodetool cfstats <keyspace>.<table>\n# look for: Average tombstones per slice, Maximum tombstones per slice"
          },
          {
            title: 'Warnings in the Cassandra log', type: 'Shell',
            code: "grep -i tombstone /var/log/cassandra/system.log | tail -n 50\n# Windows: Select-String -Path <log> -Pattern 'tombstone' | Select-Object -Last 50"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Confirm the partition and the queries that scan it', steps: [
          'Tombstone-heavy reads almost always come from one or two access patterns.'
        ] },
        { risk: 'Caution', title: 'Redesign the data model: time-bucket partitions and avoid queue patterns', steps: [
          'Bucket by time so whole buckets expire, rather than deleting row by row.'
        ] },
        { risk: 'Caution', title: 'Use TTL or time-window compaction for expiring data', steps: [
          'TWCS removes whole SSTables for time-series data. Test the strategy change on a copy first.'
        ], code: "ALTER TABLE <keyspace>.<table> WITH compaction = {'class': 'TimeWindowCompactionStrategy', 'compaction_window_unit': 'DAYS', 'compaction_window_size': 1};" },
        { risk: 'DBA approval', title: 'Lower gc_grace_seconds (dangerous without repair discipline)', steps: [
          'Set gc_grace_seconds below the repair interval and deleted data can come back. Do not change it without a repair schedule that fits.'
        ] }
      ],
      escalate: 'Escalate to the data modeller. Tombstone problems are almost always a model problem, not a tuning problem.'
    },

    {
      id: 'cass-compaction-backlog',
      title: 'Compaction backlog: SSTables per read rising and disk growing',
      engines: ['cassandra'],
      category: 'Storage & Space',
      severity: 'High',
      summary: 'Compaction cannot keep up with flushes. Each read has to check many SSTables, latency rises, and disk usage grows because obsolete data is not removed.',
      mechanism: 'Cassandra flushes memtables to SSTables constantly. Compaction merges them to keep read amplification down. Pending compactions grow when the write rate exceeds compaction throughput, or when the chosen strategy is wrong for the workload. Size-tiered compaction under heavy overwrites can temporarily double disk use, while leveled compaction trades write cost for read speed.',
      symptoms: [
        'Pending compactions count keeps rising',
        'SSTables per read in tablestats is high',
        'Disk usage climbs faster than data volume'
      ],
      errors: ['No error. Symptoms are latency and disk growth.'],
      tags: ['compaction', 'sstable', 'pending', 'stcs', 'lcs', 'twcs', 'throughput', 'read amplification'],
      causes: [
        'Write rate above compaction throughput',
        'Wrong compaction strategy for the workload',
        'Compaction throttled too low'
      ],
      signals: [
        { id: 'cass-compaction-backlog', label: 'Pending compaction tasks above 20', w: 3, group: 'Compaction' },
        { id: 'cass-sstables-per-read', label: 'SSTables per read above 10', w: 3, group: 'Reads' },
        { id: 'cass-disk-growing', label: 'Disk growing faster than data', w: 2, group: 'Storage' }
      ],
      checks: {
        cassandra: [
          {
            title: 'Pending compactions and current throughput', type: 'Shell',
            code: "nodetool compactionstats\nnodetool getcompactionthroughput"
          },
          {
            title: 'SSTables per read and table strategy', type: 'Shell',
            code: "nodetool tablestats <keyspace>.<table>\n# look for: SSTable count, Average live cells per slice, compaction strategy"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Confirm whether the backlog is one table or the whole node', steps: [
          'A single table points to the strategy or model. A whole node points to throughput or disk.'
        ] },
        { risk: 'Caution', title: 'Raise compaction throughput for a bounded window', steps: [
          'Watch disk and read latency while you raise it. Set it back after the backlog clears.'
        ], code: "nodetool setcompactionthroughput <MB_per_sec>" },
        { risk: 'Caution', title: 'Change the strategy to match the workload (test on a copy first)', steps: [
          'Time-series data usually suits TWCS. Read-heavy data with frequent updates often suits LCS.'
        ] },
        { risk: 'DBA approval', title: 'Never delete SSTable files by hand', steps: [
          'Removing files outside Cassandra corrupts the data set. Use supported operations only.'
        ] }
      ],
      escalate: 'Escalate when disk reaches the high-water mark, because compaction needs free space to complete.'
    },

    {
      id: 'cass-dropped-mutations',
      title: 'Dropped mutations: writes shed under load, consistency at risk',
      engines: ['cassandra'],
      category: 'Replication & Consensus',
      severity: 'Critical',
      summary: 'Nodes drop write mutations because their queues are full or they ran out of time. The writes are not lost if hints or repair recover them, but the cluster is inconsistent until they do.',
      mechanism: 'Each node has bounded thread pools for mutations. When a mutation waits longer than its timeout, the node drops it and records the drop. A coordinator that gets fewer acknowledgements than its consistency level requires reports a timeout. Hints can replay dropped writes later, but if hints also back up, repair is the only way to converge.',
      symptoms: [
        'Write timeouts at the application',
        'MUTATION dropped counter growing in tpstats',
        'Hints accumulating on coordinators'
      ],
      errors: ['WriteTimeoutException', 'Dropped MUTATION messages in the server log'],
      tags: ['dropped', 'mutation', 'tpstats', 'hints', 'write timeout', 'repair', 'gc pause'],
      causes: [
        'GC pauses on a node stalling its queues',
        'Write rate above node capacity',
        'Large batches or unlogged batches across partitions'
      ],
      signals: [
        { id: 'cass-dropped-mutations', label: 'Dropped MUTATION count growing', w: 3, group: 'Thread pools' },
        { id: 'cass-write-timeouts', label: 'Write timeouts reported by the application', w: 3, group: 'Errors' },
        { id: 'cass-hints-accumulating', label: 'Hints accumulating for one or more nodes', w: 2, group: 'Replication' },
        { id: 'cass-gc-pauses', label: 'Long GC pauses in logs', w: 2, group: 'JVM' }
      ],
      checks: {
        cassandra: [
          {
            title: 'Thread pool drops and queues', type: 'Shell',
            code: "nodetool tpstats\n# Look at the Dropped messages section, especially MUTATION"
          },
          {
            title: 'GC behaviour and hint state', type: 'Shell',
            code: "nodetool gcstats\nnodetool statushandoff"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Find which nodes drop writes and whether GC lines up with the drops', steps: [
          'A node with GC pauses at the same times is the first suspect.'
        ] },
        { risk: 'Caution', title: 'Reduce batch size and avoid unlogged multi-partition batches', steps: [
          'Batches across partitions multiply coordinator work and invite timeouts.'
        ] },
        { risk: 'Caution', title: 'Run repair on a schedule to converge after drops', steps: [
          'Use primary-range repair per node in rotation. Run it off-peak.'
        ], code: "nodetool repair -pr <keyspace>" },
        { risk: 'DBA approval', title: 'Add capacity or tune the JVM heap and GC for the workload', steps: [
          'Heap and GC changes need load testing. Change one at a time.'
        ] }
      ],
      escalate: 'Treat as Critical when drops are on several nodes at once. Consistency guarantees no longer hold until repair finishes.'
    },

    /* ================================ REDIS ================================ */
    {
      id: 'redis-eviction-storm',
      title: 'Eviction storm: maxmemory reached and hit ratio collapses',
      engines: ['redis'],
      category: 'Memory & Cache',
      severity: 'High',
      summary: 'Redis hits maxmemory and evicts keys under the configured policy. Useful data disappears, the hit ratio falls, and the application falls back to the database.',
      mechanism: 'Redis keeps everything in RAM. At maxmemory it applies maxmemory-policy: some policies evict only keys with a TTL, others evict any key. Eviction is approximate LRU or LFU, sampled from a few keys. When the working set does not fit, evictions churn constantly, and each miss turns into a database read. Keys without a TTL that should expire make this worse.',
      symptoms: [
        'evicted_keys counter growing',
        'Hit ratio falls while request rate holds',
        'Database load rises when the cache is warm'
      ],
      errors: ['OOM command not allowed when used memory > maxmemory (for noeviction policy)'],
      tags: ['maxmemory', 'eviction', 'evicted_keys', 'hit ratio', 'lru', 'lfu', 'ttl', 'oom'],
      causes: [
        'Working set larger than maxmemory',
        'Keys stored without TTL',
        'Wrong eviction policy for the workload'
      ],
      signals: [
        { id: 'redis-evictions', label: 'evicted_keys counter increasing', w: 3, group: 'Memory' },
        { id: 'redis-maxmemory-hit', label: 'used_memory at or above 90% of maxmemory', w: 3, group: 'Memory' },
        { id: 'redis-hit-ratio-low', label: 'Keyspace hit ratio below 80%', w: 2, group: 'Cache' },
        { id: 'redis-no-ttl-keys', label: 'Many keys without a TTL', w: 2, group: 'Data model' }
      ],
      checks: {
        redis: [
          {
            title: 'Memory and eviction counters', type: 'redis-cli',
            code: "redis-cli INFO memory | grep -E 'used_memory_human|maxmemory_human|mem_fragmentation_ratio'\nredis-cli INFO stats | grep -E 'evicted_keys|keyspace_hits|keyspace_misses'\nredis-cli CONFIG GET maxmemory-policy"
          },
          {
            title: 'Key count and TTL coverage per database', type: 'redis-cli',
            code: "redis-cli INFO keyspace"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compute the hit ratio and the eviction rate over a few samples', steps: [
          'Evictions alone are normal for a cache. Evictions with a low hit ratio mean the working set is too big.'
        ] },
        { risk: 'Caution', title: 'Set TTLs on cache keys that have none', steps: [
          'Expire keys by design rather than letting eviction choose. Apply in code, not with a bulk command.'
        ] },
        { risk: 'Caution', title: 'Match the policy to the workload', steps: [
          'allkeys-lru suits pure caches. volatile-lru protects keys without TTL, such as session or lock data.'
        ], code: "CONFIG SET maxmemory-policy allkeys-lfu" },
        { risk: 'DBA approval', title: 'Increase maxmemory or the instance size', steps: [
          'Leave headroom for fork and replication buffers. Check the host has memory without swapping.'
        ], code: "CONFIG SET maxmemory <bytes>" }
      ],
      escalate: 'Escalate when database load tracks cache misses, since the cache is no longer protecting the database.'
    },

    {
      id: 'redis-fork-persistence-latency',
      title: 'Latency spikes from fork-based persistence (BGSAVE and AOF rewrite)',
      engines: ['redis'],
      category: 'Persistence & Durability',
      severity: 'High',
      summary: 'Persistence forks the process to write a snapshot. On large datasets the fork itself stalls the main thread, and copy-on-write work follows, so latency spikes at regular intervals.',
      mechanism: 'BGSAVE and AOF rewrite call fork(). The kernel copies the page table, which takes time proportional to memory size. During the snapshot, writes trigger copy-on-write page duplication in the parent. Transparent huge pages make copy-on-write much more expensive, because each write copies a 2 MB page. A failing background save also blocks writes if stop-writes-on-bgsave-error is set.',
      symptoms: [
        'Latency spikes at the same interval as snapshots',
        'latest_fork_usec is large in INFO persistence',
        'rdb_last_bgsave_status reports err'
      ],
      errors: ['MISCONF Redis is configured to save RDB snapshots, but it is currently not able to persist on disk'],
      tags: ['fork', 'bgsave', 'rdb', 'aof', 'latency', 'transparent huge pages', 'thp', 'copy on write', 'misconf'],
      causes: [
        'Large dataset forked on the primary',
        'Transparent huge pages enabled on Linux',
        'Disk full or unwritable, so BGSAVE fails'
      ],
      signals: [
        { id: 'redis-fork-slow', label: 'latest_fork_usec above 100 ms', w: 3, group: 'Persistence' },
        { id: 'redis-latency-spikes', label: 'Latency spikes aligned with snapshots', w: 3, group: 'Latency' },
        { id: 'redis-bgsave-failing', label: 'rdb_last_bgsave_status is err', w: 2, group: 'Persistence' }
      ],
      checks: {
        redis: [
          {
            title: 'Fork timing and last save status', type: 'redis-cli',
            code: "redis-cli INFO persistence | grep -E 'latest_fork_usec|rdb_last_bgsave_status|rdb_changes_since_last_save'\nredis-cli LATENCY LATEST"
          },
          {
            title: 'Transparent huge pages setting (Linux host)', type: 'Shell',
            code: "cat /sys/kernel/mm/transparent_hugepage/enabled"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Line up latency spikes with the fork timestamps', steps: [
          'If the spikes match, persistence is the cause. If not, look at slow commands instead.'
        ] },
        { risk: 'Caution', title: 'Disable transparent huge pages on the Redis host', steps: [
          'Redis recommends THP off. Apply with the OS init system so it survives reboots.'
        ], code: "echo never > /sys/kernel/mm/transparent_hugepage/enabled" },
        { risk: 'Caution', title: 'Allow fork under low memory and persist from a replica', steps: [
          'Set vm.overcommit_memory = 1 so fork succeeds. Move snapshots to a replica that serves no traffic.'
        ], code: "sysctl -w vm.overcommit_memory=1" },
        { risk: 'DBA approval', title: 'Change the persistence strategy (snapshot frequency or AOF policy)', steps: [
          'Less frequent snapshots trade recovery point for fewer forks. Get the RPO decision signed off.'
        ] }
      ],
      escalate: 'Escalate when MISCONF blocks writes. Writes are stopped until the persistence error is cleared.'
    },

    {
      id: 'redis-big-key-blocking',
      title: 'Big keys and slow commands blocking the single thread',
      engines: ['redis'],
      category: 'Performance',
      severity: 'High',
      summary: 'One very large key, or a command that scans it, occupies Redis\'s single command thread. Every other client waits, so latency rises for the whole instance.',
      mechanism: 'Command execution in Redis is single-threaded. An O(N) command on a large hash, set, or list blocks the loop for its full duration. Deleting a big key with DEL frees memory synchronously and can stall the loop for a long time. KEYS and SMEMBERS on large collections are common culprits. SLOWLOG records commands above the slowlog threshold.',
      symptoms: [
        'Latency spikes for all clients at once',
        'SLOWLOG shows KEYS, SMEMBERS, HGETALL or DEL on large keys',
        'Memory drops in steps after a delete'
      ],
      errors: ['Client timeouts with no server error'],
      tags: ['big key', 'slowlog', 'blocking', 'keys', 'hgetall', 'unlink', 'scan', 'single thread'],
      causes: [
        'Unbounded collections growing per user or per session',
        'KEYS used in an application or script',
        'DEL on large keys instead of UNLINK'
      ],
      signals: [
        { id: 'redis-big-key', label: 'Large keys present (sampling shows big collections)', w: 3, group: 'Data model' },
        { id: 'redis-blocking-cmds', label: 'Blocking O(N) commands in the slowlog', w: 3, group: 'Commands' },
        { id: 'redis-single-thread-cpu', label: 'Main thread CPU near 100%', w: 2, group: 'Resources' }
      ],
      checks: {
        redis: [
          {
            title: 'Slowest recent commands', type: 'redis-cli',
            code: "redis-cli SLOWLOG GET 10"
          },
          {
            title: 'Largest keys per type (sampled, non-blocking scan)', type: 'redis-cli',
            code: "redis-cli --bigkeys"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Identify the command and key from SLOWLOG', steps: [
          'The client name in SLOWLOG tells you which service sent it.'
        ] },
        { risk: 'Caution', title: 'Replace KEYS with SCAN and DEL with UNLINK in the application', steps: [
          'UNLINK frees memory in the background. SCAN iterates in small steps.'
        ], code: "UNLINK <big_key>\nSCAN 0 MATCH <pattern> COUNT 500" },
        { risk: 'Caution', title: 'Split big collections into bounded buckets', steps: [
          'Shard a huge hash by user or time bucket so each key stays small.'
        ] },
        { risk: 'DBA approval', title: 'Enable lazy freeing for user deletes', steps: [
          'Moves freeing of big values to a background thread. Test it under load.'
        ], code: "CONFIG SET lazyfree-lazy-user-del yes" }
      ],
      escalate: 'Escalate to the application team with the slowlog entry. Most big-key issues are a data design problem.'
    },

    /* ============================== OPENSEARCH ============================== */
    {
      id: 'os-heap-breakers',
      title: 'JVM heap pressure: circuit breakers trip and requests are rejected',
      engines: ['opensearch'],
      category: 'Memory & Cache',
      severity: 'Critical',
      summary: 'The JVM heap is near its limit. Circuit breakers reject requests to protect the node, and garbage collection pauses grow until the node stops responding.',
      mechanism: 'OpenSearch uses breakers to estimate memory for requests, fielddata, and aggregations before executing them. When an estimate exceeds the limit, the request is rejected with a circuit breaking exception. Heap pressure comes from fielddata on text fields, large aggregations on high-cardinality fields, too many shards per node, and heaps set above the compressed object pointer threshold.',
      symptoms: [
        'Requests fail with circuit breaking exceptions',
        'heap.percent stays high across nodes',
        'GC pauses lengthen and nodes leave the cluster'
      ],
      errors: ['CircuitBreakingException: [parent] Data too large', 'OutOfMemoryError: Java heap space'],
      tags: ['heap', 'circuit breaker', 'fielddata', 'aggregation', 'gc', 'oom', 'jvm', 'shards'],
      causes: [
        'Fielddata enabled on text fields',
        'High-cardinality aggregation on a big index',
        'Heap sized above the compressed pointer limit or too many shards per node'
      ],
      signals: [
        { id: 'os-heap-high', label: 'JVM heap above 85% on one or more nodes', w: 3, group: 'JVM' },
        { id: 'os-circuit-breaker-trips', label: 'Circuit breaker trips in node stats', w: 3, group: 'JVM' },
        { id: 'os-fielddata-usage', label: 'Fielddata in use on text fields', w: 2, group: 'Data model' },
        { id: 'os-large-aggregations', label: 'Large or high-cardinality aggregations in the workload', w: 2, group: 'Workload' }
      ],
      checks: {
        opensearch: [
          {
            title: 'Heap and CPU per node', type: 'REST',
            code: "GET _cat/nodes?v&h=name,node.role,heap.percent,ram.percent,cpu,load_1m"
          },
          {
            title: 'Breaker trips and fielddata size', type: 'REST',
            code: "GET _nodes/stats/breaker\nGET _cat/fielddata?v"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Check which node and which breaker tripped', steps: [
          'A single hot node points to shard placement. All nodes hot point to workload or heap sizing.'
        ] },
        { risk: 'Caution', title: 'Turn off fielddata on text fields and use keyword or doc_values', steps: [
          'Fielddata loads whole columns into heap. Map a keyword sub-field for aggregations.'
        ] },
        { risk: 'Caution', title: 'Reduce shard count per node and merge small indices', steps: [
          'Fewer, larger shards use less heap for metadata. Plan the reindex in a window.'
        ] },
        { risk: 'DBA approval', title: 'Set heap to half of RAM and below the compressed pointer limit', steps: [
          'Heap above roughly 31 GB loses compressed pointers and wastes memory. Restart each node in turn.'
        ], code: "# jvm.options\n-Xms<size>g\n-Xmx<size>g" }
      ],
      escalate: 'Treat as Critical when nodes are dropping out. Escalate with the breaker stats and GC logs.'
    },

    {
      id: 'os-red-unassigned-shards',
      title: 'Red cluster: unassigned shards and disk watermark blocking allocation',
      engines: ['opensearch'],
      category: 'High Availability',
      severity: 'Critical',
      summary: 'Primary shards are unassigned, so some indices are unavailable. Allocation is blocked, often because disks crossed a watermark, a node left, or allocation filters prevent placement.',
      mechanism: 'The master allocates shards to nodes that pass disk, awareness, and filter rules. When disk usage crosses the low watermark, no new shards go to that node. When it crosses the high watermark, shards move away, and at the flood stage indices go read-only. A red cluster means at least one primary has no node to live on.',
      symptoms: [
        'Cluster status is red or yellow with many unassigned shards',
        'Indices reject writes after disk flood stage',
        'A node left the cluster recently'
      ],
      errors: ['index read-only / allow delete (flood stage watermark)', 'unassigned.reason: ALLOCATION_FAILED or NODE_LEFT'],
      tags: ['red', 'unassigned', 'allocation', 'watermark', 'flood stage', 'read only', 'shards'],
      causes: [
        'Disk above the flood-stage watermark',
        'Node left and replicas could not be placed',
        'Allocation filters or awareness rules leave no valid node'
      ],
      signals: [
        { id: 'os-red-cluster', label: 'Cluster status red', w: 3, group: 'Cluster' },
        { id: 'os-unassigned', label: 'Unassigned shards present', w: 3, group: 'Cluster' },
        { id: 'os-disk-watermark', label: 'Disk above a watermark', w: 3, group: 'Storage' },
        { id: 'os-node-left', label: 'Node left the cluster recently', w: 2, group: 'Cluster' }
      ],
      checks: {
        opensearch: [
          {
            title: 'Cluster health and unassigned count', type: 'REST',
            code: "GET _cluster/health?pretty"
          },
          {
            title: 'Why the first unassigned shard cannot be placed', type: 'REST',
            code: "GET _cluster/allocation/explain"
          },
          {
            title: 'Shards and their unassigned reasons', type: 'REST',
            code: "GET _cat/shards?v&h=index,shard,prirep,state,unassigned.reason"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Read the allocation explanation before changing anything', steps: [
          'The explanation names the exact decider that blocks placement.'
        ] },
        { risk: 'Caution', title: 'Free disk space on the full node, then let allocation retry', steps: [
          'Delete only what your retention policy allows. Never delete shard data files by hand.'
        ] },
        { risk: 'Caution', title: 'Retry failed allocations once the cause is fixed', steps: [
          'Retrying before the cause is fixed just fails again.'
        ], code: "POST _cluster/reroute?retry_failed=true" },
        { risk: 'DBA approval', title: 'Adjust watermarks temporarily to unblock placement', steps: [
          'Raising watermarks buys time but can fill the disk. Set a reminder to revert them.'
        ], code: "PUT _cluster/settings\n{ \"transient\": { \"cluster.routing.allocation.disk.watermark.low\": \"90%\" } }" }
      ],
      escalate: 'Treat as Critical. Escalate immediately with the allocation explanation and disk usage by node.'
    }

  ]);
})(window.DBT);
