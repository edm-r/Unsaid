// Deliberately accept event identifiers only. Never pass exceptions, URLs, tokens,
// query parameters, request bodies, private content or arbitrary driver messages.
type Event =
  | 'api_started' | 'api_start_failed' | 'api_stopped'
  | 'worker_started' | 'worker_start_failed' | 'worker_stopped'
  | 'worker_connection_failed' | 'worker_job_failed'
  | 'redis_connection_failed' | 'http_request_failed'
  | 'mail_worker_error' | 'mail_delivery_retry'
  | 'note_outbox_error' | 'note_outbox_delayed' | 'chat_worker_error' | 'media_purge_retry'
  | 'closure_reconciliation_retry' | 'closure_worker_error'
  | 'separation_reconciliation_retry' | 'separation_worker_error' | 'notifications_worker_error';

export function operationalLog(event: Event): void {
  process.stdout.write(`${JSON.stringify({ timestamp: new Date().toISOString(), event })}\n`);
}
