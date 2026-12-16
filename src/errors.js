export class FlowError extends Error {
  constructor(message, { code = 'FLOW_ERROR', details, hint } = {}) {
    super(message);
    this.name = 'FlowError';
    this.code = code;
    if (details !== undefined) this.details = details;
    if (hint) this.hint = hint;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export function errorMessage(error) {
  if (!error) return 'Unknown error';
  if (typeof error === 'string') return error;
  return error.message || String(error);
}
