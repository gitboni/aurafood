export class DbFailure extends Error {
  constructor(message: string, public code = "LOCAL", public status = 400) {
    super(message);
  }
}
