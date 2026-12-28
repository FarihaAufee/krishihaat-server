import type { IncomingMessage, ServerResponse } from "node:http";
import { app } from "../src/server.js";

export const config = {
  api: {
    bodyParser: false,
  },
};

export default (req: IncomingMessage, res: ServerResponse): void => {
  app(req, res);
};
