/** An audit failure. `permanent` failures are not retried (DNS gone, crawler blocked, 404...). */
export class AuditError extends Error {
  constructor(message, { permanent = false, code = 'AUDIT_ERROR' } = {}) {
    super(message);
    this.permanent = permanent;
    this.code = code;
  }
}
