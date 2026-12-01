/* Evidence rules and samples for Couchbase Server and Capella. */
(function (DBT) {
  'use strict';

  const RESIDENT_FLOOR_PERCENT = 20;
  const DISK_QUEUE_LIMIT = 100000;
  const XDCR_CHANGES_LIMIT = 10000;

  DBT.addRules([
    {
      id: 'cb-resident-low',
      engines: ['couchbase'], title: 'Active resident ratio low', severity: 'High',
      implies: ['cb-low-resident-ratio'],
      test(u) {
        const ratio = u.num(u.kv().vb_active_resident_items_ratio);
        if (!(ratio < RESIDENT_FLOOR_PERCENT)) return null;
        return { detail: 'vb_active_resident_items_ratio is ' + ratio + '%. Reads of colder keys will hit disk.' };
      }
    },
    {
      id: 'cb-disk-queue',
      engines: ['couchbase'], title: 'Disk write queue large', severity: 'High',
      implies: ['cb-disk-write-queue-high'],
      test(u) {
        const queue = u.num(u.kv().ep_queue_size);
        if (!(queue > DISK_QUEUE_LIMIT)) return null;
        return { detail: 'ep_queue_size is ' + queue + '. Persistence is behind the write rate.' };
      }
    },
    {
      id: 'cb-rebalance-failed-text',
      engines: ['couchbase'], title: 'Rebalance reported stalled or failed', severity: 'Critical',
      implies: ['cb-rebalance-stalled'],
      test(u) {
        if (!u.has(/rebalance[^\n]*(stalled|failed)|Rebalance failed/i)) return null;
        return { detail: 'Output reports a rebalance that failed or stalled. Check node health before retrying.' };
      }
    },
    {
      id: 'cb-primary-scan-plan',
      engines: ['couchbase', 'capella'], title: 'Query plan uses PrimaryScan', severity: 'High',
      implies: ['cb-primary-index-scan'],
      test(u) {
        if (!u.has(/PrimaryScan/)) return null;
        return { detail: 'The plan scans every key in the bucket. An index on the filter fields is needed.' };
      }
    },
    {
      id: 'cb-xdcr-backlog',
      engines: ['couchbase', 'capella'], title: 'XDCR changes left above limit', severity: 'High',
      implies: ['cb-xdcr-lag'],
      test(u) {
        const json = u.json();
        if (!Array.isArray(json)) return null;
        const lagging = json.filter((task) => task.type === 'xdcr' && (task.changesLeft || 0) > XDCR_CHANGES_LIMIT);
        if (!lagging.length) return null;
        return { detail: lagging.length + ' XDCR task(s) above ' + XDCR_CHANGES_LIMIT + ' changes left.' };
      }
    },
    {
      id: 'cb-xdcr-error-text',
      engines: ['couchbase', 'capella'], title: 'XDCR reports an error', severity: 'High',
      implies: ['cb-xdcr-errors'],
      test(u) {
        if (!u.has(/XDCR[^\n]*(error|failed|paused)|Authentication failed for remote/i)) return null;
        return { detail: 'XDCR output contains an error or paused state. Check remote reference and credentials.' };
      }
    },
    {
      id: 'cb-durability-errors',
      engines: ['couchbase', 'capella'], title: 'Durability or ambiguous timeout errors', severity: 'High',
      implies: ['cb-kv-timeout'],
      test(u) {
        if (!u.has(/AmbiguousTimeout|DurabilityImpossible|DurableWriteInProgress/)) return null;
        return { detail: 'Durability or ambiguous timeout exceptions found. Check replica count and retry idempotency.' };
      }
    },
    {
      id: 'cb-durability-impossible',
      engines: ['couchbase', 'capella'], title: 'DurabilityImpossible raised', severity: 'Critical',
      implies: ['cb-durability-impossible'],
      test(u) {
        if (!u.has(/DurabilityImpossible/)) return null;
        return { detail: 'DurabilityImpossibleException: fewer healthy replicas than the requested level needs.' };
      }
    },
    {
      id: 'capella-ip-or-tls',
      engines: ['capella'], title: 'Capella access blocked or TLS failure', severity: 'High',
      implies: ['cb-capella-ip-blocked', 'cb-tls-required'],
      test(u) {
        if (!u.has(/not in the allowed|allowed IP|TLS handshake|certificate verification failed|no route to the cluster/i)) return null;
        return { detail: 'Output points to the allowed IP list or TLS configuration. Compare egress IP and connection string.' };
      }
    }
  ]);

  DBT.samples.push({
    engine: 'couchbase', label: 'cbstats excerpt with a low resident ratio',
    text: [
      'ep_mem_high_wat: 3221225472',
      'ep_queue_size: 482913',
      'vb_active_resident_items_ratio: 12',
      'mem_used: 3198765432'
    ].join('\n')
  });

  DBT.samples.push({
    engine: 'capella', label: 'Connection refused from a new office network',
    text: 'Connection error: Unambiguous timeout: cannot connect to cluster. TLS handshake failed: client IP is not in the allowed IP list for this cluster.'
  });
})(window.DBT);
