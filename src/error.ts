/** Error which was caused by a {@linkcode fetch} request. */
export class ResponseError extends Error {
  response: Response;

  constructor(message: string, response: Response) {
    super(message);
    this.response = response;
    Object.defineProperty(this, "name", {
      value: "ResponseError",
      enumerable: false,
    });
  }
}
