import { Router, type Request, type Response, type NextFunction } from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import {
  getVerifiedUid,
  requireFirebaseAuth,
  type AuthenticatedRequest,
} from "./authMiddleware.ts";
import {
  clearOperations,
  getAggregateStats,
  getOperations,
  recordOperation,
} from "./operations.ts";
import {
  decodeImage,
  encodeImage,
  inspectImage,
  runDiagnostics,
  StegoError,
  type DecodeMode,
  type RegionBox,
  type StegoMode,
} from "./steganography.ts";

const MAX_UPLOAD_BYTES = 32 * 1024 * 1024; // 32 MB (matches gateway limit)

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = file.originalname.toLowerCase();
    const isImageMime = file.mimetype.startsWith("image/");
    const isImageExt = /\.(png|bmp|tiff|tif|jpg|jpeg|webp|gif|avif)$/i.test(ext);
    if (!isImageMime && !isImageExt) {
      cb(new StegoError("Uploaded file must be an image.", 400, "INVALID_FILE_TYPE"));
      return;
    }
    cb(null, true);
  },
});

function parseRegionBox(raw: unknown): RegionBox | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RegionBox>;
    if (
      typeof parsed.x === "number" &&
      typeof parsed.y === "number" &&
      typeof parsed.width === "number" &&
      typeof parsed.height === "number"
    ) {
      return {
        x: parsed.x,
        y: parsed.y,
        width: parsed.width,
        height: parsed.height,
      };
    }
  } catch {
    throw new StegoError("Invalid regionBox JSON payload.", 400, "INVALID_REGION");
  }
  throw new StegoError("regionBox must include numeric x, y, width, height.", 400, "INVALID_REGION");
}

function parseEncodeMode(raw: unknown): StegoMode {
  if (
    raw === "ai_spot" ||
    raw === "lsb" ||
    raw === "recommended" ||
    raw === "manual" ||
    raw === "adaptive"
  ) {
    return raw;
  }
  return "adaptive";
}

function parseDecodeMode(raw: unknown): DecodeMode {
  if (
    raw === "ai_spot" ||
    raw === "adaptive" ||
    raw === "recommended" ||
    raw === "manual" ||
    raw === "lsb" ||
    raw === "auto"
  ) {
    return raw;
  }
  return "auto";
}

async function handleInspectOrAnalyze(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const uid = getVerifiedUid(req);
    if (!req.file) {
      throw new StegoError("An image file is required.", 400, "MISSING_IMAGE");
    }
    const result = await inspectImage(req.file.buffer);
    recordOperation(uid, {
      type: "Analyze",
      filename: req.file.originalname,
      mode: result.analysisStatus,
      dimensions: `${result.imageInfo.width}×${result.imageInfo.height}`,
      payloadBytes: result.imageInfo.capacityBytes,
      psnrDb: null,
      suitabilityScore: result.meanSuitabilityScore,
      sha256: result.sha256,
      durationMs: result.durationMs,
      status: "Success",
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}

async function handleEncodeOrHide(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const uid = getVerifiedUid(req);
    if (!req.file) {
      throw new StegoError("A cover image file is required.", 400, "MISSING_IMAGE");
    }
    const message = typeof req.body?.message === "string" ? req.body.message : "";
    const passphrase =
      typeof req.body?.passphrase === "string" ? req.body.passphrase : "";
    const mode = parseEncodeMode(req.body?.mode);
    const regionBox = parseRegionBox(req.body?.regionBox);

    const result = await encodeImage({
      imageBuffer: req.file.buffer,
      originalFilename: req.file.originalname,
      message,
      passphrase,
      mode,
      regionBox,
    });

    recordOperation(uid, {
      type: "Embed",
      filename: result.suggestedFilename,
      mode: result.metrics.mode,
      dimensions: `${result.metrics.width}×${result.metrics.height}`,
      payloadBytes: result.metrics.messageBytes,
      psnrDb: result.metrics.psnrDb,
      suitabilityScore: null,
      sha256: result.sha256,
      durationMs: result.metrics.durationMs,
      status: "Success",
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
}

async function handleDecodeOrExtract(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const uid = getVerifiedUid(req);
    if (!req.file) {
      throw new StegoError("A stego image file is required.", 400, "MISSING_IMAGE");
    }
    const passphrase =
      typeof req.body?.passphrase === "string" ? req.body.passphrase : "";
    const mode = parseDecodeMode(req.body?.mode);
    const regionBox = parseRegionBox(req.body?.regionBox);

    const result = await decodeImage({
      imageBuffer: req.file.buffer,
      passphrase,
      mode,
      regionBox,
    });

    recordOperation(uid, {
      type: "Extract",
      filename: req.file.originalname,
      mode: result.mode,
      dimensions: `${result.imageInfo.width}×${result.imageInfo.height}`,
      payloadBytes: result.payloadBytes,
      psnrDb: null,
      suitabilityScore: null,
      sha256: result.sha256,
      durationMs: result.extractionTimeMs,
      status: "Success",
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
}

export function createApiRouter(appName: string): Router {
  const router = Router();

  // Public operational health & non-sensitive runtime diagnostics
  router.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: appName });
  });

  router.get("/api/diagnostics", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const diagnostics = await runDiagnostics(MAX_UPLOAD_BYTES);
      res.json(diagnostics);
    } catch (err) {
      next(err);
    }
  });

  router.get("/api/project-ppt", (_req: Request, res: Response) => {
    const candidates = [
      path.resolve(process.cwd(), "VAULT_Project_Summary.pptx"),
      path.resolve(process.cwd(), "frontend/public/VAULT_Project_Summary.pptx"),
      path.resolve(process.cwd(), "frontend/dist/VAULT_Project_Summary.pptx"),
    ];
    const pptPath = candidates.find((p) => fs.existsSync(p));
    if (!pptPath) {
      res.status(404).json({ error: "Presentation file not found." });
      return;
    }
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="VAULT_Project_Summary.pptx"'
    );
    res.sendFile(pptPath);
  });

  // Protected endpoint: verify Firebase ID token and return caller identity
  router.get("/api/me", requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.auth!;
    res.json({
      uid: user.uid,
      email: user.email,
      emailVerified: user.emailVerified,
      name: user.name,
    });
  });

  // Protected per-user operation history (strictly keyed by verified UID)
  router.get("/api/operations", requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = getVerifiedUid(req);
    res.json({
      operations: getOperations(uid),
      stats: getAggregateStats(uid),
    });
  });

  router.delete("/api/operations", requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = getVerifiedUid(req);
    clearOperations(uid);
    res.json({ ok: true, operations: [], stats: getAggregateStats(uid) });
  });

  // Protected steganography endpoints (original routes + alias routes preserved)
  router.post("/api/inspect", requireFirebaseAuth, upload.single("image"), handleInspectOrAnalyze);
  router.post("/api/analyze", requireFirebaseAuth, upload.single("image"), handleInspectOrAnalyze);

  router.post("/api/encode", requireFirebaseAuth, upload.single("image"), handleEncodeOrHide);
  router.post("/api/hide", requireFirebaseAuth, upload.single("image"), handleEncodeOrHide);

  router.post("/api/decode", requireFirebaseAuth, upload.single("image"), handleDecodeOrExtract);
  router.post("/api/extract", requireFirebaseAuth, upload.single("image"), handleDecodeOrExtract);

  return router;
}
