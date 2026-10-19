import { Router, type IRouter } from "express";
import healthRouter from "./health";
import rageRouter from "./openai/rage";
import googleMapsRouter from "./maps/google";
import hazardsRouter from "./maps/hazards";
import camerasRouter from "./maps/cameras";
import cameraReportsRouter from "./maps/cameraReports";
import usersRouter from "./users";
import authRouter from "./auth";
import foursquareRouter from "./foursquare";
import companionRouter from "./companion";
import smsRouter from "./sms";
import clientCrashRouter from "./clientCrash";
import storageRouter from "./storage";

const router: IRouter = Router();

router.use(healthRouter);
router.use(rageRouter);
router.use(googleMapsRouter);
router.use(hazardsRouter);
router.use(camerasRouter);
router.use(cameraReportsRouter);
router.use(authRouter);
router.use(usersRouter);
router.use(foursquareRouter);
router.use(companionRouter);
router.use(smsRouter);
router.use(clientCrashRouter);
router.use(storageRouter);

// Dev-only: one-click E2E test session (skipped in production)
if (process.env.NODE_ENV !== 'production') {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const devRouter = require('./dev').default;
  router.use('/dev', devRouter);
}

export default router;
