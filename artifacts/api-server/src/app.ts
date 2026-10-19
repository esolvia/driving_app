import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import rejectDeletedAccount from "./middlewares/rejectDeletedAccount";

const app: Express = express();

// Trust exactly one proxy hop (Replit's ingress) so req.ip resolves to the
// real client IP from X-Forwarded-For rather than the proxy's own address.
// This is required for the in-memory rate limiters that key on req.ip.
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

app.use("/api", rejectDeletedAccount);
app.use("/api", router);

export default app;
