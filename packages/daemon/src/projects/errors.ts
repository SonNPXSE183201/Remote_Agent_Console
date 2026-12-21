export class HttpError extends Error {
  constructor(public statusCode: 400 | 403 | 404 | 413 | 422 | 500, message: string) {
    super(message);
    this.name = "HttpError";
  }
}
