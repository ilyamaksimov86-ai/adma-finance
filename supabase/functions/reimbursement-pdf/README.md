# Reimbursement PDF lifecycle

Each export is an immutable object in the private `exports` bucket:
`<authenticated-user-id>/reimbursements/<export-uuid>.pdf`. A 10-minute signed URL points to exactly this snapshot; receipt links embedded in downloaded PDFs expire after seven days. Expiring a signed URL does not remove its object or recall a downloaded PDF. A UUID collision must fail the upload, not replace an old export.

## Retention rollout gate

Unique keys mean storage grows until a separate lifecycle process is enabled. This change neither enables a sweeper nor grants new deletion privileges. The existing `storage_cleanup_queue` migration does not allow `exports`; do not widen it implicitly. Before rollout, assign an operator, approve the export retention period (suggested: 24 h, comfortably longer than link validity), confirm the bucket is private, and monitor backlog/bytes. Validate the policy on synthetic exports in staging first.

Preview the number and oldest creation time of eligible objects; this inventory is read-only and returns no user IDs, names or paths:

```sql
select count(*) as eligible_exports, min(created_at) as oldest_eligible
from storage.objects
where bucket_id = 'exports'
  and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/reimbursements/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]pdf$'
  and created_at < now() - interval '24 hours';
```

For a separately reviewed cleanup job: use the same positive bucket/key/age checks, a fixed cutoff per run, small bounded batches, and a dry-run by default. Recheck eligibility before each deletion; remove objects **only through the Storage API**, not SQL against storage metadata. Alert on a growing overdue count or repeated errors. Keep legacy `reimbursement-latest.pdf` and every unknown prefix outside this rule; inventory them separately and retire them only after the old deployment is stopped and its outstanding links have expired. Never scan/delete receipts, finance documents or backup blobs as part of export cleanup. An upload followed by a signing failure is also eligible only after that same grace period.
