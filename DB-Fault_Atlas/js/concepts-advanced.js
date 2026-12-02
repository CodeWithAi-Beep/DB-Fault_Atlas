/*
 * Advanced depth for each core concept: how real engines implement the idea, and where experienced
 * DBAs and engineers get caught out. Written in the app's own words. Attached to DBT.CONCEPTS by id.
 */
(function (global) {
  'use strict';

  const DBT = (global.DBT = global.DBT || {});

  const DEEP_DIVE = {
    transactions: [
      'Durability is decided at the log flush. Group commit batches several commits into one flush to cut fsync cost.',
      'Two-phase commit coordinates one transaction across several resources. A transaction left in doubt keeps its locks until it is resolved.',
      'Savepoints allow partial rollback inside a transaction without aborting all of it.',
      'An open transaction pins an old snapshot, which blocks cleanup of old row versions everywhere in the database.'
    ],
    isolation: [
      'Snapshot isolation prevents dirty and non-repeatable reads but still allows write skew. Serializable needs extra machinery such as predicate tracking (PostgreSQL SSI) or range locks.',
      'Engines differ from the SQL standard names. Oracle offers only READ COMMITTED and SERIALIZABLE; InnoDB defaults to REPEATABLE READ with gap locks for locking reads.',
      'Phantom behaviour depends on how the engine locks ranges, not on the level name alone. Check the engine\'s own table of anomalies.',
      'Serialization failures are normal at strict levels. Application retry logic is part of the design, not an error handler afterthought.'
    ],
    mvcc: [
      'PostgreSQL stores xmin and xmax on each row version. Visibility is decided against the snapshot, and the visibility map lets VACUUM skip pages that are fully visible.',
      'HOT (heap-only tuple) updates avoid index churn when no indexed column changes, if there is room on the same page.',
      'Oracle keeps before-images in undo and rebuilds an old block version by walking undo. ORA-01555 appears when the undo needed for a long query has been overwritten.',
      'In InnoDB, a long read view stops purge. A growing history list length is the early warning.'
    ],
    locks: [
      'Lock escalation trades many row locks for one table lock. SQL Server escalates after many row locks in one statement; Db2 escalates when the lock list fills.',
      'Oracle does not use a central lock table for row locks. Lock state lives in block headers (ITL slots), which is why row locks cost little memory.',
      'InnoDB next-key locks block inserts into gaps, which surprises people who expect only matching rows to lock.',
      'Deadlock detection runs when a wait is noticed or on an interval. Victim choice depends on cost, so the cheapest transaction is often the one rolled back.'
    ],
    wal: [
      'After a checkpoint, the first change to a page writes the whole page into the log (PostgreSQL full_page_writes). This protects against torn pages during a crash.',
      'Group commit and commit_delay trade a little latency for far fewer log flushes.',
      'Redo records are often physical (a change to a block) or logical (a row change). Each engine chooses a format that fits its recovery design.',
      'A slow or full log disk stops all commits. Monitor log write latency as closely as data disk latency.'
    ],
    indexes: [
      'Index-only scans in PostgreSQL depend on the visibility map. Without it, the engine still visits the heap to check row visibility.',
      'Column order in a composite index matters: the leftmost-prefix rule decides which queries can use it.',
      'Partial indexes and expression indexes cover subsets of rows or computed values, and cost less space than a full index.',
      'Index bloat is real. Rebuild with REINDEX CONCURRENTLY (PostgreSQL) or the online rebuild options of your engine.'
    ],
    planner: [
      'Estimation errors multiply through joins. One wrong row estimate at the bottom of a plan can turn a nested loop into a disaster.',
      'Parameter sniffing (SQL Server) and bind peeking (Oracle) make one cached plan serve very different parameter values. PostgreSQL chooses between generic and custom plans.',
      'Extended statistics (PostgreSQL CREATE STATISTICS) capture correlations between columns that the planner otherwise assumes are independent.',
      'Always compare estimated and actual rows. A large gap is the root cause to fix, not the plan shape.'
    ],
    buffers: [
      'Most engines cache data twice: once in the database buffer and once in the operating system page cache. Size both on purpose.',
      'PostgreSQL uses a small ring buffer for large sequential scans so one big read does not flush the whole cache.',
      'InnoDB splits its LRU list at a midpoint, so pages read once by a scan do not displace hot pages right away.',
      'A high cache-hit ratio can hide a bad query that touches far too many pages. Look at pages read per query as well.'
    ],
    checkpoints: [
      'Spreading checkpoint writes across the interval (PostgreSQL checkpoint_completion_target) smooths I/O instead of creating bursts.',
      'Log volume between checkpoints sets the worst-case crash recovery time. Set checkpoint frequency from your recovery time objective.',
      'Sharp and fuzzy checkpoints differ in how much work is needed before a consistent point exists. Know which one your engine uses.',
      'Checkpoint storms show up as periodic latency spikes that line up with the checkpoint log.'
    ],
    replication: [
      'Physical replication copies the storage changes; logical replication sends row changes and can filter tables and versions.',
      'Replication slots keep WAL until the consumer confirms it. A stuck consumer can fill the primary disk.',
      'Failover needs fencing. Without it, two primaries can accept writes (split brain). Timelines in PostgreSQL exist to detect this.',
      'Semi-synchronous and synchronous modes trade commit latency for less data loss. Choose per workload, not per cluster.'
    ],
    backup: [
      'Recovery time (RTO) and data loss window (RPO) are the real targets. Design the backup schedule backwards from them.',
      'Verify backups regularly: RMAN VALIDATE (Oracle) and pg_verifybackup (PostgreSQL 13+) check structure, not just that a file exists.',
      'Encrypted backups are only as good as their key management. A backup without its key is lost data.',
      'Snapshot backups must be crash-consistent or taken with the engine quiesced. Otherwise a restore may not start.'
    ],
    sharding: [
      'Consistent hashing reduces data movement when a shard is added, but resharding still costs I/O and time.',
      'Global secondary indexes speed queries that skip the shard key, but every write must update them across shards.',
      'Top-N queries across shards need each shard to return its own top N, then a merge. Pushing the limit down matters.',
      'A monotonically increasing shard key (for example, a timestamp) sends all new writes to one shard.'
    ],
    quorum: [
      'Cassandra repairs stale replicas with hinted handoff (replay after an outage), read repair (on read) and anti-entropy repair (Merkle tree comparison).',
      'Last-write-wins resolution depends on clocks. Clock skew between nodes can make an older write win.',
      'Strict quorums (R + W greater than N) give overlap; sloppy quorums keep writing to healthy nodes outside the replica set but do not guarantee overlap.',
      'Consistency is per operation, not per cluster. Pick the level for each query and each data type.'
    ]
  };

  DBT.CONCEPTS.forEach((concept) => {
    concept.deepDive = DEEP_DIVE[concept.id] || [];
  });
  DBT.DEEP_DIVE = DEEP_DIVE;
})(typeof window !== 'undefined' ? window : globalThis);
