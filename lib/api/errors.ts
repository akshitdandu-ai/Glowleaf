export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string = "error",
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "AppError";
  }
}
export const badRequest = (m: string, code = "bad_request", extra = {}) => new AppError(400, m, code, extra);
export const notFound = (m: string, code = "not_found") => new AppError(404, m, code);
