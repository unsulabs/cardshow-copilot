import { randomBytes } from 'node:crypto';

export class ShopError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export const fail = {
  bad: (message, details) => new ShopError(400, 'invalid', message, details),
  forbidden: (message) => new ShopError(403, 'forbidden', message),
  notFound: (message) => new ShopError(404, 'not_found', message),
  conflict: (message, code = 'conflict') => new ShopError(409, code, message),
};

export const newId = (prefix) => prefix + '_' + randomBytes(6).toString('hex');
