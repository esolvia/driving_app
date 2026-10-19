import { Router, type Request, type Response } from "express";
import { getCompanionPortraitFile } from "../lib/portraitStorage";

const router = Router();

/**
 * Generated companion portraits are app assets, not arbitrary user uploads.
 * Their opaque object names are intentionally readable without auth so native
 * Image components can request them without attaching a JWT.
 */
router.get(
  "/storage/objects/companion-portraits/*path",
  async (req: Request, res: Response) => {
    try {
      const rawPath = req.params.path;
      const suffix = Array.isArray(rawPath) ? rawPath.join("/") : rawPath;
      const file = getCompanionPortraitFile(`companion-portraits/${suffix}`);
      const [exists] = await file.exists();
      if (!exists) {
        res.status(404).json({ error: "Portrait not found" });
        return;
      }

      const [metadata] = await file.getMetadata();
      res.setHeader("Content-Type", metadata.contentType || "image/png");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      file.createReadStream()
        .on("error", (error: Error) => {
          req.log.error({ err: error }, "Error streaming companion portrait");
          if (!res.headersSent) {
            res.status(500).json({ error: "Could not load portrait" });
          } else {
            res.destroy(error);
          }
        })
        .pipe(res);
    } catch (error) {
      req.log.error({ err: error }, "Error serving companion portrait");
      res.status(404).json({ error: "Portrait not found" });
    }
  },
);

export default router;