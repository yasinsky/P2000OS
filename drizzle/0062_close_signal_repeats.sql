-- One-off cleanup (approved by the owner) for Oneflow, Docusign, European Commission and PandaDoc: their review
-- queues held proposals that restate signals already accepted (daily re-reads of unchanged pages). Close them as duplicates of the
-- signal each one matched, then finish the sets that have nothing left to review.
UPDATE ci_signals
SET state = 'rejected', rejection_reason = 'duplicate', merged_into_id = matches_signal_id,
    reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE company_id IN ('b5122012-0c9f-466e-86e4-0cc866c597eb','c705d357-89ed-48c9-aacc-55e64dada31d','21ab33a2-2f67-4bbb-a8b0-e7e2498ba982','10b4ee16-c924-4c96-9104-8b20a852c6f3')
  AND state = 'proposed'
  AND matches_signal_id IS NOT NULL;
--> statement-breakpoint
UPDATE ci_operations
SET state = 'succeeded', stage = 'completed',
    message = 'Closed: proposals restated signals already accepted.',
    completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE company_id IN ('b5122012-0c9f-466e-86e4-0cc866c597eb','c705d357-89ed-48c9-aacc-55e64dada31d','21ab33a2-2f67-4bbb-a8b0-e7e2498ba982','10b4ee16-c924-4c96-9104-8b20a852c6f3')
  AND operation_type = 'signal_extraction'
  AND state = 'awaiting_review'
  AND NOT EXISTS (SELECT 1 FROM ci_signals s WHERE s.operation_id = ci_operations.id AND s.state = 'proposed');
