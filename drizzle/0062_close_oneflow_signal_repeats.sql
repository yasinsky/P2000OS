-- One-off cleanup (approved by the owner): Oneflow's review queue held 36 proposals that restate
-- signals already accepted (daily re-reads of unchanged pages). Close them as duplicates of the
-- signal each one matched, then finish the sets that have nothing left to review.
UPDATE ci_signals
SET state = 'rejected', rejection_reason = 'duplicate', merged_into_id = matches_signal_id,
    reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE company_id = 'b5122012-0c9f-466e-86e4-0cc866c597eb'
  AND state = 'proposed'
  AND matches_signal_id IS NOT NULL;
--> statement-breakpoint
UPDATE ci_operations
SET state = 'succeeded', stage = 'completed',
    message = 'Closed: proposals restated signals already accepted.',
    completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE company_id = 'b5122012-0c9f-466e-86e4-0cc866c597eb'
  AND operation_type = 'signal_extraction'
  AND state = 'awaiting_review'
  AND NOT EXISTS (SELECT 1 FROM ci_signals s WHERE s.operation_id = ci_operations.id AND s.state = 'proposed');
