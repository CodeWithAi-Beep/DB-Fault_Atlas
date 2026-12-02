/*
 * Core database concepts that every engine shares. Each entry has a plain explanation, an analogy, key
 * points, common mistakes, the official doc sections to read next (names only), and a flowchart of the
 * idea in order. Written in the app's own words. Pure data plus a builder, no DOM.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  DBT.CONCEPTS = [
    {
      id: 'transactions', title: 'Transactions and ACID',
      plain: 'A transaction groups several changes so they all succeed or all fail together.',
      analogy: 'A bank transfer: money leaves one account and arrives in the other, or neither happens.',
      points: [
        'Atomicity: all of the changes happen, or none do.',
        'Consistency: the data still follows its rules (keys, constraints) afterwards.',
        'Isolation: other work does not see a half-finished transaction.',
        'Durability: after COMMIT, the change survives a crash.'
      ],
      mistakes: ['Leaving a transaction open for minutes; it holds locks and stops cleanup.', 'Assuming each statement in a script is one transaction when auto-commit is off.'],
      sources: ['PostgreSQL documentation: Transactions', 'Oracle Database Concepts: Transactions', 'MySQL Reference Manual: InnoDB transaction model'],
      flow: [
        { kind: 'start', label: 'BEGIN, or the first statement', sub: 'A transaction starts' },
        { kind: 'step', label: 'Change rows: INSERT, UPDATE, DELETE', sub: 'Changes are not yet visible to others' },
        { kind: 'decision', label: 'Any error, or ROLLBACK?', sub: 'Yes: undo everything. No: continue' },
        { kind: 'step', label: 'COMMIT', sub: 'Log is flushed to disk' },
        { kind: 'end', label: 'Changes are durable and visible', sub: 'Survives a crash' }
      ]
    },
    {
      id: 'isolation', title: 'Isolation levels',
      plain: 'Isolation levels control how much one transaction can see of another transaction\'s work.',
      analogy: 'Reading a shared document while someone edits it: do you see their draft, the last saved copy, or nothing until they finish?',
      points: [
        'Read uncommitted: can see unfinished changes (dirty reads). Rarely wanted.',
        'Read committed: each statement sees only committed data. The common default.',
        'Repeatable read: a row read twice in one transaction returns the same value.',
        'Serializable: results match running the transactions one at a time.'
      ],
      mistakes: ['Raising the level everywhere to fix one bug; this causes blocking and retries.', 'No retry logic for serialization or deadlock errors.'],
      sources: ['PostgreSQL documentation: Transaction Isolation', 'SQL Server: Transaction isolation levels'],
      flow: [
        { kind: 'start', label: 'Transaction starts', sub: 'Default level for the engine applies' },
        { kind: 'decision', label: 'Need repeatable reads or serializable?', sub: 'Yes: choose a stricter level' },
        { kind: 'step', label: 'Read rows', sub: 'Sees only what the level allows' },
        { kind: 'end', label: 'Retry on serialization or deadlock errors', sub: 'Stricter levels can fail on purpose' }
      ]
    },
    {
      id: 'mvcc', title: 'MVCC: keeping row versions',
      plain: 'Many databases keep older copies of a row, so readers do not have to wait for writers.',
      analogy: 'A library with photocopies: a reader keeps the copy they started with while an editor writes a new version.',
      points: [
        'An update writes a new version of the row; the old version stays for readers who still need it.',
        'Each reader sees the version that was current when its snapshot was taken.',
        'Old versions are removed later by a cleanup process (vacuum, purge, undo).'
      ],
      mistakes: ['Long transactions stop cleanup, so tables and undo space grow.', 'Assuming reads never wait; DDL and some locks still block.'],
      sources: ['PostgreSQL documentation: Concurrency Control', 'Oracle Database Concepts: Data concurrency and consistency', 'MySQL Reference Manual: InnoDB multi-versioning'],
      flow: [
        { kind: 'start', label: 'UPDATE a row', sub: 'Engine needs a new version' },
        { kind: 'step', label: 'Write a new version; keep the old one', sub: 'Writers do not block readers' },
        { kind: 'decision', label: 'Does an open reader still need the old version?', sub: 'Yes: keep it' },
        { kind: 'step', label: 'Reader sees its own snapshot', sub: 'No waiting' },
        { kind: 'end', label: 'Cleanup removes versions nobody needs', sub: 'Long transactions delay this' }
      ]
    },
    {
      id: 'locks', title: 'Locks, blocking and deadlocks',
      plain: 'Locks stop two transactions from changing the same data at the same time.',
      analogy: 'A meeting room booking: one person holds it, others wait in a queue.',
      points: [
        'Row locks protect single rows; table locks protect whole tables, for example during schema changes.',
        'A blocked session waits until the holder commits or rolls back.',
        'A deadlock is a circle of waits; the database rolls one transaction back.'
      ],
      mistakes: ['Holding locks while waiting for a user or a remote call.', 'Updating the same rows in a different order in different code paths.'],
      sources: ['PostgreSQL documentation: Explicit Locking', 'SQL Server: Locking in the Database Engine', 'Db2 for LUW: Lock management'],
      flow: [
        { kind: 'start', label: 'Transaction A updates row 1', sub: 'A holds the lock' },
        { kind: 'step', label: 'Transaction B needs row 1', sub: 'B waits in the queue' },
        { kind: 'decision', label: 'Does A commit or roll back soon?', sub: 'Yes: B continues' },
        { kind: 'end', label: 'If each waits on the other: deadlock', sub: 'The database rolls one back' }
      ]
    },
    {
      id: 'wal', title: 'Write-ahead log and durability',
      plain: 'Before changing data pages, the database writes a small log record of the change.',
      analogy: 'A ship\'s logbook written before each step: after a sinking, the log shows where everything was.',
      points: [
        'The log is written in order, which is fast on disks.',
        'COMMIT waits until the log is safely on disk.',
        'After a crash, the database replays the log to restore committed work.'
      ],
      mistakes: ['Putting the log on a slow or nearly full disk; commits stall.', 'Turning off sync settings for speed and accepting data loss.'],
      sources: ['PostgreSQL documentation: Write-Ahead Logging', 'Oracle Database Concepts: Redo log files', 'MySQL Reference Manual: Redo log'],
      flow: [
        { kind: 'start', label: 'A change is requested', sub: 'Log record is created first' },
        { kind: 'step', label: 'Write the log record', sub: 'Sequential write, fast' },
        { kind: 'step', label: 'COMMIT: log flushed to disk', sub: 'Now the commit is safe' },
        { kind: 'step', label: 'Data pages updated later, in memory', sub: 'Written to disk at checkpoint' },
        { kind: 'end', label: 'After a crash: replay the log', sub: 'Committed work comes back' }
      ]
    },
    {
      id: 'indexes', title: 'Indexes',
      plain: 'An index is a sorted structure over chosen columns that finds rows without reading the whole table.',
      analogy: 'The index at the back of a book.',
      points: [
        'B-tree indexes suit equality and range searches.',
        'Every index speeds reads but slows writes and uses space.',
        'The planner uses an index only when it expects it to be cheaper than scanning.'
      ],
      mistakes: ['Indexing every column.', 'Wrapping an indexed column in a function, which can stop the index from being used.'],
      sources: ['PostgreSQL documentation: Indexes', 'SQL Server: Clustered and nonclustered indexes', 'MongoDB Manual: Indexes'],
      flow: [
        { kind: 'start', label: 'Query filters on a column', sub: 'WHERE customer_id = 42' },
        { kind: 'decision', label: 'Is there a matching index?', sub: 'Yes: walk the index. No: scan the table' },
        { kind: 'step', label: 'Walk the B-tree to the key', sub: 'A few page reads' },
        { kind: 'end', label: 'Fetch matching rows', sub: 'Without an index: full table scan' }
      ]
    },
    {
      id: 'planner', title: 'Query planning and statistics',
      plain: 'The optimizer picks the cheapest way to run a query, using estimates from table statistics.',
      analogy: 'A navigation app choosing a route from traffic estimates. Old estimates send you the wrong way.',
      points: [
        'Statistics describe row counts and how values are spread.',
        'Stale statistics produce poor plans.',
        'The same SQL can get different plans with different values or settings.'
      ],
      mistakes: ['Reading the SQL but not the execution plan.', 'Forcing plans or hints without measuring the result.'],
      sources: ['PostgreSQL documentation: Using EXPLAIN', 'SQL Server: Query processing architecture guide', 'Oracle Database Concepts: Optimizer statistics'],
      flow: [
        { kind: 'start', label: 'SQL arrives', sub: 'Parsed and names checked' },
        { kind: 'step', label: 'List possible access paths', sub: 'Index scan, table scan, join order' },
        { kind: 'decision', label: 'Are the row estimates close to reality?', sub: 'No: plan may be poor' },
        { kind: 'step', label: 'Run the chosen plan', sub: 'Cheapest by estimate' },
        { kind: 'end', label: 'Compare estimated and actual rows in EXPLAIN ANALYZE', sub: 'Refresh statistics if far apart' }
      ]
    },
    {
      id: 'buffers', title: 'Buffer cache and memory',
      plain: 'The database keeps recently used data pages in memory, so most reads never touch the disk.',
      analogy: 'A kitchen counter: frequently used ingredients stay out; the rest stay in the pantry.',
      points: [
        'A hit is served from memory; a miss reads from disk.',
        'Changed pages are "dirty" until they are written back.',
        'Too little cache means constant disk reads.'
      ],
      mistakes: ['Giving the cache all of the server\'s RAM and starving the operating system and other processes.', 'Judging performance by a single cache-hit number.'],
      sources: ['PostgreSQL documentation: Resource consumption', 'Oracle Database Concepts: Buffer cache', 'SQL Server: Buffer management'],
      flow: [
        { kind: 'start', label: 'A query needs a page', sub: 'Page number is known' },
        { kind: 'decision', label: 'Is the page already in memory?', sub: 'Yes: hit. No: miss' },
        { kind: 'step', label: 'Miss: read from disk into the cache', sub: 'Slower' },
        { kind: 'step', label: 'Hit: use the cached page', sub: 'Fast' },
        { kind: 'end', label: 'Changed page is dirty until a checkpoint writes it', sub: 'Then it can be reused' }
      ]
    },
    {
      id: 'checkpoints', title: 'Checkpoints',
      plain: 'A checkpoint writes all changed pages to disk, so crash recovery only replays recent log.',
      analogy: 'Saving a document, then only keeping the edits made after that save.',
      points: [
        'Frequent checkpoints mean faster recovery but more write bursts.',
        'Infrequent checkpoints mean slower recovery.',
        'Checkpoint storms appear as latency spikes.'
      ],
      mistakes: ['Tuning checkpoint settings without measuring write volume.', 'Putting data and log on one busy disk.'],
      sources: ['PostgreSQL documentation: WAL configuration', 'Oracle Database Concepts: Checkpoints', 'MongoDB Manual: Checkpoints'],
      flow: [
        { kind: 'start', label: 'Checkpoint starts', sub: 'Timer, log volume, or manual trigger' },
        { kind: 'step', label: 'Write dirty pages to disk', sub: 'This can cause I/O spikes' },
        { kind: 'step', label: 'Record where recovery must start', sub: 'Older log is no longer needed for crashes' },
        { kind: 'end', label: 'Crash recovery replays only the later log', sub: 'Shorter recovery' }
      ]
    },
    {
      id: 'replication', title: 'Replication and lag',
      plain: 'A replica keeps a copy of the data by applying the changes that the primary makes.',
      analogy: 'A newspaper printed from one master plate and delivered to towns a little later.',
      points: [
        'Synchronous replicas confirm before the commit returns: safer, slower.',
        'Asynchronous replicas do not wait: faster, but recent commits can be lost in a failover.',
        'Lag is how far behind a replica is, in time or in log position.'
      ],
      mistakes: ['Reading from a replica right after a write and expecting the new value.', 'Not monitoring lag until a failover happens.'],
      sources: ['PostgreSQL documentation: High availability and replication', 'MySQL Reference Manual: Replication', 'MongoDB Manual: Replica sets'],
      flow: [
        { kind: 'start', label: 'Primary commits a change', sub: 'Log record created' },
        { kind: 'step', label: 'Change is sent to replicas', sub: 'WAL, binlog or oplog' },
        { kind: 'decision', label: 'Synchronous replica?', sub: 'Yes: commit waits for its confirmation' },
        { kind: 'step', label: 'Replica applies the change', sub: 'Replay in order' },
        { kind: 'end', label: 'Lag = how far behind the replica is', sub: 'Monitor it' }
      ]
    },
    {
      id: 'backup', title: 'Backups and point-in-time recovery',
      plain: 'A backup is a copy of the data. Point-in-time recovery restores it to a chosen moment using the logs.',
      analogy: 'A photo plus a diary: restore the photo, then replay the diary up to the moment you need.',
      points: [
        'A backup you have never restored is only a hope.',
        'A full backup plus frequent log backups allows recovery to almost any moment.',
        'Keep copies away from the server and its disks.'
      ],
      mistakes: ['Backups without restore tests.', 'Deleting archived logs that the backup chain still needs.'],
      sources: ['PostgreSQL documentation: Continuous archiving and point-in-time recovery', 'SQL Server: Backup and restore', 'Db2 for LUW: Backup and recovery'],
      flow: [
        { kind: 'start', label: 'Full backup (for example, weekly)', sub: 'Base copy' },
        { kind: 'step', label: 'Log backups or WAL archive (frequent)', sub: 'Changes since the base copy' },
        { kind: 'step', label: 'Disaster: restore the full backup', sub: 'Base state' },
        { kind: 'step', label: 'Replay logs to the chosen time', sub: 'Stop just before the bad change' },
        { kind: 'end', label: 'Run a restore test regularly', sub: 'Proves the backup works' }
      ]
    },
    {
      id: 'sharding', title: 'Partitioning and sharding',
      plain: 'Partitioning splits a table inside one database. Sharding spreads data across several servers.',
      analogy: 'A library with sections on one floor (partitions) or branches in different towns (shards).',
      points: [
        'Pick a shard key that spreads load and data evenly.',
        'A query that does not include the key may need to ask every shard.',
        'Transactions across shards are slower and harder to get right.'
      ],
      mistakes: ['A key with few distinct values, which makes one hot shard.', 'Sharding before tuning queries on a single server.'],
      sources: ['MongoDB Manual: Sharded clusters', 'Apache Cassandra documentation: Data partitioning', 'Couchbase Server: Data and vBuckets'],
      flow: [
        { kind: 'start', label: 'Row arrives with a shard key', sub: 'For example, customer_id' },
        { kind: 'step', label: 'Hash or range the key', sub: 'Maps the key to a range' },
        { kind: 'decision', label: 'Which shard owns this range?', sub: 'Lookup in the cluster metadata' },
        { kind: 'end', label: 'Write to that shard only', sub: 'Query without the key: ask every shard' }
      ]
    },
    {
      id: 'quorum', title: 'Consistency in distributed systems',
      plain: 'In a cluster, copies can briefly disagree. Quorum rules decide how many copies must agree before a read or write counts.',
      analogy: 'A committee vote: a decision stands once a majority signs off.',
      points: [
        'With N copies, writing to W and reading from R where R + W is greater than N means a read sees the latest write.',
        'Strong consistency costs latency; eventual consistency is faster but can return older values.',
        'Nodes that were down must be repaired, or they keep stale data.'
      ],
      mistakes: ['One consistency setting for all data, when different data needs different rules.', 'Ignoring repair after an outage.'],
      sources: ['Apache Cassandra documentation: Dynamo architecture and consistency levels', 'MongoDB Manual: Read and write concerns', 'Couchbase Server: Durability'],
      flow: [
        { kind: 'start', label: 'Client writes to W replicas', sub: 'W acknowledgements requested' },
        { kind: 'step', label: 'Replicas store the write', sub: 'Some may be slow or down' },
        { kind: 'decision', label: 'Enough acknowledgements (quorum)?', sub: 'No: the write fails or waits' },
        { kind: 'step', label: 'A read asks R replicas', sub: 'Newest value wins' },
        { kind: 'end', label: 'When R + W is greater than N, the read sees the latest write', sub: 'Otherwise it may be stale' }
      ]
    }
  ];

  /* Chart for one concept: its steps in order, joined by arrows. Returns null for an unknown id. */
  DBT.conceptFlow = function conceptFlow(conceptId) {
    const concept = DBT.CONCEPTS.find((item) => item.id === conceptId);
    if (!concept) return null;
    const nodes = concept.flow.map((step, index) => ({ id: 'step-' + index, kind: step.kind, label: step.label, sub: step.sub }));
    const bands = nodes.map((node) => [node]);
    const edges = nodes.slice(1).map((node, index) => ({ from: nodes[index].id, to: node.id, label: '' }));
    return { title: concept.title, bands, edges };
  };
})(typeof window !== 'undefined' ? window : globalThis);
