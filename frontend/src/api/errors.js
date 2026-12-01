/** Error thrown by every API call; mirrors the contract's { ok: false, error: { code, message, details } }. */
export class ApiError extends Error {
  constructor({ code = 'INTERNAL_ERROR', message = 'Unknown error', details = [] } = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.details = Array.isArray(details) ? details : []
  }
}
