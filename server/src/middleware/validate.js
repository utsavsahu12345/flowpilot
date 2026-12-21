import { badRequest } from '../utils/httpError.js';

/** Validates req[part] against a zod schema and replaces it with the parsed value. */
export const validate =
  (schema, part = 'body') =>
  (req, _res, next) => {
    const result = schema.safeParse(req[part] ?? {});
    if (!result.success) {
      const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return next(badRequest(details[0]?.message || 'Invalid input', 'VALIDATION_ERROR', details));
    }
    if (part === 'body') req.body = result.data;
    else req.validated = { ...(req.validated || {}), [part]: result.data };
    next();
  };
