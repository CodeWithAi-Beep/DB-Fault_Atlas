/* Expert issues: Couchbase Server (self-managed) and Couchbase Capella (managed). Capella inherits these via base = couchbase. */
(function (DBT) {
  'use strict';

  DBT.addIssues([
    {
      id: 'cb-ejection-low-resident',
      title: 'Bucket memory full: low resident ratio and value ejection',
      engines: ['couchbase'],
      category: 'Memory & Cache',
      severity: 'High',
      summary: 'The bucket RAM quota is full, so Couchbase ejects values from memory and keeps only metadata. Reads that miss memory must go to disk, so latency rises and the disk write queue grows.',
      mechanism: 'Each bucket has a RAM quota split across vBuckets. Couchbase tracks the resident items ratio (the share of items with values in memory). Above the high water mark the engine ejects values (value eviction) or whole items (full eviction) to make room. Keys and metadata stay in memory. A low resident ratio on a working set that is read often means reads become disk fetches, and a large disk write queue means persistence is behind the write rate.',
      symptoms: [
        'Read latency rises while the cache hit path looks fine',
        'Bucket memory usage sits at the high water mark',
        'Disk write queue keeps growing during write bursts'
      ],
      errors: ['TMPFAIL / temporary failure under memory pressure', 'Slow KV operations reported by SDK timeouts'],
      tags: ['ejection', 'resident', 'memory quota', 'high water', 'value eviction', 'full eviction', 'disk queue', 'cbstats'],
      causes: [
        'Working set larger than the bucket RAM quota',
        'Value eviction on a bucket that needs full eviction for its access pattern',
        'Write burst that outruns the disk writer'
      ],
      signals: [
        { id: 'cb-low-resident-ratio', label: 'Active resident items ratio below 20%', w: 3, group: 'Memory' },
        { id: 'cb-high-water-mark', label: 'Bucket memory at high water mark', w: 3, group: 'Memory' },
        { id: 'cb-disk-write-queue-high', label: 'Disk write queue large and growing', w: 2, group: 'Persistence' },
        { id: 'cb-ops-latency', label: 'KV operation latency rising', w: 1, group: 'Latency' }
      ],
      checks: {
        couchbase: [
          {
            title: 'Resident ratio, high water mark and disk queue (per node, run on each node)', type: 'Shell',
            code: "cbstats <node>:11210 -u <admin> -p '<password>' -b <bucket> all | grep -E 'vb_active_resident_items_ratio|ep_mem_high_wat|ep_queue_size|mem_used'"
          },
          {
            title: 'Bucket RAM quota and usage from the REST API', type: 'REST',
            code: "curl -s -u <admin>:<password> http://<node>:8091/pools/default/buckets/<bucket> | python -m json.tool | grep -E 'quota|ramUsed|ramQuota'"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Confirm the working set: compare the resident ratio with how many documents are read regularly', steps: [
          'A low ratio is harmless for cold data. It is a problem only when hot reads miss memory.'
        ] },
        { risk: 'Caution', title: 'Raise the bucket RAM quota if the nodes have headroom', steps: [
          'Check total RAM across nodes first. Quotas are per cluster and must fit every node.'
        ], code: "couchbase-cli bucket-edit -c <node>:8091 -u <admin> -p <password> --bucket <bucket> --bucket-ramsize <MB>" },
        { risk: 'Caution', title: 'Choose eviction policy by access pattern (full eviction keeps keys out of memory only when needed)', steps: [
          'Full eviction saves memory for sparse access. Changing eviction policy on a live bucket requires a plan, so test first.'
        ] },
        { risk: 'DBA approval', title: 'Add nodes or move the workload (Capella: scale the cluster compute)', steps: [
          'Scaling changes capacity and may trigger a rebalance. Schedule it.'
        ] }
      ],
      escalate: 'Escalate when latency alarms fire on hot keys, since the cache is no longer protecting the disk path.'
    },

    {
      id: 'cb-rebalance-stalled',
      title: 'Rebalance stalled or failed mid-way (self-managed)',
      engines: ['couchbase'],
      exclude: ['capella'],
      category: 'High Availability',
      severity: 'Critical',
      summary: 'A rebalance that moves vBuckets between nodes stops making progress or fails. The cluster can be left with vBuckets in transition and reduced redundancy until it is resolved.',
      mechanism: 'Rebalance moves active and replica vBuckets to new layouts, one at a time, while the cluster keeps serving traffic. Each move needs both source and destination nodes to be healthy and to have memory and disk headroom. A failed node, a network partition, or a full disk stops the move, and the rebalance either pauses or fails. Until it completes, some data is served from vBuckets that are not yet at their final replicas.',
      symptoms: [
        'Rebalance progress stops at the same percentage',
        'Nodes show as unhealthy in the web console',
        'Replica counts are below configured after a node failure'
      ],
      errors: ['Rebalance failed. See logs for detailed reason', 'Not enough memory / disk for vBucket move'],
      tags: ['rebalance', 'vbucket', 'stalled', 'failed', 'swap', 'replica', 'node', 'stop'],
      causes: [
        'Node went down during the rebalance',
        'Disk or RAM headroom exhausted on a destination node',
        'Network instability between nodes'
      ],
      signals: [
        { id: 'cb-rebalance-stalled', label: 'Rebalance progress stuck or failed', w: 3, group: 'Cluster' },
        { id: 'cb-node-unhealthy', label: 'One or more nodes unhealthy', w: 3, group: 'Cluster' },
        { id: 'cb-network-partition', label: 'Network errors between nodes', w: 2, group: 'Network' }
      ],
      checks: {
        couchbase: [
          {
            title: 'Rebalance status from the CLI', type: 'Shell',
            code: "couchbase-cli rebalance-status -c <node>:8091 -u <admin> -p <password>"
          },
          {
            title: 'Rebalance progress and node health from REST', type: 'REST',
            code: "curl -s -u <admin>:<password> http://<node>:8091/pools/default/rebalanceProgress\ncurl -s -u <admin>:<password> http://<node>:8091/pools/default | python -m json.tool | grep -E '\"status\"|\"clusterMembership\"'"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Find the node that stopped responding and its last error in the logs', steps: [
          'Check disk and memory on the destination node before anything else.'
        ] },
        { risk: 'Caution', title: 'Stop the rebalance cleanly, fix the cause, then restart it', steps: [
          'Stopping is safe and reversible. Do not power-cycle nodes during a move without a plan.'
        ], code: "couchbase-cli rebalance-stop -c <node>:8091 -u <admin> -p <password>" },
        { risk: 'DBA approval', title: 'Fail over an unhealthy node only after confirming data replicas exist', steps: [
          'Hard failover can lose data that has not replicated. Get approval and confirm replica counts first.'
        ] }
      ],
      escalate: 'Treat as Critical when redundancy is reduced. Escalate with rebalance status and node logs.'
    },

    {
      id: 'cb-n1ql-scan-slow',
      title: 'N1QL queries slow: primary scans and missing covering index',
      engines: ['couchbase', 'capella'],
      category: 'Performance',
      severity: 'High',
      summary: 'Queries scan every document in a bucket, usually because no index matches the WHERE clause, or the only index is a primary index. Results are correct but slow, and CPU on the Query service rises with data size.',
      mechanism: 'The Query service plans each N1QL statement against indexes from the Index service. A PrimaryScan reads every key in the bucket. A covering index contains every field the query needs, so the Query service returns results from the index without fetching documents. Slow queries usually lack an index on the filter fields, or have an index whose leading key does not match the predicate.',
      symptoms: [
        'Query latency grows with bucket size',
        'EXPLAIN shows PrimaryScan',
        'Query service CPU high during reports'
      ],
      errors: ['Timeout: request exceeded the query timeout', 'No index available for the requested predicate'],
      tags: ['n1ql', 'query', 'primary index', 'covering index', 'explain', 'gsi', 'system:completed_requests', 'timeout'],
      causes: [
        'Only a primary index exists on the bucket',
        'Index leading key does not match the WHERE clause',
        'Missing index on a new query shape'
      ],
      signals: [
        { id: 'cb-primary-index-scan', label: 'Plan contains PrimaryScan', w: 3, group: 'Plan' },
        { id: 'cb-no-covering-index', label: 'No covering index for the query fields', w: 3, group: 'Plan' },
        { id: 'cb-query-timeout', label: 'Queries hitting the timeout', w: 2, group: 'Errors' }
      ],
      checks: {
        couchbase: [
          {
            title: 'Slowest completed statements', type: 'N1QL',
            code: "SELECT statement, elapsed, serviceTime, resultCount\nFROM system:completed_requests\nORDER BY elapsed DESC\nLIMIT 10;"
          },
          {
            title: 'Plan for the suspect statement', type: 'N1QL',
            code: "EXPLAIN SELECT ... FROM <bucket> WHERE <predicate>;\n-- look for PrimaryScan or IndexScan3 and whether it is covering"
          },
          {
            title: 'Index state (anything not online needs attention)', type: 'N1QL',
            code: "SELECT name, keyspace_id, state, index_key\nFROM system:indexes\nWHERE state <> 'online';"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Read the EXPLAIN plan and list the fields the query filters and returns', steps: [
          'The index you need has the filter fields first, then the fields returned.'
        ] },
        { risk: 'Caution', title: 'Create a covering index for the query shape', steps: [
          'Build during low traffic. Index builds use memory and CPU on the Index service.'
        ], code: "CREATE INDEX idx_<name> ON `<bucket>`(<filter_field>, <return_field>) WHERE <type_predicate>;" },
        { risk: 'Caution', title: 'Drop the primary index only when all queries have a better index', steps: [
          'Keep a primary index for ad hoc queries unless you are sure none run.'
        ] }
      ],
      escalate: 'Escalate to the application team when the query shape cannot be indexed without changing the data model.'
    },

    {
      id: 'cb-xdcr-lag',
      title: 'XDCR replication lag or errors between clusters',
      engines: ['couchbase', 'capella'],
      category: 'High Availability',
      severity: 'High',
      summary: 'Cross Datacenter Replication is falling behind, or it has stopped on errors. The remote cluster has old data, and a failover to it would lose recent writes.',
      mechanism: 'XDCR streams mutations from source vBuckets to the remote cluster, tracking a checkpoint per vBucket. Lag grows when the source write rate exceeds the replication throughput, the remote cluster is saturated, or the network path is unstable. Errors such as authentication failures or unreachable remote nodes pause replication until fixed.',
      symptoms: [
        'Replication changes left keeps growing',
        'Remote cluster data is older than expected',
        'Replication shows an error status'
      ],
      errors: ['XDCR: remote cluster reference unreachable', 'Authentication failed for remote cluster'],
      tags: ['xdcr', 'replication', 'lag', 'remote cluster', 'changes left', 'checkpoint', 'cross datacenter'],
      causes: [
        'Remote cluster undersized for incoming writes',
        'Network path between clusters unstable or blocked',
        'Remote credentials rotated without updating the reference'
      ],
      signals: [
        { id: 'cb-xdcr-lag', label: 'Changes left above 10,000 and rising', w: 3, group: 'Replication' },
        { id: 'cb-xdcr-errors', label: 'XDCR reports errors or paused status', w: 3, group: 'Replication' },
        { id: 'cb-remote-cluster-unreachable', label: 'Remote cluster unreachable from source', w: 2, group: 'Network' }
      ],
      checks: {
        couchbase: [
          {
            title: 'Replication tasks and changes left (REST tasks)', type: 'REST',
            code: "curl -s -u <admin>:<password> http://<node>:8091/pools/default/tasks | python -m json.tool | grep -E '\"type\"|\"changesLeft\"|\"status\"|\"errors\"'"
          },
          {
            title: 'Remote cluster references', type: 'Shell',
            code: "couchbase-cli xdcr-setup --list -c <node>:8091 -u <admin> -p <password>"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Check the remote cluster reachability and credentials from the source nodes', steps: [
          'Test the ports from a source node first. Most XDCR errors are network or credentials.'
        ] },
        { risk: 'Caution', title: 'Increase replication capacity or reduce source write burst', steps: [
          'Add XDCR workers or move batch writes off-peak. Check the remote cluster CPU and disk.'
        ] },
        { risk: 'DBA approval', title: 'Update the remote reference credentials and resume', steps: [
          'Store the new credentials in your secret manager. Do not paste them into tickets.'
        ] }
      ],
      escalate: 'Escalate before any failover to the remote cluster. Lagging replication means lost recent writes.'
    },

    {
      id: 'cb-kv-timeouts-durability',
      title: 'KV timeouts and durability errors on writes',
      engines: ['couchbase', 'capella'],
      category: 'Performance',
      severity: 'High',
      summary: 'Writes with a durability requirement time out or are refused because the cluster cannot currently satisfy the requested replication level. The application sees ambiguous outcomes and must decide whether to retry.',
      mechanism: 'Durable writes wait until the mutation reaches the number of replicas, or disk, that the durability level requires. If the bucket has fewer healthy replicas than the level needs, the SDK gets DurabilityImpossible without writing. If replicas are present but slow, the write may time out after the server has already applied it, which is an ambiguous timeout. Retries on ambiguous outcomes must be idempotent.',
      symptoms: [
        'Writes fail only with a durability level set',
        'Ambiguous timeouts on updates that appear applied',
        'Failures started after a node was removed or failed'
      ],
      errors: ['DurabilityImpossibleException', 'AmbiguousTimeoutException', 'DurableWriteInProgressException'],
      tags: ['durability', 'kv', 'timeout', 'ambiguous', 'replica', 'sync write', 'idempotent', 'sdk'],
      causes: [
        'Fewer healthy replicas than the durability level needs',
        'Replica node slow, swapping, or on a congested network',
        'Application retries non-idempotent writes after an ambiguous timeout'
      ],
      signals: [
        { id: 'cb-kv-timeout', label: 'KV timeouts reported by the SDK', w: 3, group: 'Errors' },
        { id: 'cb-durability-impossible', label: 'DurabilityImpossible errors', w: 3, group: 'Errors' },
        { id: 'cb-node-swap', label: 'Node swapping or memory pressure', w: 2, group: 'Resources' }
      ],
      checks: {
        couchbase: [
          {
            title: 'KV timing and operation counts per node', type: 'Shell',
            code: "cbstats <node>:11210 -u <admin> -p '<password>' -b <bucket> timings | head -n 60"
          },
          {
            title: 'Replica count and node health', type: 'REST',
            code: "curl -s -u <admin>:<password> http://<node>:8091/pools/default/buckets/<bucket> | python -m json.tool | grep -E 'replicaNumber|nodes'"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compare the durability level with the healthy replica count', steps: [
          'If healthy replicas are fewer than the level needs, lower the level temporarily or restore replicas.'
        ] },
        { risk: 'Caution', title: 'Make application retries idempotent before retrying ambiguous writes', steps: [
          'Use upsert with a version check or a unique operation ID. Do not blindly retry increments.'
        ] },
        { risk: 'DBA approval', title: 'Change the durability level for a bucket or workload', steps: [
          'Lowering durability reduces data safety for those writes. Record the decision and the risk.'
        ] }
      ],
      escalate: 'Escalate when ambiguous timeouts cause duplicate or missing business records.'
    },

    {
      id: 'capella-allowed-ip-tls',
      title: 'Capella: connection refused, blocked by allowed IP list, or TLS not configured',
      engines: ['capella'],
      category: 'Connectivity',
      severity: 'High',
      summary: 'The application cannot reach a Capella cluster. The usual causes are the client IP missing from the cluster allowed IP list, a connection string that does not use TLS, or a cluster certificate that the client does not trust.',
      mechanism: 'Capella clusters accept connections only from allowed IP addresses, and client connections use TLS. Connection strings use the couchbases scheme. The SDK needs the cluster certificate, or the public CA, to verify the server. A NAT gateway, a VPN exit, or a changed office IP silently blocks clients until the allowed list is updated.',
      symptoms: [
        'Works from one network but not from another',
        'Connection times out at first connect',
        'Failure started after a network or VPN change'
      ],
      errors: ['Unambiguous timeout / cannot connect (no route to the cluster)', 'TLS handshake or certificate verification failed'],
      tags: ['capella', 'allowed ip', 'tls', 'certificate', 'couchbases', 'nat', 'vpn', 'connection string'],
      causes: [
        'Client public IP not on the allowed list',
        'Connection string uses couchbase:// instead of couchbases://',
        'Cluster certificate not trusted by the client'
      ],
      signals: [
        { id: 'cb-capella-ip-blocked', label: 'Client IP not on the allowed list', w: 3, group: 'Network' },
        { id: 'cb-tls-required', label: 'Connection string or client not using TLS', w: 3, group: 'Configuration' },
        { id: 'cb-capella-wrong-port', label: 'Connecting to the wrong port', w: 2, group: 'Configuration' }
      ],
      checks: {
        capella: [
          {
            title: 'Reach the TLS KV port from the client (Windows)', type: 'PowerShell',
            code: "Test-NetConnection -ComputerName <cluster-host> -Port 11207\n# also check the management port used by your tools: 18091 (TLS)"
          },
          {
            title: 'Confirm your public egress IP to compare with the allowed list', type: 'Shell',
            code: "curl -s https://api.ipify.org"
          }
        ]
      },
      fixes: [
        { risk: 'Safe', title: 'Compare your egress IP with the cluster allowed IP list', steps: [
          'Remember NAT and VPN: the address the cluster sees may differ from your laptop address.'
        ] },
        { risk: 'Caution', title: 'Add the required address to the allowed IP list in the Capella UI', steps: [
          'Add the narrowest range that works. Remove entries when a project ends.'
        ] },
        { risk: 'Caution', title: 'Use the couchbases:// connection string and the cluster CA certificate', steps: [
          'Download the certificate from the Capella UI and configure the SDK to trust it.'
        ], code: "couchbases://<cluster-host>" },
        { risk: 'DBA approval', title: 'Rotate database access credentials after a suspected leak', steps: [
          'Rotate in Capella, update every service, and confirm old credentials are revoked.'
        ] }
      ],
      escalate: 'Escalate to the cloud team when the allowed list is managed by a central network policy.'
    }
  ]);
})(window.DBT);
