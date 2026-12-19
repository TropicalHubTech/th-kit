# @tropicalhub/kit-audit

## 1.0.0

### Major Changes

- First release. The ten `@tropicalhub/audit-*` packages in one, with a subpath for each environment: the same options, batches and stored records as `audit-core` 0.5.2, `audit-browser` 0.6.1, `audit-react` 0.2.4, `audit-solid` 0.5.4, `audit-node` 0.1.9, `audit-next` 0.1.9, `audit-transport-hubspot` 0.3.3, `audit-transport-file` 0.1.9, `audit-transport-otel` 0.2.4 and `audit-cli` 0.6.4. Frameworks and OpenTelemetry are optional peers, one `AUDIT_VERSION` takes the place of the three version constants, and `th-audit guide` shows one guide per area. What to change in a project: `skills/tropicalhub-kit-audit/references/migration.md`.
