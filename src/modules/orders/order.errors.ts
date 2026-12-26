export class OrderError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.name = "OrderError";
    this.status = status;
    this.code = code;
  }
}
