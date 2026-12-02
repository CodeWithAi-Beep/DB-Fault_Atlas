/*
 * DB Troubleshooter - knowledge base.
 * Each issue is plain data. To add an issue, copy an existing object and edit it.
 * Engines: sqlserver | oracle | postgres | mysql | all (all = applies to every engine)
 * Risk levels: "Safe" (read-only / reversible), "Caution" (changes config or data; test first),
 *              "DBA approval" (destructive or hard to undo; needs DBA lead sign-off)
 * Placeholders in <angle brackets> must be replaced by you.
 */

window.DB_ENGINES = {
  sqlserver: "SQL Server",
  oracle: "Oracle",
  postgres: "PostgreSQL",
  mysql: "MySQL / MariaDB"
};

window.DB_CATEGORIES = [
  "Connectivity",
  "Performance",
  "Locking & Blocking",
  "Storage & Space",
  "High Availability",
  "Backup & Recovery",
  "Security & Access",
  "Maintenance & Corruption"
];

window.DB_TRIAGE = [
  "Write down the exact error text, error number and the time it started.",
  "Ask: what changed? (deployment, patch, new data load, backup job, firewall or password change).",
  "Is it one user, one application, or everyone? One source usually means an app or login problem; everyone usually means the server or storage.",
  "Check the database is up and accepting connections (Connectivity issues).",
  "Check free disk space on data, log and backup drives. A full disk causes many odd failures.",
  "Check for blocking and long-running sessions (Locking and Performance issues).",
  "Read the database error log: SQL Server ERRORLOG, Oracle alert log, PostgreSQL server log, MySQL error log.",
  "Open the matching issue below. Run only the Safe checks and record the results before changing anything.",
  "If not resolved within your agreed time, or the issue is Critical, click 'Copy escalation summary' and send it to the DBA on call."
];

window.DB_SAFETY = [
  "Start with the read-only checks. They do not change data.",
  "Never kill sessions, shrink files, delete logs or remove files on production without DBA approval.",
  "Take a backup before any change to schema, data or configuration.",
  "Test any fix in a non-production environment first.",
  "Record every change: who, when, what, and the result.",
  "Use a maintenance window for restarts, index rebuilds, CHECKDB and large VACUUM or purge jobs.",
  "Replace placeholders such as <db> with real names. Do not paste passwords into tickets or chat."
];

window.DB_ISSUES = [

  /* ------------------------------------------------------------------ CONNECTIVITY */
  {
    id: "conn-timeout",
    title: "Application cannot connect (timeout or connection refused)",
    engines: ["all"],
    category: "Connectivity",
    severity: "High",
    summary: "The application or user cannot reach the database server at all. The database may be down, a firewall or network may block the port, or the host, port or service name is wrong.",
    symptoms: [
      "Login screen or app hangs, then shows 'timeout expired'",
      "Connection refused or 'could not connect to server'",
      "Works from one machine or network but not from another",
      "Started right after a restart, patch, failover or firewall change"
    ],
    errors: [
      "SQL Server: Error 53, Error 40, Error 10060 (network-related)",
      "Oracle: ORA-12541 (no listener), ORA-12170 (TNS timeout), ORA-12514 (service not known)",
      "PostgreSQL: could not connect to server: Connection refused / timeout expired",
      "MySQL: Can't connect to MySQL server (111), (110) or (10060)"
    ],
    tags: ["network", "port", "listener", "down", "firewall", "timeout", "refused", "dns", "host"],
    causes: [
      "Database service or listener stopped or crashed",
      "Firewall, security group or routing change blocked the port",
      "Wrong host, port, instance or service name in the connection string",
      "DNS or failover change: the name still points at the old server",
      "Server hung or out of memory, so it stops accepting connections"
    ],
    checks: {
      os: [
        { title: "Is the database port reachable from the app server? (Windows)", type: "PowerShell",
          code: "Test-NetConnection -ComputerName <db-host> -Port <port>\n# Default ports: SQL Server 1433, Oracle 1521, PostgreSQL 5432, MySQL 3306" },
        { title: "Is the PostgreSQL or MySQL server answering?", type: "Shell",
          code: "pg_isready -h <db-host> -p 5432\nmysqladmin -h <db-host> -P 3306 -u <user> -p ping" },
        { title: "Does the host name resolve?", type: "Shell", code: "nslookup <db-host>" }
      ],
      sqlserver: [
        { title: "Is the SQL Server service running? (run on the DB server)", type: "SQL",
          code: "SELECT servicename, status_desc, startup_type_desc, last_startup_time\nFROM sys.dm_server_services;" },
        { title: "Which address and port is it listening on?", type: "SQL",
          code: "SELECT DISTINCT local_net_address, local_tcp_port\nFROM sys.dm_exec_connections\nWHERE local_tcp_port IS NOT NULL;" }
      ],
      oracle: [
        { title: "Is the listener up and the service registered?", type: "Shell",
          code: "lsnrctl status\ntnsping <SERVICE_NAME>" },
        { title: "Instance status (run as a DBA user)", type: "SQL",
          code: "SELECT instance_name, status, host_name FROM v$instance;" }
      ],
      postgres: [
        { title: "Listening address and port", type: "SQL",
          code: "SHOW listen_addresses;\nSHOW port;" },
        { title: "Which clients are allowed (pg_hba.conf rules)", type: "SQL",
          code: "SELECT line_number, type, database, user_name, address, auth_method\nFROM pg_hba_file_rules;" }
      ],
      mysql: [
        { title: "Port, bind address and networking", type: "SQL",
          code: "SHOW VARIABLES WHERE Variable_name IN ('port', 'bind_address', 'skip_networking');" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Verify the connection string",
        steps: [
          "Check host, port, instance name (SQL Server: SERVER\\INSTANCE), Oracle service name and database name.",
          "Try the same settings from a client tool (SSMS or sqlcmd, psql, mysql client, SQL Developer).",
          "Confirm the name resolves to the expected server."
        ] },
      { risk: "Caution", title: "Restart the database service (only if stopped or hung)",
        steps: [
          "Read the error log first to learn why it stopped.",
          "Check for active sessions and open transactions that a restart would roll back.",
          "Announce the outage and restart in a maintenance window if possible."
        ] },
      { risk: "DBA approval", title: "Open the firewall port or repair the listener",
        steps: [
          "Ask the network or security team to allow the port from the application subnet.",
          "Oracle: correct listener.ora or tnsnames.ora, then run lsnrctl reload."
        ] }
    ],
    escalate: "Escalate immediately if production users are affected. Include the exact error, the time of the first failure, whether the port test passes, and any change made recently."
  },

  {
    id: "conn-too-many",
    title: "Too many connections",
    engines: ["all"],
    category: "Connectivity",
    severity: "Critical",
    summary: "The database has reached its connection or session limit, so new logins are refused while existing users may still work. Usually caused by connection leaks in the application, idle sessions that never time out, or a sudden traffic spike.",
    symptoms: [
      "New users are refused, but already-connected users work",
      "Happens at peak hours or right after a deployment",
      "Many sessions are sleeping or idle"
    ],
    errors: [
      "MySQL: ERROR 1040 (Too many connections)",
      "Oracle: ORA-00018 (maximum number of sessions exceeded), ORA-00020 (maximum number of processes exceeded)",
      "PostgreSQL: FATAL: sorry, too many clients already (SQLSTATE 53300)",
      "SQL Server (Azure SQL or resource limits): Error 10928 / 10929"
    ],
    tags: ["sessions", "pool", "leak", "max_connections", "processes", "idle", "limit"],
    causes: [
      "Application connection leak (connections opened but never closed)",
      "Connection pool sized too large across many app servers",
      "Idle sessions never time out",
      "Traffic spike or batch job running in parallel",
      "Limit set too low for the current workload"
    ],
    checks: {
      sqlserver: [
        { title: "Sessions grouped by login, host and program", type: "SQL",
          code: "SELECT login_name, host_name, program_name, status, COUNT(*) AS sessions\nFROM sys.dm_exec_sessions\nWHERE is_user_process = 1\nGROUP BY login_name, host_name, program_name, status\nORDER BY sessions DESC;" }
      ],
      oracle: [
        { title: "Sessions by user, machine and status", type: "SQL",
          code: "SELECT username, machine, program, status, COUNT(*) AS sessions\nFROM v$session\nWHERE username IS NOT NULL\nGROUP BY username, machine, program, status\nORDER BY sessions DESC;" },
        { title: "Current limits", type: "SQL",
          code: "SELECT name, value FROM v$parameter WHERE name IN ('sessions', 'processes');" }
      ],
      postgres: [
        { title: "Connections by state", type: "SQL",
          code: "SELECT state, COUNT(*) FROM pg_stat_activity GROUP BY state ORDER BY 2 DESC;" },
        { title: "Connections by user, application and client", type: "SQL",
          code: "SELECT usename, application_name, client_addr, COUNT(*)\nFROM pg_stat_activity\nGROUP BY usename, application_name, client_addr\nORDER BY 4 DESC;" },
        { title: "Current limit", type: "SQL", code: "SHOW max_connections;" }
      ],
      mysql: [
        { title: "Connections by user, host and command", type: "SQL",
          code: "SELECT user, host, command, COUNT(*) AS conns\nFROM information_schema.processlist\nGROUP BY user, host, command\nORDER BY conns DESC;" },
        { title: "Limit and high-water mark", type: "SQL",
          code: "SHOW VARIABLES LIKE 'max_connections';\nSHOW GLOBAL STATUS LIKE 'Threads_connected';\nSHOW GLOBAL STATUS LIKE 'Max_used_connections';" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Find the source",
        steps: [
          "Run the connection check for your database and note which application or host holds most sessions.",
          "Check whether the count keeps climbing (leak) or only peaks at busy times (load)."
        ] },
      { risk: "Caution", title: "Fix the application connection pool (most common real fix)",
        steps: [
          "Ask the developers to make sure connections are closed or returned to the pool (using blocks, finally, or dispose patterns).",
          "Set a sensible maximum pool size and an idle timeout.",
          "Redeploy and watch the session count for a day."
        ] },
      { risk: "DBA approval", title: "Terminate idle sessions",
        steps: [
          "Only after confirming the sessions hold no open transactions and their owners agree.",
          "PostgreSQL example, idle more than 30 minutes in one database:",
          "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state = 'idle' AND state_change < now() - interval '30 minutes' AND datname = '<db>';"
        ] },
      { risk: "Caution", title: "Raise the limit only as a last resort",
        steps: [
          "Every connection uses memory. Check RAM headroom before raising the limit.",
          "PostgreSQL and Oracle limits need a restart to change."
        ] }
    ],
    escalate: "Escalate if the count keeps rising after pool fixes (suspected leak in a critical application), or if the database refuses all users."
  },

  {
    id: "conn-tls",
    title: "Connection fails after a certificate or encryption change",
    engines: ["all"],
    category: "Connectivity",
    severity: "Medium",
    summary: "Clients fail with SSL or TLS errors after a certificate renewal, driver upgrade or new encryption setting. Typical causes are an expired certificate, a missing intermediate certificate, a name mismatch, or a client that does not trust the issuing authority.",
    symptoms: [
      "Error mentions certificate, SSL, TLS, handshake or trust chain",
      "Started on or after a certificate expiry date, or after a driver or OS update",
      "Only some clients fail (older drivers or different trust stores)"
    ],
    errors: [
      "SQL Server: 'A connection was successfully established with the server, but then an error occurred during the pre-login handshake'",
      "SQL Server: 'The certificate chain was issued by an authority that is not trusted'",
      "Oracle: ORA-28860 (fatal SSL error), ORA-28040",
      "PostgreSQL: SSL error: certificate verify failed / server does not support SSL",
      "MySQL: SSL connection error / self-signed certificate in certificate chain"
    ],
    tags: ["ssl", "tls", "certificate", "cert", "handshake", "expired", "trust", "encrypt"],
    causes: [
      "Certificate expired or close to expiry",
      "Intermediate certificate missing from the server chain",
      "Certificate name does not match the host name clients use",
      "Old client driver does not support the current TLS version",
      "Client does not trust the issuing authority"
    ],
    checks: {
      os: [
        { title: "Certificate expiry on the DB server (Windows)", type: "PowerShell",
          code: "Get-ChildItem Cert:\\LocalMachine\\My | Select-Object Subject, NotAfter, Thumbprint" }
      ],
      sqlserver: [
        { title: "Is this connection encrypted, and how?", type: "SQL",
          code: "SELECT session_id, encrypt_option, protocol_type, auth_scheme\nFROM sys.dm_exec_connections\nWHERE session_id = @@SPID;" }
      ],
      oracle: [
        { title: "Encryption status of your session", type: "SQL",
          code: "SELECT network_service_banner\nFROM v$session_connect_info\nWHERE sid = SYS_CONTEXT('USERENV', 'SID');" }
      ],
      postgres: [
        { title: "Is SSL enabled, and what does this session use?", type: "SQL",
          code: "SHOW ssl;\nSELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid();" }
      ],
      mysql: [
        { title: "SSL status", type: "SQL",
          code: "SHOW VARIABLES LIKE 'have_ssl';\nSHOW STATUS LIKE 'Ssl_cipher';" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Confirm expiry, name and trust chain",
        steps: [
          "Check the certificate's expiry date and that the full chain is installed on the server.",
          "Confirm the certificate name matches the host name clients use."
        ] },
      { risk: "Caution", title: "Install the renewed certificate and reload the service",
        steps: [
          "SQL Server: install in the store the instance uses, then select it in SQL Server Configuration Manager and restart.",
          "PostgreSQL: update server.crt and server.key, then reload the configuration."
        ] },
      { risk: "Caution", title: "Fix the client trust store or driver",
        steps: [
          "Import the issuing authority into the client trust store, or upgrade the driver.",
          "Do not disable certificate verification in production to get around this. It hides the problem and weakens security."
        ] }
    ],
    escalate: "Escalate to the PKI or security team if a certificate must be reissued."
  },

  /* ------------------------------------------------------------------ SECURITY */
  {
    id: "sec-login",
    title: "Login failed, account locked or password expired",
    engines: ["all"],
    category: "Security & Access",
    severity: "High",
    summary: "A login is rejected. Causes include a wrong or rotated password, a locked or expired account, a disabled login, an authentication rule that does not allow the client, or a Windows Kerberos problem.",
    symptoms: [
      "'Login failed' or 'invalid username/password' for an account that worked before",
      "Only one user or one application is affected",
      "Happens after a password policy change or a password rotation"
    ],
    errors: [
      "SQL Server: Error 18456 (Login failed). State 5 means no such user; state 8 means wrong password",
      "Oracle: ORA-01017 (invalid username/password), ORA-28000 (account locked), ORA-28001 (password expired)",
      "PostgreSQL: FATAL: password authentication failed for user; FATAL: no pg_hba.conf entry",
      "MySQL: ERROR 1045 (28000) Access denied; ERROR 3118 (account locked); ERROR 1862 (password expired)"
    ],
    tags: ["login", "password", "locked", "expired", "18456", "1045", "ora-01017", "access denied", "auth"],
    causes: [
      "Application still uses the old password after rotation",
      "Account locked after too many failed attempts",
      "Password expired under policy",
      "Login disabled or deleted",
      "Client address not allowed by authentication rules",
      "Kerberos or SPN problem for Windows authentication"
    ],
    checks: {
      sqlserver: [
        { title: "Read the login failure reason from the error log", type: "SQL",
          code: "EXEC xp_readerrorlog 0, 1, N'Login failed';" },
        { title: "Is the login enabled?", type: "SQL",
          code: "SELECT name, is_disabled, type_desc, modify_date\nFROM sys.server_principals\nWHERE name = N'<login>';" }
      ],
      oracle: [
        { title: "Account status and expiry", type: "SQL",
          code: "SELECT username, account_status, lock_date, expiry_date\nFROM dba_users\nWHERE username = UPPER('<user>');" }
      ],
      postgres: [
        { title: "Role exists and can log in", type: "SQL",
          code: "SELECT rolname, rolcanlogin, rolvaliduntil\nFROM pg_roles\nWHERE rolname = '<user>';" },
        { title: "Authentication rules", type: "SQL", code: "SELECT * FROM pg_hba_file_rules;" }
      ],
      mysql: [
        { title: "Lock and expiry state", type: "SQL",
          code: "SELECT user, host, account_locked, password_expired\nFROM mysql.user\nWHERE user = '<user>';" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Verify the credentials and where they are stored",
        steps: [
          "Test the same account from a client tool on the same host.",
          "Check whether the password was rotated in a secret store or config file, and whether every service got the new value."
        ] },
      { risk: "Caution", title: "Unlock or reset the account (per engine)",
        steps: [
          "Get approval for the reset. Store the new password in your secret manager, not in tickets or chat.",
          "Oracle: ALTER USER <user> ACCOUNT UNLOCK;  then  ALTER USER <user> IDENTIFIED BY \"<new_password>\";",
          "SQL Server: ALTER LOGIN [<login>] WITH PASSWORD = N'<new_password>' UNLOCK;  and  ALTER LOGIN [<login>] ENABLE;",
          "MySQL: ALTER USER '<user>'@'<host>' ACCOUNT UNLOCK;",
          "PostgreSQL: add the client network to pg_hba.conf, then run SELECT pg_reload_conf();"
        ] },
      { risk: "DBA approval", title: "Fix Windows (Kerberos) login failures",
        steps: [
          "If Windows authentication fails only from some machines, check the Service Principal Names for the SQL service account: setspn -L <service-account>.",
          "Do not switch to SQL authentication to bypass this without security approval."
        ] }
    ],
    escalate: "Escalate to the security team if many accounts fail at once. That can mean a brute-force attack or an authentication service outage."
  },

  {
    id: "sec-permission",
    title: "Permission denied, or orphaned user after restore or migration",
    engines: ["all"],
    category: "Security & Access",
    severity: "Medium",
    summary: "The user can log in but cannot read, write or run something. The privilege was never granted or was revoked, or (SQL Server) the database user is orphaned because the database was restored to a different server.",
    symptoms: [
      "'SELECT permission was denied' or 'insufficient privileges'",
      "Works in one database but not after a restore or migration",
      "Login works but database access fails"
    ],
    errors: [
      "SQL Server: Error 229 (permission denied on object), Error 15247 (user does not have permission)",
      "Oracle: ORA-01031 (insufficient privileges); ORA-00942 can also be a missing grant",
      "PostgreSQL: ERROR: permission denied for table <name>",
      "MySQL: ERROR 1142 (SELECT command denied), ERROR 1044 (Access denied for user to database)"
    ],
    tags: ["permission", "privilege", "grant", "denied", "orphaned", "orphan", "229", "1142", "ora-01031"],
    causes: [
      "Privilege never granted, or granted to the wrong role",
      "Object was dropped and recreated, which lost its grants",
      "Database restored or migrated to a new server, leaving orphaned users (SQL Server)",
      "Default schema or ownership changed"
    ],
    checks: {
      sqlserver: [
        { title: "Permissions held by a database user", type: "SQL",
          code: "SELECT pr.name AS principal, pe.permission_name, pe.state_desc, OBJECT_NAME(pe.major_id) AS object_name\nFROM sys.database_permissions pe\nJOIN sys.database_principals pr ON pe.grantee_principal_id = pr.principal_id\nWHERE pr.name = N'<user>';" },
        { title: "Orphaned database users (run inside the affected database)", type: "SQL",
          code: "SELECT dp.name AS db_user, dp.sid\nFROM sys.database_principals dp\nLEFT JOIN sys.server_principals sp ON dp.sid = sp.sid\nWHERE dp.type IN ('S', 'U', 'G') AND sp.sid IS NULL\n  AND dp.name NOT IN ('dbo', 'guest', 'INFORMATION_SCHEMA', 'sys');" }
      ],
      oracle: [
        { title: "System and object privileges for a user", type: "SQL",
          code: "SELECT * FROM dba_sys_privs WHERE grantee = UPPER('<user>');\nSELECT * FROM dba_tab_privs WHERE grantee = UPPER('<user>');" }
      ],
      postgres: [
        { title: "Table privileges for a role", type: "SQL",
          code: "SELECT table_schema, table_name, privilege_type\nFROM information_schema.role_table_grants\nWHERE grantee = '<user>';" }
      ],
      mysql: [
        { title: "Grants for an account", type: "SQL", code: "SHOW GRANTS FOR '<user>'@'<host>';" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Confirm the object and the exact permission needed",
        steps: [
          "Ask what the user is trying to do and on which object.",
          "Compare with a working user in the same role to see the difference."
        ] },
      { risk: "Caution", title: "Grant the minimum permission needed",
        steps: [
          "Prefer roles or groups over individual grants.",
          "Get written approval. Give read-only access unless writing is required.",
          "SQL Server example: GRANT SELECT ON OBJECT::dbo.<table> TO [<user>];"
        ] },
      { risk: "DBA approval", title: "Fix an orphaned user",
        steps: [
          "Map the database user to the existing login: ALTER USER [<user>] WITH LOGIN = [<login>];",
          "Review the result before running any older auto-fix procedure."
        ] }
    ],
    escalate: "Escalate for privileged roles (sysadmin, db_owner, DBA, SYS, superuser, root). These need security approval."
  },

  /* ------------------------------------------------------------------ PERFORMANCE */
  {
    id: "perf-slow",
    title: "Queries are slow or CPU is high",
    engines: ["all"],
    category: "Performance",
    severity: "High",
    summary: "Queries take much longer than normal, or CPU stays high. A few expensive statements are usually responsible. Find them first, then fix the statement, the indexing or the statistics rather than the server.",
    symptoms: [
      "Pages or reports take much longer than before",
      "CPU at or near 100% on the database server",
      "Started after data growth, a new feature or a deployment"
    ],
    errors: [
      "Application: 'Execution Timeout Expired' or 'canceling statement due to statement timeout' (PostgreSQL)",
      "MySQL: ERROR 1969 (maximum statement execution time exceeded)"
    ],
    tags: ["slow", "cpu", "performance", "timeout", "query", "top sql", "hung", "high cpu"],
    causes: [
      "Missing or unused indexes causing full scans",
      "Outdated statistics leading to a poor plan",
      "Data volume grew beyond what the query was designed for",
      "Application N+1 query patterns or unbounded result sets",
      "Not enough memory, so data is re-read from disk",
      "Batch or report job competing for resources"
    ],
    checks: {
      sqlserver: [
        { title: "Top 10 queries by total CPU", type: "SQL",
          code: "SELECT TOP 10\n  qs.total_worker_time / 1000 AS total_cpu_ms,\n  qs.execution_count,\n  qs.total_worker_time / NULLIF(qs.execution_count, 0) / 1000 AS avg_cpu_ms,\n  SUBSTRING(st.text, 1, 300) AS query_text\nFROM sys.dm_exec_query_stats qs\nCROSS APPLY sys.dm_exec_sql_text(qs.sql_handle) st\nORDER BY qs.total_worker_time DESC;" },
        { title: "Requests running right now", type: "SQL",
          code: "SELECT r.session_id, r.status, r.cpu_time, r.total_elapsed_time, r.wait_type,\n  SUBSTRING(t.text, 1, 300) AS query_text\nFROM sys.dm_exec_requests r\nCROSS APPLY sys.dm_exec_sql_text(r.sql_handle) t\nWHERE r.session_id <> @@SPID\nORDER BY r.cpu_time DESC;" }
      ],
      oracle: [
        { title: "Top SQL by elapsed time", type: "SQL",
          code: "SELECT sql_id, executions,\n  ROUND(elapsed_time / 1e6, 1) AS elapsed_sec,\n  ROUND(cpu_time / 1e6, 1) AS cpu_sec,\n  SUBSTR(sql_text, 1, 200) AS sql_text\nFROM v$sql\nORDER BY elapsed_time DESC\nFETCH FIRST 10 ROWS ONLY;" }
      ],
      postgres: [
        { title: "Top queries (requires pg_stat_statements)", type: "SQL",
          code: "SELECT calls, ROUND(total_exec_time) AS total_ms, ROUND(mean_exec_time) AS mean_ms,\n  LEFT(query, 200) AS query\nFROM pg_stat_statements\nORDER BY total_exec_time DESC\nLIMIT 10;" },
        { title: "Statements running longer than 1 minute", type: "SQL",
          code: "SELECT pid, now() - query_start AS runtime, state, LEFT(query, 200) AS query\nFROM pg_stat_activity\nWHERE state <> 'idle' AND now() - query_start > interval '1 minute'\nORDER BY runtime DESC;" }
      ],
      mysql: [
        { title: "Top statements by total time (performance_schema)", type: "SQL",
          code: "SELECT DIGEST_TEXT, COUNT_STAR AS executions, ROUND(AVG_TIMER_WAIT / 1e9) AS avg_ms\nFROM performance_schema.events_statements_summary_by_digest\nORDER BY SUM_TIMER_WAIT DESC\nLIMIT 10;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Get the execution plan for the slow statement",
        steps: [
          "Capture the exact statement with real parameter values from the checks above.",
          "SQL Server: enable Actual Execution Plan in SSMS. Oracle: DBMS_XPLAN.DISPLAY_CURSOR('<sql_id>'). MySQL 8.0.18+: EXPLAIN ANALYZE.",
          "PostgreSQL: EXPLAIN (ANALYZE, BUFFERS) really runs the statement. For INSERT, UPDATE or DELETE, wrap it in BEGIN ... ROLLBACK."
        ] },
      { risk: "Caution", title: "Add or adjust an index",
        steps: [
          "Test in non-production with realistic data volume first.",
          "Create indexes online or concurrently where supported (PostgreSQL: CREATE INDEX CONCURRENTLY).",
          "Compare the plan and CPU before and after."
        ] },
      { risk: "Caution", title: "Update statistics (see Stale statistics issue)",
        steps: ["Often the quickest win when data changed a lot."] },
      { risk: "Caution", title: "Rewrite the query (developer task)",
        steps: [
          "Avoid SELECT *, functions on indexed columns in WHERE, implicit type conversions, and unbounded results without paging.",
          "Fix N+1 patterns where the application runs one query per row."
        ] },
      { risk: "DBA approval", title: "Cancel a runaway query",
        steps: [
          "Confirm the query is not a critical job (for example month-end close) and that rollback is acceptable.",
          "Softer first: PostgreSQL SELECT pg_cancel_backend(<pid>);  MySQL KILL QUERY <id>;",
          "Stronger: SQL Server KILL <session_id>;  Oracle ALTER SYSTEM KILL SESSION '<sid>,<serial#>' IMMEDIATE;"
        ] }
    ],
    escalate: "Escalate if one query suddenly changed plan after a deployment, or if CPU stays high with no clear top query (possible host, VM or memory issue)."
  },

  {
    id: "perf-index",
    title: "Missing or unused indexes",
    engines: ["all"],
    category: "Performance",
    severity: "Medium",
    summary: "Some large tables are scanned end to end because a useful index is missing. Other indexes are never used but still slow down writes and use space.",
    symptoms: [
      "Filtered queries on a large table are slow",
      "Inserts and updates are slower than expected",
      "Database files grow faster than the data does"
    ],
    errors: [],
    tags: ["index", "missing index", "unused index", "scan", "fragmentation", "rebuild", "reorganize"],
    causes: [
      "No index on frequently filtered or joined columns",
      "Index with the wrong column order",
      "Old indexes kept after queries changed",
      "Fragmentation after heavy updates"
    ],
    checks: {
      sqlserver: [
        { title: "Missing index suggestions, ranked by estimated impact", type: "SQL",
          code: "SELECT TOP 20\n  DB_NAME(mid.database_id) AS db, mid.statement AS table_name,\n  mid.equality_columns, mid.inequality_columns, mid.included_columns,\n  gs.user_seeks, gs.avg_user_impact\nFROM sys.dm_db_missing_index_details mid\nJOIN sys.dm_db_missing_index_groups mig ON mid.index_handle = mig.index_handle\nJOIN sys.dm_db_missing_index_group_stats gs ON mig.index_group_handle = gs.group_handle\nORDER BY gs.avg_user_impact * gs.user_seeks DESC;" },
        { title: "Indexes with no reads since last restart (review, do not drop blindly)", type: "SQL",
          code: "SELECT OBJECT_NAME(i.object_id) AS table_name, i.name AS index_name,\n  s.user_seeks, s.user_scans, s.user_lookups, s.user_updates\nFROM sys.indexes i\nLEFT JOIN sys.dm_db_index_usage_stats s\n  ON s.object_id = i.object_id AND s.index_id = i.index_id AND s.database_id = DB_ID()\nWHERE i.type_desc = 'NONCLUSTERED' AND OBJECTPROPERTY(i.object_id, 'IsUserTable') = 1\n  AND ISNULL(s.user_seeks, 0) + ISNULL(s.user_scans, 0) + ISNULL(s.user_lookups, 0) = 0;" }
      ],
      oracle: [
        { title: "Unusable indexes", type: "SQL",
          code: "SELECT owner, index_name, table_name, status\nFROM dba_indexes\nWHERE status = 'UNUSABLE';" }
      ],
      postgres: [
        { title: "Large tables read mostly by sequential scan", type: "SQL",
          code: "SELECT relname, seq_scan, idx_scan, n_live_tup\nFROM pg_stat_user_tables\nWHERE seq_scan > 1000 AND n_live_tup > 10000\nORDER BY seq_scan DESC\nLIMIT 10;" },
        { title: "Unused non-unique indexes", type: "SQL",
          code: "SELECT s.relname, s.indexrelname, s.idx_scan,\n  pg_size_pretty(pg_relation_size(s.indexrelid)) AS index_size\nFROM pg_stat_user_indexes s\nJOIN pg_index i ON i.indexrelid = s.indexrelid\nWHERE s.idx_scan = 0 AND NOT i.indisunique\nORDER BY pg_relation_size(s.indexrelid) DESC;" }
      ],
      mysql: [
        { title: "Unused indexes (sys schema)", type: "SQL", code: "SELECT * FROM sys.schema_unused_indexes;" },
        { title: "Redundant indexes (sys schema)", type: "SQL", code: "SELECT * FROM sys.schema_redundant_indexes;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Collect evidence over a full business cycle",
        steps: [
          "Look at usage across at least one month-end or weekly peak before deciding.",
          "Usage counters reset on restart (SQL Server, PostgreSQL stats), so do not rely on a short window."
        ] },
      { risk: "Caution", title: "Create a suggested index (test first)",
        steps: [
          "Merge overlapping suggestions into one index. Do not create every suggestion.",
          "Test in non-production, then create in production in a maintenance window or with online options."
        ] },
      { risk: "Caution", title: "Reorganize or rebuild fragmented indexes (SQL Server)",
        steps: ["Reorganize for light fragmentation; rebuild for heavy. Run off-peak."],
        code: "ALTER INDEX ALL ON dbo.<table> REORGANIZE;   -- light\nALTER INDEX ALL ON dbo.<table> REBUILD;      -- heavy" },
      { risk: "DBA approval", title: "Drop an unused or redundant index",
        steps: [
          "Script the definition first so it can be recreated.",
          "Drop only after monitoring confirms no regression across a full cycle."
        ] }
    ],
    escalate: "Schedule index changes on very large or replicated tables with the DBA. They can take long and affect replication."
  },

  {
    id: "perf-stats",
    title: "Bad execution plan after data changed (stale statistics)",
    engines: ["all"],
    category: "Performance",
    severity: "Medium",
    summary: "The optimizer picks a poor plan because its statistics no longer describe the data, for example after a large load or purge. The same query was fast yesterday and is slow today.",
    symptoms: [
      "Query became slow right after a big data load, delete or purge",
      "Plan row estimates are far from actual row counts",
      "Automatic statistics maintenance is disabled or failing"
    ],
    errors: [],
    tags: ["statistics", "stats", "plan", "analyze", "gather stats", "update statistics", "estimate"],
    causes: [
      "Large bulk load or delete changed the data distribution",
      "Automatic statistics update disabled or its threshold too high",
      "Sample too small for skewed data"
    ],
    checks: {
      sqlserver: [
        { title: "When were statistics last updated for a table?", type: "SQL",
          code: "SELECT s.name AS stats_name, STATS_DATE(s.object_id, s.stats_id) AS last_updated\nFROM sys.stats s\nWHERE s.object_id = OBJECT_ID('dbo.<table>');" }
      ],
      oracle: [
        { title: "Tables with stale statistics", type: "SQL",
          code: "SELECT owner, table_name, last_analyzed, stale_stats\nFROM dba_tab_statistics\nWHERE stale_stats = 'YES' AND owner NOT IN ('SYS', 'SYSTEM');" }
      ],
      postgres: [
        { title: "Rows changed since last analyze", type: "SQL",
          code: "SELECT relname, n_mod_since_analyze, last_analyze, last_autoanalyze\nFROM pg_stat_user_tables\nORDER BY n_mod_since_analyze DESC\nLIMIT 10;" }
      ],
      mysql: [
        { title: "InnoDB statistics last update", type: "SQL",
          code: "SELECT table_name, n_rows, last_update\nFROM mysql.innodb_table_stats\nWHERE database_name = DATABASE();" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Compare estimated and actual rows in the plan",
        steps: ["Large differences confirm stale statistics as the cause."] },
      { risk: "Caution", title: "Update statistics for the affected table",
        steps: ["Run off-peak on the table only. Re-test the slow query after."],
        code: "-- SQL Server\nUPDATE STATISTICS dbo.<table> WITH FULLSCAN;\n-- Oracle\nEXEC DBMS_STATS.GATHER_TABLE_STATS('<OWNER>', '<TABLE>');\n-- PostgreSQL\nANALYZE <table>;\n-- MySQL\nANALYZE TABLE <table>;" }
    ],
    escalate: "If the plan stays bad after statistics are updated, the DBA should review plan forcing or an application change."
  },

  {
    id: "perf-sniff",
    title: "Same query is sometimes fast and sometimes very slow (parameter sniffing)",
    engines: ["sqlserver"],
    category: "Performance",
    severity: "Medium",
    summary: "SQL Server builds a plan for the first parameter values it sees and reuses it. If those values are unusual (for example a customer with millions of rows), the cached plan is slow for everyone else. Clearing the cache or restarting 'fixes' it until the next unusual value.",
    symptoms: [
      "Stored procedure is fast for some inputs and very slow for others",
      "Problem goes away after a restart, failover or cache clear",
      "Started after a restart or failover"
    ],
    errors: [],
    tags: ["sniffing", "parameter", "stored procedure", "plan cache", "query store", "recompile"],
    causes: [
      "Parameter values vary widely in data distribution",
      "Plan cache cleared, so the first call decides the plan",
      "Local variables or OPTIMIZE FOR hints used incorrectly"
    ],
    checks: {
      sqlserver: [
        { title: "Procedures with the highest average reads", type: "SQL",
          code: "SELECT TOP 10 OBJECT_NAME(ps.object_id) AS proc_name, ps.execution_count,\n  ps.total_logical_reads / NULLIF(ps.execution_count, 0) AS avg_reads,\n  ps.last_execution_time\nFROM sys.dm_exec_procedure_stats ps\nORDER BY avg_reads DESC;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Confirm it is parameter sniffing",
        steps: ["Run the procedure with a fast and a slow parameter value and compare the actual plans. Different plans confirm it."] },
      { risk: "Caution", title: "Add OPTION (RECOMPILE) to the problem statement",
        steps: ["Costs CPU on every run, so use it for infrequent or highly variable statements."],
        code: "SELECT ... FROM ... WHERE ... OPTION (RECOMPILE);" },
      { risk: "Caution", title: "Force a known good plan with Query Store",
        steps: ["Find the query in the Query Store reports, compare plans, then force the better one."],
        code: "EXEC sys.sp_query_store_force_plan @query_id = <query_id>, @plan_id = <plan_id>;" },
      { risk: "DBA approval", title: "Clear only the one bad cached plan (not the whole cache)",
        steps: ["Get the plan_handle from sys.dm_exec_query_stats for the bad statement first."],
        code: "DBCC FREEPROCCACHE (<plan_handle>);" }
    ],
    escalate: "Escalate if the behavior started after an upgrade or a compatibility level change. The DBA should review the change."
  },

  {
    id: "perf-memory",
    title: "Memory pressure (too little memory for the cache, or OS paging)",
    engines: ["all"],
    category: "Performance",
    severity: "High",
    summary: "The database has too little memory for its cache, so it reads from disk far more than normal, or the operating system is paging. Everything gets slower and disk reads rise.",
    symptoms: [
      "Slowdown with high disk reads",
      "Server memory nearly full, or paging",
      "Out-of-memory messages in logs"
    ],
    errors: [
      "SQL Server: Error 701 (insufficient system memory), Error 17890 (memory paged out)",
      "Oracle: ORA-04031 (unable to allocate shared memory)",
      "PostgreSQL: ERROR 53200 (out of memory)",
      "MySQL: Out of memory (errno 12)"
    ],
    tags: ["memory", "ram", "paging", "out of memory", "701", "ora-04031", "buffer pool", "sga", "shared_buffers"],
    causes: [
      "No memory limit set on a shared server, so the database competes with other programs",
      "Too many connections, each using work memory",
      "Large queries doing big sorts or hash joins",
      "Other applications, backups or antivirus on the same host"
    ],
    checks: {
      os: [
        { title: "Top memory consumers on the DB server (Windows)", type: "PowerShell",
          code: "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 10 Name, @{n='MB';e={[int]($_.WorkingSet64/1MB)}}" }
      ],
      sqlserver: [
        { title: "SQL Server process and system memory", type: "SQL",
          code: "SELECT physical_memory_in_use_kb / 1024 AS sql_mem_mb,\n  process_physical_memory_low, process_virtual_memory_low\nFROM sys.dm_os_process_memory;\n\nSELECT total_physical_memory_kb / 1024 AS total_mb,\n  available_physical_memory_kb / 1024 AS avail_mb, system_memory_state_desc\nFROM sys.dm_os_sys_memory;" }
      ],
      oracle: [
        { title: "SGA components and sizes", type: "SQL",
          code: "SELECT component, ROUND(current_size / 1024 / 1024) AS size_mb\nFROM v$sga_dynamic_components\nWHERE current_size > 0;" }
      ],
      postgres: [
        { title: "Key memory settings", type: "SQL",
          code: "SHOW shared_buffers;\nSHOW work_mem;\nSHOW maintenance_work_mem;\nSHOW effective_cache_size;" }
      ],
      mysql: [
        { title: "Buffer pool size and read counters", type: "SQL",
          code: "SHOW VARIABLES LIKE 'innodb_buffer_pool_size';\nSHOW GLOBAL STATUS LIKE 'Innodb_buffer_pool_read%';" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Find what uses the memory",
        steps: ["Compare OS and database memory numbers. Identify other services, backups or antivirus sharing the host."] },
      { risk: "Caution", title: "Cap the database memory",
        steps: [
          "SQL Server: set max server memory so the OS keeps headroom (value is an example only).",
          "PostgreSQL: shared_buffers is usually about 25% of RAM (requires restart).",
          "Oracle: set SGA_TARGET or PGA_AGGREGATE_TARGET within available RAM."
        ],
        code: "-- SQL Server (example: 24 GB)\nEXEC sp_configure 'show advanced options', 1; RECONFIGURE;\nEXEC sp_configure 'max server memory (MB)', 24576; RECONFIGURE;" },
      { risk: "Caution", title: "Reduce per-query memory use",
        steps: [
          "PostgreSQL: work_mem applies per sort or hash, so many connections times many sorts can exhaust RAM. Lower it globally or per role.",
          "Fix the large sorts and hash joins in the queries (see Slow queries)."
        ] },
      { risk: "DBA approval", title: "Add RAM or move the workload",
        steps: ["Get capacity numbers from the checks above and raise it with the infrastructure team."] }
    ],
    escalate: "Escalate to the infrastructure team if the host is paging and no database setting explains it."
  },

  {
    id: "perf-io",
    title: "Slow disk or storage latency",
    engines: ["all"],
    category: "Performance",
    severity: "High",
    summary: "Reads or writes take too long at the storage layer. Common with shared SAN storage, virtual machines, full volumes, or data, log and backup files sharing one disk.",
    symptoms: [
      "High I/O wait in monitoring",
      "Slow commits or log writes",
      "Slowness during backups, antivirus scans or batch jobs"
    ],
    errors: [
      "SQL Server error log: 'I/O request taking longer than 15 seconds to complete'",
      "Oracle waits: log file sync and db file sequential read are high",
      "PostgreSQL log: 'checkpoints are occurring too frequently'"
    ],
    tags: ["io", "latency", "disk", "storage", "san", "slow commit", "log file sync", "checkpoint"],
    causes: [
      "Shared storage contention with other VMs or applications",
      "Backup, antivirus or snapshot running during peak",
      "Full or fragmented volume",
      "Undersized or misconfigured disks"
    ],
    checks: {
      os: [
        { title: "Disk latency counters (Windows, 5 samples)", type: "PowerShell",
          code: "Get-Counter '\\PhysicalDisk(*)\\Avg. Disk sec/Read', '\\PhysicalDisk(*)\\Avg. Disk sec/Write' -SampleInterval 2 -MaxSamples 5" }
      ],
      sqlserver: [
        { title: "Average read and write latency per database file", type: "SQL",
          code: "SELECT DB_NAME(vfs.database_id) AS db, mf.physical_name,\n  vfs.io_stall_read_ms / NULLIF(vfs.num_of_reads, 0) AS avg_read_ms,\n  vfs.io_stall_write_ms / NULLIF(vfs.num_of_writes, 0) AS avg_write_ms\nFROM sys.dm_io_virtual_file_stats(NULL, NULL) vfs\nJOIN sys.master_files mf ON mf.database_id = vfs.database_id AND mf.file_id = vfs.file_id\nORDER BY avg_write_ms DESC;" }
      ],
      oracle: [
        { title: "Top I/O and log waits", type: "SQL",
          code: "SELECT event, total_waits, ROUND(time_waited_micro / 1e6) AS time_waited_sec\nFROM v$system_event\nWHERE event IN ('db file sequential read', 'db file scattered read', 'log file sync', 'log file parallel write')\nORDER BY time_waited_micro DESC;" }
      ],
      postgres: [
        { title: "Checkpoint pressure (PostgreSQL 16 and earlier)", type: "SQL",
          code: "SELECT checkpoints_timed, checkpoints_req, buffers_checkpoint, buffers_backend\nFROM pg_stat_bgwriter;" }
      ],
      mysql: [
        { title: "Latency by file (sys schema)", type: "SQL",
          code: "SELECT * FROM sys.io_global_by_file_by_latency LIMIT 10;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Confirm it is storage, not queries",
        steps: ["If latency is high across all queries and the OS disk counters are sustained high, the problem is storage. Sustained values above roughly 20 ms are a warning sign."] },
      { risk: "Caution", title: "Reduce I/O load",
        steps: [
          "Tune queries and indexes so they read fewer pages.",
          "Move batch, backup and antivirus scans off-peak.",
          "Separate data and log files onto different disks where possible."
        ] },
      { risk: "DBA approval", title: "Storage team investigation",
        steps: ["Check host or SAN contention, multipath, queue depth, and whether snapshots or backups hit the same LUN."] }
    ],
    escalate: "Escalate to the storage or virtualization team with latency numbers and timestamps."
  },

  /* ------------------------------------------------------------------ LOCKING */
  {
    id: "lock-blocking",
    title: "Blocking: sessions waiting on locks",
    engines: ["all"],
    category: "Locking & Blocking",
    severity: "High",
    summary: "One session holds a lock that others need, so everything queued behind it waits and users see hangs. Find the head blocker and why its transaction is still open.",
    symptoms: [
      "Screens hang for minutes while CPU is low",
      "Many sessions are waiting on the same few queries",
      "A batch job or user left a transaction open"
    ],
    errors: [
      "SQL Server: Error 1222 (Lock request time out period exceeded)",
      "Oracle: ORA-00054 (resource busy), ORA-30006",
      "PostgreSQL: ERROR 55P03 (canceling statement due to lock timeout)",
      "MySQL: ERROR 1205 (Lock wait timeout exceeded)"
    ],
    tags: ["blocking", "blocked", "lock", "waiting", "hang", "1222", "1205", "ora-00054", "idle in transaction"],
    causes: [
      "Open transaction left by an application or a user (idle in transaction)",
      "Long update or batch locking many rows",
      "Missing index causing wide locks on large ranges",
      "Application holds a transaction while waiting on user input or an external API"
    ],
    checks: {
      sqlserver: [
        { title: "Who is blocking whom", type: "SQL",
          code: "SELECT r.session_id, r.blocking_session_id, r.wait_type, r.wait_time / 1000 AS wait_sec,\n  DB_NAME(r.database_id) AS db, SUBSTRING(t.text, 1, 300) AS query_text\nFROM sys.dm_exec_requests r\nCROSS APPLY sys.dm_exec_sql_text(r.sql_handle) t\nWHERE r.blocking_session_id <> 0;" },
        { title: "Open transactions in the current database", type: "SQL", code: "DBCC OPENTRAN;" }
      ],
      oracle: [
        { title: "Blocking sessions", type: "SQL",
          code: "SELECT sid, serial#, username, program, event, blocking_session, seconds_in_wait, sql_id\nFROM v$session\nWHERE blocking_session IS NOT NULL;" }
      ],
      postgres: [
        { title: "Blocked sessions and who blocks them", type: "SQL",
          code: "SELECT pid, pg_blocking_pids(pid) AS blocked_by, wait_event_type, state,\n  now() - xact_start AS xact_age, LEFT(query, 200) AS query\nFROM pg_stat_activity\nWHERE cardinality(pg_blocking_pids(pid)) > 0;" },
        { title: "Idle-in-transaction sessions (often the culprit)", type: "SQL",
          code: "SELECT pid, usename, application_name, now() - state_change AS idle_for\nFROM pg_stat_activity\nWHERE state = 'idle in transaction'\nORDER BY idle_for DESC;" }
      ],
      mysql: [
        { title: "Lock waits and who blocks them (sys schema)", type: "SQL",
          code: "SELECT waiting_pid, waiting_query, blocking_pid, blocking_query, wait_age\nFROM sys.innodb_lock_waits;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Identify the head blocker and what it is doing",
        steps: [
          "Find the session at the top of the chain: blocking others, not itself blocked.",
          "Ask the owner (application team, user or job) what it is doing and whether it can commit or roll back."
        ] },
      { risk: "Caution", title: "Let it finish, or ask the owner to commit or roll back",
        steps: ["Always the first choice. Give a deadline and record the answer."] },
      { risk: "DBA approval", title: "Terminate the head blocker",
        steps: [
          "Only after the owner was asked and the business impact of waiting exceeds the cost of rollback.",
          "A long rollback can take as long as the original work. Note this in the escalation."
        ],
        code: "-- SQL Server\nKILL <session_id>;\n-- PostgreSQL (softer first, then terminate)\nSELECT pg_cancel_backend(<pid>);\nSELECT pg_terminate_backend(<pid>);\n-- Oracle\nALTER SYSTEM KILL SESSION '<sid>,<serial#>' IMMEDIATE;\n-- MySQL\nKILL <processlist_id>;" },
      { risk: "Caution", title: "Prevent it next time (developer task)",
        steps: [
          "Keep transactions short. Never hold a transaction open while waiting for a user or an external call.",
          "Set lock timeouts so waiting sessions fail fast instead of hanging.",
          "Batch large updates into smaller chunks."
        ] }
    ],
    escalate: "Escalate if the head blocker is a critical process, or if blocking happens with no open transaction in sight."
  },

  {
    id: "lock-deadlock",
    title: "Deadlocks",
    engines: ["all"],
    category: "Locking & Blocking",
    severity: "Medium",
    summary: "Two or more sessions each hold a lock the other needs. The database picks a victim and rolls it back with an error. A few deadlocks can be normal; frequent ones need a design fix.",
    symptoms: [
      "Random 'deadlock victim' or deadlock errors in the application",
      "The same procedures keep appearing",
      "Error rate grows as concurrency grows"
    ],
    errors: [
      "SQL Server: Error 1205 (Transaction was deadlocked)",
      "Oracle: ORA-00060 (deadlock detected while waiting for resource)",
      "PostgreSQL: ERROR 40P01 (deadlock detected)",
      "MySQL: ERROR 1213 (Deadlock found when trying to get lock)"
    ],
    tags: ["deadlock", "1205", "1213", "40P01", "ora-00060", "victim"],
    causes: [
      "Transactions touch the same tables or rows in a different order",
      "Long transactions that hold locks for a long time",
      "Missing indexes on foreign key or filter columns, so locks are too wide"
    ],
    checks: {
      sqlserver: [
        { title: "Recent deadlock graphs from the system_health session", type: "SQL",
          code: "SELECT CAST(xet.target_data AS XML) AS deadlock_events\nFROM sys.dm_xe_session_targets xet\nJOIN sys.dm_xe_sessions xe ON xe.address = xet.event_session_address\nWHERE xe.name = 'system_health' AND xet.target_name = 'ring_buffer';" }
      ],
      oracle: [
        { title: "Trace directory (the deadlock trace file is named in the alert log)", type: "SQL",
          code: "SELECT value FROM v$diag_info WHERE name = 'Diag Trace';" }
      ],
      postgres: [
        { title: "Deadlock count since statistics reset (details are in the server log)", type: "SQL",
          code: "SELECT datname, deadlocks FROM pg_stat_database;" }
      ],
      mysql: [
        { title: "Latest deadlock details", type: "SQL",
          code: "SHOW ENGINE INNODB STATUS;\n-- Read the section titled: LATEST DETECTED DEADLOCK" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Capture the deadlock graph or trace",
        steps: ["Save the deadlock graph, not just the error. Developers need the two statements and the lock order."] },
      { risk: "Caution", title: "Access tables in the same order everywhere (developer task)",
        steps: ["Make every code path update tables and rows in one agreed order."] },
      { risk: "Caution", title: "Shorten transactions and index the join and filter columns",
        steps: ["Shorter transactions hold locks for less time. Indexes narrow the locks taken."] },
      { risk: "Caution", title: "Retry the transaction on deadlock errors",
        steps: ["Retry 2 or 3 times with a short random backoff. Do not retry in a loop without limit."] }
    ],
    escalate: "Escalate to the developers with the deadlock graph when a single procedure is involved. This is usually a code fix, not a DBA-only fix."
  },

  /* ------------------------------------------------------------------ STORAGE */
  {
    id: "storage-log",
    title: "Transaction log, WAL, archive log or binary log is full",
    engines: ["all"],
    category: "Storage & Space",
    severity: "Critical",
    summary: "Logs grow when they cannot be reclaimed. Causes include no log backup (SQL Server full recovery), a long open transaction, a failing archiver or an inactive replication slot (PostgreSQL), a full archive destination (Oracle), or old binary logs not purged (MySQL). When the log disk fills, writes stop.",
    symptoms: [
      "Writes fail with 'transaction log full' or 'could not write' errors",
      "Log drive at 100%",
      "Reads still work, but inserts and updates fail"
    ],
    errors: [
      "SQL Server: Error 9002 (The transaction log for database is full)",
      "Oracle: ORA-00257 (archiver error), ORA-19809 (limit exceeded for recovery files)",
      "PostgreSQL: No space left on device while writing pg_wal",
      "MySQL: Disk full errors when writing binary logs"
    ],
    tags: ["log full", "9002", "wal", "archive", "ora-00257", "binlog", "disk full", "log_reuse_wait"],
    causes: [
      "SQL Server: no log backups in full recovery model, or a long-running transaction",
      "PostgreSQL: inactive replication slot or failing WAL archive command",
      "Oracle: archive destination full and no backup deleting archived logs",
      "MySQL: binary log retention too long or replicas behind"
    ],
    checks: {
      sqlserver: [
        { title: "Why the log cannot be reused", type: "SQL",
          code: "SELECT name, recovery_model_desc, log_reuse_wait_desc\nFROM sys.databases\nWHERE name = N'<db>';" },
        { title: "Log size and percent used for all databases", type: "SQL", code: "DBCC SQLPERF (LOGSPACE);" }
      ],
      oracle: [
        { title: "Recovery area usage", type: "SQL",
          code: "SELECT name, ROUND(space_limit / 1024 / 1024 / 1024, 1) AS limit_gb,\n  ROUND(space_used / 1024 / 1024 / 1024, 1) AS used_gb, number_of_files\nFROM v$recovery_file_dest;" },
        { title: "Archive destination status", type: "SQL",
          code: "SELECT dest_id, status, error FROM v$archive_dest WHERE status <> 'INACTIVE';" }
      ],
      postgres: [
        { title: "WAL directory size (needs pg_monitor or superuser)", type: "SQL",
          code: "SELECT pg_size_pretty(SUM(size)) AS wal_size FROM pg_ls_waldir();" },
        { title: "Replication slots retaining WAL (an inactive slot is a red flag)", type: "SQL",
          code: "SELECT slot_name, slot_type, active,\n  pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained_wal\nFROM pg_replication_slots;" },
        { title: "WAL archiving failures", type: "SQL",
          code: "SELECT archived_count, failed_count, last_failed_wal, last_failed_time\nFROM pg_stat_archiver;" }
      ],
      mysql: [
        { title: "Binary logs and retention", type: "SQL",
          code: "SHOW BINARY LOGS;\nSHOW VARIABLES LIKE 'binlog_expire_logs_seconds';" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Find out what is filling the disk",
        steps: [
          "Identify the largest consumers on that drive. It may not be the database.",
          "Never delete data files, log files or backup files manually. Move or remove non-database files only with the owner's approval."
        ] },
      { risk: "Caution", title: "SQL Server: take a log backup",
        steps: [
          "If log_reuse_wait_desc is LOG_BACKUP, a log backup lets the space be reused. Make sure the backup destination has room.",
          "If it is ACTIVE_TRANSACTION, find the open transaction (see Blocking) and ask the owner."
        ],
        code: "BACKUP LOG [<db>] TO DISK = N'<path>\\<db>_log.trn' WITH COMPRESSION, CHECKSUM;" },
      { risk: "Caution", title: "Oracle: delete archived logs that are safely backed up",
        steps: ["Check the standby or Data Guard status first. Only delete logs that are backed up and not needed by a standby."],
        code: "RMAN> DELETE ARCHIVELOG ALL BACKED UP 1 TIMES TO DEVICE TYPE DISK;" },
      { risk: "Caution", title: "PostgreSQL: fix archiving, or drop an abandoned inactive slot",
        steps: ["Fix the archive command first. Drop a replication slot only when its consumer is confirmed gone and the DBA approves."],
        code: "SELECT pg_drop_replication_slot('<slot_name>');" },
      { risk: "DBA approval", title: "SQL Server: do not switch to SIMPLE recovery or shrink the log as a first response",
        steps: [
          "Switching to SIMPLE breaks point-in-time restore. Shrinking causes fragmentation and fast regrowth.",
          "Only with a DBA decision, after a full backup is taken first."
        ] },
      { risk: "DBA approval", title: "MySQL: purge old binary logs",
        steps: ["Only after confirming every replica has read those logs (SHOW REPLICA STATUS)."],
        code: "PURGE BINARY LOGS BEFORE NOW() - INTERVAL 3 DAY;" }
    ],
    escalate: "Escalate immediately. Critical: the database stops accepting writes when the log disk is full."
  },

  {
    id: "storage-disk",
    title: "Data file, tablespace or disk is full",
    engines: ["all"],
    category: "Storage & Space",
    severity: "Critical",
    summary: "Data files cannot grow because the disk or the tablespace limit is reached. Inserts and updates fail. Reads may still work.",
    symptoms: [
      "Inserts or updates fail with 'could not extend' or 'filegroup is full'",
      "Disk monitoring alert at 90% or more",
      "Database is online but writes fail"
    ],
    errors: [
      "SQL Server: Error 1105 (Could not allocate space in filegroup), Error 3202 (write failed, backup disk full)",
      "Oracle: ORA-01653 (unable to extend table), ORA-01654 (unable to extend index)",
      "PostgreSQL: could not extend file ... No space left on device",
      "MySQL: ERROR 1114 (The table is full), ERROR 1021 (Disk full)"
    ],
    tags: ["disk full", "1105", "1114", "ora-01653", "autogrow", "filegroup", "tablespace", "space"],
    causes: [
      "Autogrowth disabled, or capped at a maximum size",
      "Disk filled by backups, logs or other files",
      "Large data load or purge without capacity planning",
      "Table and index bloat not reclaimed"
    ],
    checks: {
      os: [
        { title: "Free space per drive (Windows)", type: "PowerShell",
          code: "Get-PSDrive -PSProvider FileSystem | Select-Object Name,\n  @{n='FreeGB';e={[math]::Round($_.Free/1GB,1)}}, @{n='UsedGB';e={[math]::Round($_.Used/1GB,1)}}" },
        { title: "Free space per volume (Linux)", type: "Shell", code: "df -h" }
      ],
      sqlserver: [
        { title: "File sizes, growth settings and max size", type: "SQL",
          code: "SELECT name, type_desc, physical_name,\n  size * 8 / 1024 AS size_mb,\n  FILEPROPERTY(name, 'SpaceUsed') * 8 / 1024 AS used_mb,\n  growth, is_percent_growth, max_size\nFROM sys.database_files;" }
      ],
      oracle: [
        { title: "Tablespace usage percentage", type: "SQL",
          code: "SELECT tablespace_name, ROUND(used_percent, 1) AS used_pct\nFROM dba_tablespace_usage_metrics\nORDER BY used_percent DESC;" }
      ],
      postgres: [
        { title: "Database and tablespace sizes", type: "SQL",
          code: "SELECT datname, pg_size_pretty(pg_database_size(datname)) AS size\nFROM pg_database\nORDER BY pg_database_size(datname) DESC;\n\nSELECT spcname, pg_size_pretty(pg_tablespace_size(spcname)) AS size\nFROM pg_tablespace;" }
      ],
      mysql: [
        { title: "Largest schemas", type: "SQL",
          code: "SELECT table_schema, ROUND(SUM(data_length + index_length) / 1024 / 1024) AS size_mb\nFROM information_schema.tables\nGROUP BY table_schema\nORDER BY size_mb DESC;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Confirm which volume is full and why",
        steps: ["Use the OS check and the engine check above. Find out whether the data, log or backup volume is the one full."] },
      { risk: "Caution", title: "Add space, or enable controlled growth",
        steps: ["Set a growth amount and a sensible maximum, so growth does not fill the whole disk unnoticed."],
        code: "-- SQL Server\nALTER DATABASE [<db>] MODIFY FILE (NAME = N'<logical_name>', FILEGROWTH = 512MB);\n-- Oracle\nALTER TABLESPACE <ts> ADD DATAFILE '<path>' SIZE 4G AUTOEXTEND ON NEXT 512M MAXSIZE 32G;" },
      { risk: "Caution", title: "Reclaim space from old data (only with business sign-off)",
        steps: [
          "Deleting rows does not free disk by itself in SQL Server or Oracle. Shrinking files causes fragmentation.",
          "PostgreSQL: VACUUM FULL needs free disk space and locks the table. MySQL: OPTIMIZE TABLE rebuilds it and needs space too.",
          "Plan the reclaim in a maintenance window with a backup."
        ] },
      { risk: "DBA approval", title: "Move files to a larger disk",
        steps: ["Plan a window, take a backup, and move files with the engine's supported method, not by copying files while the database is online."] }
    ],
    escalate: "Escalate immediately (Critical). Writes will fail until space is available."
  },

  {
    id: "storage-tempdb",
    title: "TempDB or temp space exhausted",
    engines: ["all"],
    category: "Storage & Space",
    severity: "High",
    summary: "Sorts, hashes, temporary tables and row versions use temporary space. When it runs out, queries that need it fail even though the data disks still have room.",
    symptoms: [
      "Large sorts or reports fail with temp space errors",
      "Problem happens in one time window (reports, batch)",
      "SQL Server tempdb grows and does not shrink"
    ],
    errors: [
      "SQL Server: Error 1105 (can not allocate space in tempdb), Error 3959 (version store is full)",
      "Oracle: ORA-01652 (unable to extend temp segment in tablespace TEMP)",
      "PostgreSQL: temporary file size exceeds temp_file_limit (SQLSTATE 53400)",
      "MySQL: ERROR 1114 (The table is full) on an internal temporary table"
    ],
    tags: ["tempdb", "temp", "ora-01652", "3959", "temp_file_limit", "sort", "spill"],
    causes: [
      "Sorts or hash joins on large unindexed tables",
      "Long transactions holding row versions (SQL Server snapshot isolation)",
      "Temp space undersized for current data volume"
    ],
    checks: {
      sqlserver: [
        { title: "TempDB usage by category", type: "SQL",
          code: "SELECT\n  SUM(user_object_reserved_page_count) * 8 / 1024 AS user_objects_mb,\n  SUM(internal_object_reserved_page_count) * 8 / 1024 AS internal_objects_mb,\n  SUM(version_store_reserved_page_count) * 8 / 1024 AS version_store_mb\nFROM tempdb.sys.dm_db_file_space_usage;" }
      ],
      oracle: [
        { title: "Sessions using temp space", type: "SQL",
          code: "SELECT username, sql_id, tablespace, blocks\nFROM v$sort_usage\nORDER BY blocks DESC;" }
      ],
      postgres: [
        { title: "Temp file usage per database", type: "SQL",
          code: "SELECT datname, temp_files, pg_size_pretty(temp_bytes) AS temp_bytes\nFROM pg_stat_database;" }
      ],
      mysql: [
        { title: "Internal temporary table usage and location", type: "SQL",
          code: "SHOW GLOBAL STATUS LIKE 'Created_tmp%';\nSHOW VARIABLES LIKE 'tmp_table_size';\nSHOW VARIABLES LIKE 'tmpdir';" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Find the session or query using the space", steps: ["Use the check for your engine above. Note the statement and its start time."] },
      { risk: "Caution", title: "Fix the query (most effective)",
        steps: ["Filter earlier, return fewer rows, and add an index for the ORDER BY or join columns."] },
      { risk: "Caution", title: "Add temp space",
        steps: ["SQL Server: add tempdb files, each the same size, up to one per CPU core (max 8)."],
        code: "ALTER DATABASE tempdb ADD FILE (NAME = N'tempdev2', FILENAME = N'<path>\\tempdev2.ndf', SIZE = 4GB, FILEGROWTH = 512MB);" },
      { risk: "DBA approval", title: "Restart the instance to reset tempdb (SQL Server)",
        steps: ["Last resort only. A restart ends every session and rolls back open work."] }
    ],
    escalate: "Escalate if temp use grows every day with no query change, which points to a data growth or design problem."
  },

  {
    id: "storage-bloat",
    title: "PostgreSQL table bloat, autovacuum behind, or wraparound warning",
    engines: ["postgres"],
    category: "Storage & Space",
    severity: "High",
    summary: "PostgreSQL keeps old row versions until VACUUM removes them. If autovacuum cannot keep up (long transactions, heavy update churn, or poor settings), tables grow and slow down. If transaction IDs age too far, PostgreSQL stops writes to protect the data (wraparound).",
    symptoms: [
      "Table size grows while row count stays flat",
      "Queries slow down over weeks",
      "Warnings in the server log about vacuum"
    ],
    errors: [
      "WARNING: database must be vacuumed within N transactions",
      "ERROR: database is not accepting commands to avoid wraparound data loss (SQLSTATE 54000)"
    ],
    tags: ["vacuum", "bloat", "autovacuum", "wraparound", "dead tuples", "xid", "freeze"],
    causes: [
      "Long-running or idle-in-transaction sessions, which block vacuum cleanup",
      "Heavy update or delete churn with autovacuum thresholds too high",
      "Too few autovacuum workers for many large tables",
      "Replica or slot holding back the xmin horizon"
    ],
    checks: {
      postgres: [
        { title: "Dead rows and last vacuum per table", type: "SQL",
          code: "SELECT relname, n_live_tup, n_dead_tup, last_vacuum, last_autovacuum\nFROM pg_stat_user_tables\nORDER BY n_dead_tup DESC\nLIMIT 10;" },
        { title: "Transaction age per database (wraparound risk)", type: "SQL",
          code: "SELECT datname, age(datfrozenxid) AS xid_age\nFROM pg_database\nORDER BY xid_age DESC;" },
        { title: "Old transactions that prevent cleanup", type: "SQL",
          code: "SELECT pid, usename, state, now() - xact_start AS xact_age, LEFT(query, 150) AS query\nFROM pg_stat_activity\nWHERE xact_start IS NOT NULL\nORDER BY xact_age DESC\nLIMIT 10;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Remove the blockers first",
        steps: ["Autovacuum cannot remove rows that a long transaction can still see. Resolve the oldest transactions (see Blocking)."] },
      { risk: "Caution", title: "Run a manual vacuum on a bloated table",
        steps: ["Plain VACUUM does not return space to the OS. VACUUM FULL locks the table and needs free disk, so use it only in a window with DBA approval."],
        code: "VACUUM (VERBOSE, ANALYZE) <table>;" },
      { risk: "Caution", title: "Tune autovacuum for hot tables",
        steps: ["Lower the thresholds on tables with heavy churn."],
        code: "ALTER TABLE <table> SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);" },
      { risk: "DBA approval", title: "Emergency freeze vacuum (wraparound warning)",
        steps: ["Follow your runbook. Start with the tables holding the oldest XIDs. Do not ignore the warning."],
        code: "VACUUM (FREEZE, VERBOSE) <table>;" }
    ],
    escalate: "Escalate immediately if you see the wraparound ERROR. PostgreSQL refuses writes until the freeze completes."
  },

  {
    id: "storage-identity",
    title: "ID column or sequence is running out of values (overflow)",
    engines: ["all"],
    category: "Maintenance & Corruption",
    severity: "High",
    summary: "An auto-increment column or sequence is close to the maximum of its data type, for example a 32-bit INT at 2.1 billion. Inserts fail even though the table has room. This is found too late when nobody checks, so check it on a schedule.",
    symptoms: [
      "Inserts fail with overflow or out-of-range errors",
      "Only one or a few tables are affected",
      "Reads work normally"
    ],
    errors: [
      "SQL Server: Error 8115 (Arithmetic overflow error converting IDENTITY to data type int)",
      "Oracle: ORA-08004 (sequence NEXTVAL exceeds MAXVALUE)",
      "PostgreSQL: ERROR: nextval: reached maximum value of sequence; integer out of range (22003)",
      "MySQL: ERROR 1264 (Out of range value for column)"
    ],
    tags: ["identity", "sequence", "overflow", "int", "bigint", "8115", "22003", "ora-08004", "auto_increment"],
    causes: [
      "INT chosen without a growth estimate",
      "Heavy insert and delete cycles consuming identity values",
      "Gaps caused by rollbacks, cache loss or failover"
    ],
    checks: {
      sqlserver: [
        { title: "Identity columns and their last value", type: "SQL",
          code: "SELECT OBJECT_NAME(c.object_id) AS table_name, c.name AS column_name,\n  TYPE_NAME(c.system_type_id) AS data_type, c.last_value\nFROM sys.identity_columns c;" }
      ],
      oracle: [
        { title: "Sequences close to their maximum", type: "SQL",
          code: "SELECT sequence_owner, sequence_name, last_number, max_value\nFROM dba_sequences\nWHERE max_value - last_number < 1000000\nORDER BY max_value - last_number;" }
      ],
      postgres: [
        { title: "Integer columns fed by sequences (compare max with the data type limit)", type: "SQL",
          code: "SELECT table_schema, table_name, column_name, data_type\nFROM information_schema.columns\nWHERE column_default LIKE 'nextval%' AND data_type = 'integer';" }
      ],
      mysql: [
        { title: "Next auto-increment value per table", type: "SQL",
          code: "SELECT table_name, auto_increment\nFROM information_schema.tables\nWHERE table_schema = DATABASE() AND auto_increment IS NOT NULL;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Measure the headroom",
        steps: ["Limits: INT 2,147,483,647; INT UNSIGNED 4,294,967,295; BIGINT 9,223,372,036,854,775,807."] },
      { risk: "Caution", title: "Reseed to reuse low values (short-term, only if gaps exist)",
        steps: ["Works only if old low values are free. Check first; never reseed below the current maximum key."],
        code: "-- SQL Server\nDBCC CHECKIDENT ('dbo.<table>', RESEED, <value>);" },
      { risk: "DBA approval", title: "Permanent fix: change the column to BIGINT",
        steps: [
          "This is a schema change that rewrites the table. Foreign keys, indexes and application code may all need changes.",
          "Plan a maintenance window, test on a copy, and go through change control."
        ] }
    ],
    escalate: "Escalate as High. Production inserts will fail, and the type change needs change control."
  },

  /* ------------------------------------------------------------------ HIGH AVAILABILITY */
  {
    id: "ha-lag",
    title: "Replica or standby is behind, or replication has stopped",
    engines: ["postgres", "mysql", "oracle"],
    category: "High Availability",
    severity: "High",
    summary: "A replica is not applying changes as fast as the primary sends them, or replication has stopped on an error. Reports on the replica show old data, and a failover could lose recent transactions.",
    symptoms: [
      "Replica shows old data",
      "Monitoring alert on replication lag",
      "Replica status shows a stopped thread or an error"
    ],
    errors: [
      "MySQL: Replica_SQL_Running: No, or Last_IO_Error / Last_SQL_Error is populated",
      "PostgreSQL: requested WAL segment has already been removed (replica cannot catch up)",
      "Oracle Data Guard: broker status shows ERROR, or transport and apply lag keep growing"
    ],
    tags: ["replication", "replica", "standby", "lag", "data guard", "slave", "wal", "seconds_behind"],
    causes: [
      "Network between primary and replica is slow or down",
      "Replica disk is slow or full",
      "A transaction on the replica failed, stopping apply",
      "WAL removed on the primary before the replica read it"
    ],
    checks: {
      postgres: [
        { title: "Replication lag in bytes (run on the primary)", type: "SQL",
          code: "SELECT client_addr, state, sync_state,\n  pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) AS replay_lag\nFROM pg_stat_replication;" }
      ],
      mysql: [
        { title: "Replica health (run on the replica)", type: "SQL",
          code: "SHOW REPLICA STATUS;\n-- Check: Replica_IO_Running, Replica_SQL_Running, Seconds_Behind_Source, Last_IO_Error, Last_SQL_Error\n-- Versions before 8.0.22 use SHOW SLAVE STATUS and the *_Slave_* names." }
      ],
      oracle: [
        { title: "Data Guard transport and apply lag (run on the standby)", type: "SQL",
          code: "SELECT name, value, time_computed\nFROM v$dataguard_stats\nWHERE name IN ('transport lag', 'apply lag');" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Check network and disk on the replica", steps: ["Confirm the link is up and the replica disk is not saturated or full."] },
      { risk: "Caution", title: "Restart replication after the cause is fixed (MySQL)",
        steps: ["Only when the error is understood and cleared."],
        code: "STOP REPLICA;\nSTART REPLICA;" },
      { risk: "DBA approval", title: "Skip a replication error",
        steps: ["Never skip errors blindly. Skipping a transaction can make the replica differ from the primary. The DBA must review the event and decide."] },
      { risk: "DBA approval", title: "Rebuild the replica from a fresh base backup",
        steps: ["Needed when required WAL or binlogs are gone. Keep the old replica until the new one is verified."],
        code: "pg_basebackup -h <primary> -D <new_data_dir> -U <repl_user> -X stream -R" }
    ],
    escalate: "Escalate before any failover decision. If the replica is far behind, a failover can lose data."
  },

  {
    id: "ha-ag",
    title: "SQL Server Availability Group database not synchronizing or suspended",
    engines: ["sqlserver"],
    category: "High Availability",
    severity: "High",
    summary: "A database in an Availability Group shows 'Not synchronizing' or 'Suspended' on a secondary. The secondary has old data, and failover may be blocked or lose data.",
    symptoms: [
      "Availability Group dashboard shows 'Not synchronizing' or 'Suspended'",
      "Secondary reports are stale",
      "Failover is refused or blocked"
    ],
    errors: [
      "Dashboard reason such as 'Suspended by user' or 'Suspended due to error'",
      "Error log entries that mention the availability group or endpoint"
    ],
    tags: ["availability group", "ag", "always on", "hadr", "suspended", "not synchronizing", "endpoint"],
    causes: [
      "Endpoint or network connectivity between replicas (port 5022 by default)",
      "Data movement suspended after an error",
      "Primary log cannot be reused while a secondary lags behind"
    ],
    checks: {
      sqlserver: [
        { title: "Replica state for each database", type: "SQL",
          code: "SELECT ag.name AS ag_name, ar.replica_server_name, DB_NAME(drs.database_id) AS db,\n  drs.synchronization_state_desc, drs.synchronization_health_desc,\n  drs.is_suspended, drs.suspend_reason_desc\nFROM sys.dm_hadr_database_replica_states drs\nJOIN sys.availability_replicas ar ON ar.replica_id = drs.replica_id\nJOIN sys.availability_groups ag ON ag.group_id = drs.group_id;" },
        { title: "Availability-related messages in the error log", type: "SQL",
          code: "EXEC xp_readerrorlog 0, 1, N'availability';" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Check connectivity between replicas", steps: ["Test the endpoint port between all replicas, and confirm the endpoint is started."] },
      { risk: "Caution", title: "Resume data movement once the cause is fixed",
        steps: ["Check the primary's log space too. A lagging secondary can hold log space on the primary."],
        code: "ALTER DATABASE [<db>] SET HADR RESUME;" },
      { risk: "DBA approval", title: "Reseed the database on the secondary",
        steps: ["Used when the secondary cannot catch up. Follow your documented reseed procedure with current backups."] }
    ],
    escalate: "Escalate to the Windows cluster and AG owner. Do not force failover with data loss (FORCE_FAILOVER_ALLOW_DATA_LOSS) unless a disaster is declared and approved."
  },

  {
    id: "ha-start",
    title: "Database will not start, or is stuck in recovery or suspect mode",
    engines: ["all"],
    category: "High Availability",
    severity: "Critical",
    summary: "The instance or database does not come online after a crash, restart, failed upgrade or file move. Common causes are damaged or missing files, not enough disk for recovery, or a configuration error. The error log holds the first real error.",
    symptoms: [
      "Database shows RECOVERING, SUSPECT, RECOVERY_PENDING or stays in mount",
      "Application cannot connect after a restart",
      "Error appeared after files were moved or restored"
    ],
    errors: [
      "SQL Server: Error 823, 824 or 825 (I/O error), status SUSPECT or RECOVERY_PENDING",
      "Oracle: ORA-01157 (cannot identify data file), ORA-01113 (file needs media recovery)",
      "PostgreSQL: database system was interrupted; could not open file ... No such file or directory",
      "MySQL: InnoDB: Database was not shut down normally, or InnoDB initialization aborted"
    ],
    tags: ["will not start", "recovery", "suspect", "mount", "ora-01157", "823", "innodb", "crash"],
    causes: [
      "Damaged or missing data or log files",
      "Disk full, so recovery could not complete",
      "Configuration or path changed after a move or upgrade",
      "Hardware or storage fault during a crash"
    ],
    checks: {
      sqlserver: [
        { title: "Database states", type: "SQL",
          code: "SELECT name, state_desc, recovery_model_desc FROM sys.databases;" },
        { title: "Recent recovery messages in the error log", type: "SQL",
          code: "EXEC xp_readerrorlog 0, 1, N'recovery';" }
      ],
      oracle: [
        { title: "Instance and database state", type: "SQL",
          code: "SELECT instance_name, status FROM v$instance;\nSELECT name, open_mode, database_role FROM v$database;" }
      ],
      postgres: [
        { title: "Cluster state from the data directory (OS shell)", type: "Shell",
          code: "pg_controldata -D <data_dir> | grep 'cluster state'\ntail -n 100 <log_file>" }
      ],
      mysql: [
        { title: "Error log tail (OS shell)", type: "Shell",
          code: "tail -n 200 <mysql_error_log>\n# Windows: Get-Content <mysql_error_log> -Tail 200" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Read the first error in the log and do not restart repeatedly",
        steps: ["Each restart attempt can make recovery harder. Record the first error before doing anything else."] },
      { risk: "Caution", title: "Free disk space, then start again",
        steps: ["Only once the cause is removed. Do not delete files to make room."] },
      { risk: "DBA approval", title: "Restore from the last good backup",
        steps: [
          "Preferred over repair. Keep all damaged files until the restore is verified.",
          "Oracle example: RMAN> RESTORE DATABASE; RECOVER DATABASE;"
        ] },
      { risk: "DBA approval", title: "Emergency repair (last resort, may lose data)",
        steps: [
          "MySQL InnoDB: innodb_force_recovery can be raised step by step only to export data. Remove it afterward.",
          "PostgreSQL: avoid pg_resetwal unless approved; it can cause data loss.",
          "SQL Server SUSPECT: DBA-led emergency mode repair with a current backup in hand."
        ] }
    ],
    escalate: "Escalate immediately (Critical). Keep all database files intact. Do not delete or move them while troubleshooting."
  },

  /* ------------------------------------------------------------------ BACKUP */
  {
    id: "bkp-failed",
    title: "Backups failing, or no recent backup",
    engines: ["all"],
    category: "Backup & Recovery",
    severity: "Critical",
    summary: "Backups are failing, missing or never tested, so the recovery point keeps getting older. Find this now, not during a disaster.",
    symptoms: [
      "Backup job failure alerts",
      "Last backup date is older than the policy",
      "Backup files are much smaller or larger than usual"
    ],
    errors: [
      "SQL Server: Error 3041 (BACKUP failed), Error 3201 or 3202 (cannot open or write the backup device)",
      "Oracle: RMAN-00571, ORA-19502 (write error on file)",
      "PostgreSQL: archive command failed (WAL archiving)",
      "MySQL: Got error 28 from storage engine (disk full during dump)"
    ],
    tags: ["backup", "rman", "backup failed", "no backup", "3041", "rpo", "restore", "archive"],
    causes: [
      "Backup destination out of space or permission changed",
      "Service account password rotated, so the job fails",
      "Backup window overlapping heavy maintenance",
      "Recovery model changed, so log backups no longer exist",
      "Network share unavailable"
    ],
    checks: {
      sqlserver: [
        { title: "Last full, differential and log backup per database", type: "SQL",
          code: "SELECT d.name AS database_name,\n  MAX(CASE WHEN b.type = 'D' THEN b.backup_finish_date END) AS last_full,\n  MAX(CASE WHEN b.type = 'I' THEN b.backup_finish_date END) AS last_diff,\n  MAX(CASE WHEN b.type = 'L' THEN b.backup_finish_date END) AS last_log\nFROM sys.databases d\nLEFT JOIN msdb.dbo.backupset b ON b.database_name = d.name\nWHERE d.name <> 'tempdb'\nGROUP BY d.name\nORDER BY d.name;" }
      ],
      oracle: [
        { title: "Recent RMAN jobs and their status", type: "SQL",
          code: "SELECT start_time, end_time, status, input_type, ROUND(output_bytes / 1024 / 1024) AS output_mb\nFROM v$rman_backup_job_details\nORDER BY start_time DESC\nFETCH FIRST 10 ROWS ONLY;" }
      ],
      postgres: [
        { title: "WAL archiving health", type: "SQL",
          code: "SELECT archived_count, last_archived_wal, last_archived_time,\n  failed_count, last_failed_wal, last_failed_time\nFROM pg_stat_archiver;" }
      ],
      mysql: [
        { title: "Newest backup files (OS shell)", type: "Shell",
          code: "ls -lt <backup_dir> | head\n# Windows: Get-ChildItem <backup_dir> | Sort-Object LastWriteTime -Descending | Select-Object -First 5" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Read the failed job's error and check the destination",
        steps: ["Confirm the destination has free space and the service account can write to it."] },
      { risk: "Caution", title: "Run a manual backup now",
        steps: ["Use a new file name so the existing good backups are not overwritten."],
        code: "BACKUP DATABASE [<db>] TO DISK = N'<path>\\<db>_full.bak' WITH COMPRESSION, CHECKSUM, STATS = 10;" },
      { risk: "Caution", title: "Verify the backup file is readable",
        steps: ["A verify is a basic check only. A real test is a restore to a test server, scheduled regularly."],
        code: "RESTORE VERIFYONLY FROM DISK = N'<path>\\<db>_full.bak' WITH CHECKSUM;" },
      { risk: "DBA approval", title: "Repair the backup chain",
        steps: ["Example: after a switch to full recovery, a new full backup must be taken before log backups can run."] }
    ],
    escalate: "Escalate as Critical when the last good backup is older than your RPO (maximum acceptable data loss)."
  },

  /* ------------------------------------------------------------------ MAINTENANCE & CORRUPTION */
  {
    id: "bkp-corrupt",
    title: "Suspected data corruption",
    engines: ["all"],
    category: "Maintenance & Corruption",
    severity: "Critical",
    summary: "Pages or blocks fail checksum or consistency checks, or queries fail on specific rows. Treat as urgent: stop repeating the failing operation, keep evidence, and plan a restore from a known good backup.",
    symptoms: [
      "Errors that mention checksum, torn page, bad block or invalid page",
      "Queries fail on specific rows or tables",
      "A consistency check reports errors"
    ],
    errors: [
      "SQL Server: Error 823, 824 or 825 (I/O or page read errors); DBCC CHECKDB reports errors",
      "Oracle: ORA-01578 (Oracle data block corrupted)",
      "PostgreSQL: invalid page in block; page verification failed, calculated checksum does not match",
      "MySQL: ERROR 1194 (Table is marked as crashed and should be repaired)"
    ],
    tags: ["corruption", "corrupt", "checksum", "torn page", "bad block", "checkdb", "823", "824", "825", "ora-01578", "1194"],
    causes: [
      "Storage or controller hardware failure",
      "Crash or power loss during a write",
      "Filesystem bugs or snapshots taken without quiescing the database",
      "Faulty memory"
    ],
    checks: {
      sqlserver: [
        { title: "Pages SQL Server has flagged as suspect", type: "SQL",
          code: "SELECT DB_NAME(database_id) AS db, file_id, page_id, event_type, error_count, last_update_date\nFROM msdb.dbo.suspect_pages;" },
        { title: "Consistency check (heavy: run off-peak or on a restored copy)", type: "SQL",
          code: "DBCC CHECKDB ('<db>') WITH NO_INFOMSGS, ALL_ERRORMSGS;" }
      ],
      oracle: [
        { title: "Known corrupt blocks", type: "SQL",
          code: "SELECT file#, block#, blocks, corruption_type FROM v$database_block_corruption;" }
      ],
      postgres: [
        { title: "Checksum failures (requires data checksums enabled, PostgreSQL 12+)", type: "SQL",
          code: "SELECT datname, checksum_failures, checksum_last_failure\nFROM pg_stat_database;" }
      ],
      mysql: [
        { title: "Check a table for corruption", type: "SQL", code: "CHECK TABLE <table> EXTENDED;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Preserve evidence and stop the damage",
        steps: [
          "Record the exact errors and affected objects. Do not run repair commands blindly.",
          "If storage allows, keep a copy of the current files as evidence. Do not overwrite the last good backup."
        ] },
      { risk: "Caution", title: "Restore only the damaged pages or blocks, if your edition supports it",
        steps: ["SQL Server Enterprise: page restore. Oracle: block recovery from RMAN backups."],
        code: "-- Oracle example\nRMAN> BLOCKRECOVER DATAFILE <file#> BLOCK <block#>;" },
      { risk: "DBA approval", title: "Repair (last resort, can lose data)",
        steps: [
          "SQL Server REPAIR_ALLOW_DATA_LOSS needs single-user mode and accepts data loss. Restore from backup first if at all possible.",
          "MySQL: REPAIR TABLE applies to MyISAM. For InnoDB, export the unaffected rows."
        ],
        code: "ALTER DATABASE [<db>] SET SINGLE_USER;\nDBCC CHECKDB ('<db>', REPAIR_ALLOW_DATA_LOSS);" },
      { risk: "Caution", title: "Find and fix the root cause",
        steps: ["Check storage controller and array logs, host memory errors, antivirus or snapshot tools touching database files, and OS filesystem errors (chkdsk in a window)."] }
    ],
    escalate: "Escalate immediately to the DBA lead and storage team. Corruption can spread into backups and replicas."
  },

  {
    id: "maint-job",
    title: "Scheduled or agent job failed",
    engines: ["all"],
    category: "Maintenance & Corruption",
    severity: "Medium",
    summary: "A scheduled job (backup, index maintenance, ETL, purge, statistics update) stopped with an error. Repeated failures usually come from one root cause.",
    symptoms: [
      "Job failure email or alert",
      "Downstream data is missing or stale",
      "Job shows as running for far too long"
    ],
    errors: [
      "SQL Server Agent: 'The job failed' with the step message in job history",
      "Oracle: scheduler job state FAILED, with details in additional_info",
      "PostgreSQL (pg_cron): job status failed in cron.job_run_details",
      "MySQL: event status SLAVESIDE_DISABLED, or an event error in the error log"
    ],
    tags: ["job", "agent", "scheduler", "cron", "event", "failed job", "etl", "maintenance plan"],
    causes: [
      "Service account password changed",
      "Disk full or out of space",
      "Object dropped or renamed",
      "Job overlapping with another job and blocking it",
      "Job timeout"
    ],
    checks: {
      sqlserver: [
        { title: "Recent failed job steps", type: "SQL",
          code: "SELECT j.name AS job_name, h.step_id, h.step_name, h.run_date, h.run_time, h.message\nFROM msdb.dbo.sysjobhistory h\nJOIN msdb.dbo.sysjobs j ON j.job_id = h.job_id\nWHERE h.run_status = 0\nORDER BY h.run_date DESC, h.run_time DESC;" }
      ],
      oracle: [
        { title: "Failed scheduler jobs", type: "SQL",
          code: "SELECT owner, job_name, status, error#, additional_info, log_date\nFROM dba_scheduler_job_run_details\nWHERE status = 'FAILED'\nORDER BY log_date DESC\nFETCH FIRST 20 ROWS ONLY;" }
      ],
      postgres: [
        { title: "Failed pg_cron jobs (if pg_cron is installed)", type: "SQL",
          code: "SELECT jobid, runid, status, return_message, start_time\nFROM cron.job_run_details\nWHERE status = 'failed'\nORDER BY start_time DESC\nLIMIT 20;" }
      ],
      mysql: [
        { title: "Event scheduler state and event status", type: "SQL",
          code: "SHOW VARIABLES LIKE 'event_scheduler';\nSELECT event_schema, event_name, status, last_executed\nFROM information_schema.events;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Read the failing step message and run the step by hand",
        steps: ["Run it with the same account and database context to reproduce the error."] },
      { risk: "Caution", title: "Fix the root cause, then re-run the job",
        steps: ["Typical fixes: update the service account credential, free disk, restore a dropped object, or move an overlapping schedule."] },
      { risk: "Caution", title: "Do not keep re-running a failing purge or maintenance job",
        steps: ["It can make things worse, for example by holding locks or filling the log again."] },
      { risk: "DBA approval", title: "Disable the job temporarily",
        steps: ["Disable only with a note in the change log and a re-enable date."] }
    ],
    escalate: "Escalate if the job feeds a business process with a deadline, or if the same job failed more than twice."
  },

  {
    id: "maint-invalid",
    title: "Invalid or broken objects after an upgrade, patch or deployment",
    engines: ["oracle", "postgres", "sqlserver", "mysql"],
    category: "Maintenance & Corruption",
    severity: "High",
    summary: "After an upgrade, patch or deployment, procedures, views or packages can be invalid because they reference objects that changed. They fail when used, even though the code is present.",
    symptoms: [
      "Errors start right after a deployment or patch",
      "Some procedures or views fail while others work",
      "A compile or validation step fails"
    ],
    errors: [
      "Oracle: ORA-04063 (view or procedure has errors), ORA-04045, ORA-00942 on objects that look valid",
      "SQL Server: Error 208 (Invalid object name)",
      "PostgreSQL: ERROR: relation does not exist; ERROR 2BP01 (other objects depend on it)",
      "MySQL: view references invalid table or column"
    ],
    tags: ["invalid", "broken view", "compile", "deployment", "upgrade", "patch", "ora-04063", "208", "utlrp"],
    causes: [
      "Object dropped or renamed in the wrong deployment order",
      "Missing grant or synonym after an upgrade",
      "Syntax or feature removed in the new version",
      "Deployment script failed part way through"
    ],
    checks: {
      oracle: [
        { title: "Invalid objects by owner and type", type: "SQL",
          code: "SELECT owner, object_type, object_name\nFROM dba_objects\nWHERE status = 'INVALID'\nORDER BY owner, object_type, object_name;" }
      ],
      sqlserver: [
        { title: "Objects changed in the last 7 days (compare with the deployment time)", type: "SQL",
          code: "SELECT SCHEMA_NAME(schema_id) AS schema_name, name, type_desc, modify_date\nFROM sys.objects\nWHERE is_ms_shipped = 0 AND modify_date > DATEADD(DAY, -7, GETDATE())\nORDER BY modify_date DESC;" }
      ],
      postgres: [
        { title: "Test each suspect view (returns no rows, but errors if broken)", type: "SQL",
          code: "SELECT * FROM <schema>.<view> LIMIT 0;" }
      ],
      mysql: [
        { title: "Test each suspect view", type: "SQL", code: "SELECT * FROM <view> LIMIT 0;" }
      ]
    },
    fixes: [
      { risk: "Safe", title: "Get the first real error and the missing dependency",
        steps: ["Run the object by hand. The first error names the missing table, column or grant."] },
      { risk: "Caution", title: "Oracle: recompile invalid objects",
        steps: ["Run as SYS in SQL*Plus, then check the invalid list again."],
        code: "SQL> @?/rdbms/admin/utlrp.sql" },
      { risk: "Caution", title: "SQL Server: refresh module definitions",
        steps: ["Refresh each affected procedure or view after the dependency is restored."],
        code: "EXEC sp_refreshsqlmodule N'dbo.<procedure>';\nEXEC sp_refreshview N'dbo.<view>';" },
      { risk: "Caution", title: "Recreate a broken view from source control",
        steps: ["Use the version-controlled definition, not a guess from memory."] },
      { risk: "DBA approval", title: "Roll back the deployment",
        steps: ["Often safer than patching live objects one by one. Decide with the release owner."] }
    ],
    escalate: "Escalate to the release owner if many objects are invalid. A rollback may be safer than piecemeal fixes."
  }
];
