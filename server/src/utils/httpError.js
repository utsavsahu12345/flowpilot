export class HttpError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code || 'ERROR';
    this.details = details;
  }
}

export const badRequest = (msg, code = 'BAD_REQUEST', details) => new HttpError(400, msg, code, details);
export const unauthorized = (msg = 'Not authenticated', code = 'UNAUTHORIZED') =>
  new HttpError(401, msg, code);
export const forbidden = (msg = 'Forbidden', code = 'FORBIDDEN') => new HttpError(403, msg, code);
export const notFound = (msg = 'Not found') => new HttpError(404, msg, 'NOT_FOUND');
export const conflict = (msg, code = 'CONFLICT') => new HttpError(409, msg, code);
export const unprocessable = (msg, code = 'UNPROCESSABLE') => new HttpError(422, msg, code);
