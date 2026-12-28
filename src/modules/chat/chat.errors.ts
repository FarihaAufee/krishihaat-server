export class ChatError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.name = "ChatError";
    this.status = status;
    this.code = code;
  }
}
