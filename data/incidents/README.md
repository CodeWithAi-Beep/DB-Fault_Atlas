# Field-contributed incidents

Practitioners add real troubleshooting experience here as JSON. `tools/build-incidents.ps1` checks every record and generates `js/incidents.js`, which the app loads with the built-in issues.

## How to contribute
1. Copy `_template.json` to a new file, for example `postgres-2026-q1.json`. Files starting with `_` are skipped.
2. Fill in every field. Use the exact engine id from `js/engines.js`.
3. Run `powershell -NoProfile -ExecutionPolicy Bypass -File tools\build-incidents.ps1`.
4. Fix anything it reports. Nothing is written until every record passes.

## Rules
- Describe the mechanism and the check, not the person. `contributor` is a team or role, never a name.
- Put no credentials, hostnames, customer names, or data from production in any field.
- Every fix needs a risk level: `Safe`, `Caution`, or `DBA approval`. Destructive steps must be `DBA approval`.
- `source` says where the knowledge came from: an internal incident class or a vendor documentation section by name. Do not paste copyrighted vendor text.
- Id format: `field-` followed by lowercase letters, digits and hyphens. Ids must be unique.
