import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { buildProjectZip, collectProjectFiles } from "./projectPackager.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV === "production";
const PORT = isProduction && process.env.PORT ? Number(process.env.PORT) : 3000;

function createAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing in the server environment.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

const bboxSchema = {
  type: Type.OBJECT,
  properties: {
    xMin: {
      type: Type.NUMBER,
      description: "Left edge of bounding box (0-100 percentage of image width).",
    },
    yMin: {
      type: Type.NUMBER,
      description: "Top edge of bounding box (0-100 percentage of image height).",
    },
    xMax: {
      type: Type.NUMBER,
      description: "Right edge of bounding box (0-100 percentage of image width).",
    },
    yMax: {
      type: Type.NUMBER,
      description: "Bottom edge of bounding box (0-100 percentage of image height).",
    },
  },
  required: ["xMin", "yMin", "xMax", "yMax"],
};

const pointSchema = {
  type: Type.OBJECT,
  properties: {
    x: { type: Type.NUMBER, description: "Horizontal percentage 0 to 100." },
    y: { type: Type.NUMBER, description: "Vertical percentage 0 to 100." },
  },
  required: ["x", "y"],
};

const analysisSchema = {
  type: Type.OBJECT,
  properties: {
    isValidGameplay: {
      type: Type.BOOLEAN,
      description:
        "True if the image shows a soccer/football video game or match scene (such as Dream League Soccer). False if it is unrelated.",
    },
    invalidReasonBn: {
      type: Type.STRING,
      description:
        "If isValidGameplay is false, a polite message in Bengali explaining that a Dream League Soccer gameplay screenshot is needed.",
    },
    ourTeamColor: {
      type: Type.STRING,
      description: "Detected jersey color of the user's team (e.g., Red & White).",
    },
    opponentTeamColor: {
      type: Type.STRING,
      description: "Detected jersey color of the opponent team (e.g., Blue).",
    },
    attackDirection: {
      type: Type.STRING,
      description:
        "One of: left_to_right, right_to_left, towards_goal, unclear",
    },
    pitchSegmentation: {
      type: Type.OBJECT,
      description:
        "Semantic segmentation of the visible playable grass football pitch in 0-100% image coordinates, excluding stands, ad boards, and HUD overlays.",
      properties: {
        polygon: {
          type: Type.ARRAY,
          description:
            "4 to 8 clockwise vertices tracing the visible playable green pitch boundary (touchlines, goal lines, or viewport edges where turf fills the frame).",
          items: pointSchema,
        },
        penaltyBoxPolygon: {
          type: Type.ARRAY,
          description:
            "Optional 4 clockwise vertices tracing the visible penalty area lines if clearly visible on screen; empty array otherwise.",
          items: pointSchema,
        },
        coveragePercent: {
          type: Type.NUMBER,
          description:
            "Estimated percentage (0-100) of the frame area occupied by the playable grass pitch.",
        },
        cameraAngle: {
          type: Type.STRING,
          description:
            "One of: broadcast_wide, tele_angled, goal_line, close_up",
        },
      },
      required: ["polygon", "coveragePercent", "cameraAngle"],
    },
    ball: {
      type: Type.OBJECT,
      properties: {
        x: {
          type: Type.NUMBER,
          description: "Ball horizontal center as percentage 0 to 100 from left edge.",
        },
        y: {
          type: Type.NUMBER,
          description: "Ball vertical center as percentage 0 to 100 from top edge.",
        },
        bbox: {
          ...bboxSchema,
          description: "Tight bounding box enclosing the football in 0-100% image space.",
        },
        confidence: {
          type: Type.NUMBER,
          description: "Detection confidence score from 50 to 99.",
        },
        carrier: {
          type: Type.STRING,
          description: "Who currently controls or is closest to the ball: ours, opponent, or loose.",
        },
        pitchZone: {
          type: Type.STRING,
          description:
            "Tactical zone of the ball, e.g., Opponent Penalty Arc, Right Wing Final Third, Own Defensive Third, Central Midfield.",
        },
      },
      required: ["x", "y", "bbox", "confidence", "carrier", "pitchZone"],
    },
    players: {
      type: Type.ARRAY,
      description:
        "All clearly visible players on the pitch (aim for 6 to 18 players) with tight full-body bounding boxes.",
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          trackId: {
            type: Type.STRING,
            description:
              "Consistent tracking identifier across frames, e.g. OUR-09, OUR-07, OPP-04, GK-OUR, GK-OPP.",
          },
          team: {
            type: Type.STRING,
            description: "One of: ours, opponent, goalkeeper_ours, goalkeeper_opponent",
          },
          role: {
            type: Type.STRING,
            description: "Short football position role like GK, CB, LB, RB, CM, CAM, LW, RW, ST.",
          },
          label: {
            type: Type.STRING,
            description: "Visible player name/number (e.g., Lucas #9) or concise role label.",
          },
          x: {
            type: Type.NUMBER,
            description: "Player center horizontal position as percentage 0 to 100 from left edge.",
          },
          y: {
            type: Type.NUMBER,
            description: "Player center vertical position as percentage 0 to 100 from top edge.",
          },
          bbox: {
            ...bboxSchema,
            description:
              "Tight bounding box enclosing the player's full body from head to boots in 0-100% image coordinates.",
          },
          confidence: {
            type: Type.NUMBER,
            description: "Detection confidence score from 55 to 99.",
          },
          hasBall: { type: Type.BOOLEAN },
          isControlled: {
            type: Type.BOOLEAN,
            description:
              "True if this player has the active selection arrow/ring or is controlling the ball for our team.",
          },
          markingStatus: {
            type: Type.STRING,
            description: "One of: free, marked, pressing",
          },
        },
        required: [
          "id",
          "trackId",
          "team",
          "role",
          "label",
          "x",
          "y",
          "bbox",
          "confidence",
          "hasBall",
          "isControlled",
          "markingStatus",
        ],
      },
    },
    matchSituation: {
      type: Type.OBJECT,
      properties: {
        phase: {
          type: Type.STRING,
          description: "One of: attacking, counter_attack, build_up, defending, set_piece",
        },
        summaryEn: {
          type: Type.STRING,
          description: "Concise 1-sentence tactical summary in English.",
        },
        summaryBn: {
          type: Type.STRING,
          description: "Clear 2-sentence summary of the current match situation in natural Bengali.",
        },
        pressureLevel: {
          type: Type.STRING,
          description: "One of: low, medium, high",
        },
        keyObservationBn: {
          type: Type.STRING,
          description: "Short Bengali phrase highlighting the key space, threat, or passing lane.",
        },
      },
      required: ["phase", "summaryEn", "summaryBn", "pressureLevel", "keyObservationBn"],
    },
    recommendation: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: "Must be strictly one of: PASS, THROUGH_PASS, SHOOT, DRIBBLE, DEFEND",
        },
        actionLabelBn: {
          type: Type.STRING,
          description:
            "Bengali label for the recommended action, e.g., 'থ্রু পাস দিন (Through Pass)', 'শট নিন (Shoot)', 'পাস দিন (Pass)', 'ড্রিবল করুন (Dribble)', or 'ডিফেন্ড করুন (Defend)'.",
        },
        dlsButtonHint: {
          type: Type.STRING,
          description:
            "Dream League Soccer touch control hint, e.g., 'Tap B (Short Pass)', 'Tap C (Lofted Through) or B', 'Press A (Power Shot)', 'Use Joystick + Sprint', 'Hold B (Press) / Tap C (Switch)'.",
        },
        confidence: {
          type: Type.NUMBER,
          description: "Confidence score between 50 and 99.",
        },
        targetCoordinates: {
          type: Type.OBJECT,
          description:
            "Start and end percentage coordinates (0-100) for drawing the tactical arrow on the screenshot.",
          properties: {
            fromX: { type: Type.NUMBER },
            fromY: { type: Type.NUMBER },
            toX: { type: Type.NUMBER },
            toY: { type: Type.NUMBER },
          },
          required: ["fromX", "fromY", "toX", "toY"],
        },
        explanationBn: {
          type: Type.STRING,
          description:
            "Clear, natural Bengali explanation (3 to 4 sentences) explaining why this exact decision is best based on ball location, teammates, open space, and opponent defenders.",
        },
        stepByStepBn: {
          type: Type.ARRAY,
          description: "2 to 3 short, practical bullet steps in Bengali telling the player how to execute it.",
          items: { type: Type.STRING },
        },
        alternativeAction: {
          type: Type.STRING,
          description: "Backup action: one of PASS, THROUGH_PASS, SHOOT, DRIBBLE, DEFEND.",
        },
        alternativeReasonBn: {
          type: Type.STRING,
          description: "1 to 2 sentences in Bengali explaining when to choose the backup option.",
        },
      },
      required: [
        "action",
        "actionLabelBn",
        "dlsButtonHint",
        "confidence",
        "targetCoordinates",
        "explanationBn",
        "stepByStepBn",
        "alternativeAction",
        "alternativeReasonBn",
      ],
    },
  },
  required: [
    "isValidGameplay",
    "ourTeamColor",
    "opponentTeamColor",
    "attackDirection",
    "pitchSegmentation",
    "ball",
    "players",
    "matchSituation",
    "recommendation",
  ],
};

function clampPct(n: unknown, fallback = 50): number {
  const num = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Number(num.toFixed(2))));
}

function computePolygonAreaPct(points: Array<{ x: number; y: number }>): number {
  if (points.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    area += points[i].x * points[j].y - points[j].x * points[i].y;
  }
  return Math.min(100, Math.max(0, Math.round((Math.abs(area) / 2) / 100)));
}

function sanitizeBbox(
  rawBbox: { xMin?: number; yMin?: number; xMax?: number; yMax?: number } | undefined,
  centerX: number,
  centerY: number,
  defaultHalfW: number,
  defaultHalfH: number
) {
  let xMin = clampPct(rawBbox?.xMin, centerX - defaultHalfW);
  let yMin = clampPct(rawBbox?.yMin, centerY - defaultHalfH);
  let xMax = clampPct(rawBbox?.xMax, centerX + defaultHalfW);
  let yMax = clampPct(rawBbox?.yMax, centerY + defaultHalfH);

  if (xMax <= xMin + 0.5) {
    xMin = clampPct(centerX - defaultHalfW);
    xMax = clampPct(centerX + defaultHalfW);
  }
  if (yMax <= yMin + 0.5) {
    yMin = clampPct(centerY - defaultHalfH);
    yMax = clampPct(centerY + defaultHalfH);
  }
  return { xMin, yMin, xMax, yMax };
}

function normalizeAnalysisPayload(raw: Record<string, any>) {
  const rawPitch = raw.pitchSegmentation || {};
  const rawPoly = Array.isArray(rawPitch.polygon) ? rawPitch.polygon : [];
  const polygon =
    rawPoly.length >= 3
      ? rawPoly.map((pt: any) => ({
          x: clampPct(pt?.x, 50),
          y: clampPct(pt?.y, 50),
        }))
      : [
          { x: 4, y: 22 },
          { x: 96, y: 22 },
          { x: 98, y: 94 },
          { x: 2, y: 94 },
        ];

  const penaltyBoxPolygon = Array.isArray(rawPitch.penaltyBoxPolygon)
    ? rawPitch.penaltyBoxPolygon
        .filter((pt: any) => pt && typeof pt.x === "number" && typeof pt.y === "number")
        .map((pt: any) => ({ x: clampPct(pt.x), y: clampPct(pt.y) }))
    : [];

  const computedArea = computePolygonAreaPct(polygon);
  const rawCoverage = Number(rawPitch.coveragePercent);
  const coveragePercent =
    Number.isFinite(rawCoverage) && rawCoverage >= 15 && rawCoverage <= 100
      ? Math.round(rawCoverage)
      : computedArea > 10
        ? computedArea
        : 68;

  const ballX = clampPct(raw.ball?.x, 50);
  const ballY = clampPct(raw.ball?.y, 50);
  const ballBbox = sanitizeBbox(raw.ball?.bbox, ballX, ballY, 1.4, 2.2);

  const players = Array.isArray(raw.players)
    ? raw.players.map((p: any, idx: number) => {
        const px = clampPct(p?.x, 50);
        const py = clampPct(p?.y, 50);
        const bbox = sanitizeBbox(p?.bbox, px, py, 2.3, 6.2);
        const syncedX = Number(((bbox.xMin + bbox.xMax) / 2).toFixed(2));
        const syncedY = Number(((bbox.yMin + bbox.yMax) / 2).toFixed(2));
        const teamPrefix =
          p?.team === "opponent" || p?.team === "goalkeeper_opponent"
            ? "OPP"
            : "OUR";
        return {
          ...p,
          id: p?.id || `player-${idx + 1}`,
          trackId: p?.trackId || `${teamPrefix}-${String(idx + 1).padStart(2, "0")}`,
          x: Number.isFinite(px) ? px : syncedX,
          y: Number.isFinite(py) ? py : syncedY,
          bbox,
          confidence:
            typeof p?.confidence === "number" && Number.isFinite(p.confidence)
              ? Math.max(50, Math.min(99, Math.round(p.confidence)))
              : 88,
        };
      })
    : [];

  return {
    ...raw,
    pitchSegmentation: {
      polygon,
      penaltyBoxPolygon,
      coveragePercent,
      cameraAngle: rawPitch.cameraAngle || "broadcast_wide",
    },
    ball: {
      ...raw.ball,
      x: ballX,
      y: ballY,
      bbox: ballBbox,
      confidence:
        typeof raw.ball?.confidence === "number" && Number.isFinite(raw.ball.confidence)
          ? Math.max(50, Math.min(99, Math.round(raw.ball.confidence)))
          : 91,
    },
    players,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "20mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get("/api/project-export.zip", (_req: Request, res: Response) => {
    try {
      const { zipBuffer } = buildProjectZip(__dirname);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="dls-ai-assistant-project.zip"'
      );
      res.setHeader("Content-Length", String(zipBuffer.length));
      res.setHeader("Cache-Control", "no-store");
      res.send(zipBuffer);
    } catch (err) {
      console.error("Project ZIP export failed:", err);
      res.status(500).json({ error: "Failed to build project ZIP archive." });
    }
  });

  app.get("/api/project-export/files", (_req: Request, res: Response) => {
    try {
      const files = collectProjectFiles(__dirname);
      const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
      res.setHeader("Cache-Control", "no-store");
      res.json({
        projectName: "dls-ai-assistant",
        fileCount: files.length,
        totalBytes,
        files: files.map((f) => ({
          path: f.path,
          category: f.category,
          sizeBytes: f.sizeBytes,
          isBinary: f.isBinary,
          content: f.content,
        })),
      });
    } catch (err) {
      console.error("Project file listing failed:", err);
      res.status(500).json({ error: "Failed to collect project files." });
    }
  });

  app.post("/api/analyze-screenshot", async (req: Request, res: Response) => {
    try {
      const {
        imageBase64,
        mimeType,
        ourTeamColorHint,
        attackDirectionHint,
        frameIndex,
        totalFrames,
        timestampLabel,
        previousBaselineSummary,
      } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        ourTeamColorHint?: string;
        attackDirectionHint?: string;
        frameIndex?: number;
        totalFrames?: number;
        timestampLabel?: string;
        previousBaselineSummary?: string;
      };

      if (!imageBase64 || typeof imageBase64 !== "string") {
        res.status(400).json({ error: "Screenshot image data is required." });
        return;
      }

      const safeMimeType =
        typeof mimeType === "string" && mimeType.startsWith("image/")
          ? mimeType
          : "image/jpeg";

      const ai = createAiClient();

      const hintLines: string[] = [];
      if (ourTeamColorHint && ourTeamColorHint !== "auto") {
        hintLines.push(`User hint — Our team jersey color: ${ourTeamColorHint}.`);
      } else {
        hintLines.push(
          "Identify which team is the user's team by looking for DLS player indicator arrows/rings, HUD team color, or active ball carrier when unclear."
        );
      }
      if (attackDirectionHint && attackDirectionHint !== "auto") {
        hintLines.push(`User hint — Our attacking direction: ${attackDirectionHint}.`);
      }
      if (typeof frameIndex === "number" && typeof totalFrames === "number") {
        hintLines.push(
          `Frame sequence context: Frame ${frameIndex + 1} of ${totalFrames}${
            timestampLabel ? ` (${timestampLabel})` : ""
          }.`
        );
      }
      if (previousBaselineSummary) {
        hintLines.push(
          `Previous frame visual baseline (keep consistent trackId labels for matching players across frames): ${previousBaselineSummary}`
        );
      }

      const systemInstruction = [
        "You are DLS AI Assistant, an expert computer-vision segmentation and tactical football analyst for Dream League Soccer (DLS) gameplay frames.",
        "For EVERY frame, establish a precise visual baseline by performing full object & pitch segmentation:",
        "1. PITCH SEGMENTATION: Trace the visible playable green grass pitch polygon (4-8 clockwise vertices in 0-100% image space) excluding stadium stands, crowd, ad boards, and HUD overlays. Also trace the penalty box polygon if visible and compute coveragePercent.",
        "2. BALL BOUNDING BOX: Segment the football with exact center (x, y), tight bounding box (xMin, yMin, xMax, yMax in 0-100%), and confidence score.",
        "3. PLAYER BOUNDING BOXES: Segment EVERY clearly visible player and goalkeeper on the pitch (ours and opponents) with tight full-body bounding boxes (head to boots: xMin, yMin, xMax, yMax in 0-100%), center (x, y), consistent trackId (e.g., OUR-09, OPP-04, GK-OUR), role, marking status, and confidence score.",
        "4. TACTICAL RECOMMENDATION: Analyze the match situation and choose the single best tactical action strictly from: PASS, THROUGH_PASS, SHOOT, DRIBBLE, or DEFEND, with accurate targetCoordinates (fromX, fromY -> toX, toY).",
        "5. BENGALI EXPLANATION: Explain the decision clearly in natural, accurate Bengali (বাংলা) using football terms Bengali DLS players naturally use (থ্রু পাস, বক্স, গোলকিপার, উইং, ডিফেন্ডার, ফাঁকা জায়গা) along with DLS touch controls (A, B, C, Joystick).",
      ].join("\n");

      const promptText = [
        "Segment the pitch polygon, the football bounding box, and every visible player bounding box on this Dream League Soccer frame, then return the tactical vision JSON.",
        ...hintLines,
        "Ensure all x, y, xMin, yMin, xMax, yMax values are accurate percentages (0 = left/top, 100 = right/bottom) tightly aligned to the visible objects in this exact frame.",
      ].join("\n");

      const callVisionModel = async (
        modelName: "gemini-4-hydrogen" | "gemini-3.1-flash-lite",
        thinkingLevel: ThinkingLevel
      ) => {
        return ai.models.generateContent({
          model: modelName,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: safeMimeType,
                  data: imageBase64,
                },
              },
              { text: promptText },
            ],
          },
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: analysisSchema,
            thinkingConfig: {
              thinkingLevel,
            },
          },
        });
      };

      let response;
      let modelUsed = "gemini-4-hydrogen";
      try {
        response = await callVisionModel("gemini-4-hydrogen", ThinkingLevel.MEDIUM);
      } catch (primaryErr: unknown) {
        const primaryStatus = (primaryErr as { status?: number })?.status;
        const primaryMsg = String((primaryErr as { message?: string })?.message || "");
        const isQuotaError =
          primaryStatus === 429 ||
          primaryMsg.includes("429") ||
          primaryMsg.includes("RESOURCE_EXHAUSTED");

        if (isQuotaError) {
          console.warn(
            "Primary model quota reached (429); trying gemini-3.1-flash-lite."
          );
          modelUsed = "gemini-3.1-flash-lite";
          response = await callVisionModel(
            "gemini-3.1-flash-lite",
            ThinkingLevel.LOW
          );
        } else {
          throw primaryErr;
        }
      }

      const rawText = response.text?.trim();
      if (!rawText) {
        res.status(502).json({ error: "AI vision model returned an empty response." });
        return;
      }

      const parsed = normalizeAnalysisPayload(JSON.parse(rawText));
      res.json({ analysis: parsed, modelUsed });
    } catch (error: unknown) {
      const errObj = error as { status?: number; message?: string };
      const rawMessage = String(errObj?.message || "");
      const status = typeof errObj?.status === "number" ? errObj.status : 500;

      if (
        status === 429 ||
        rawMessage.includes("429") ||
        rawMessage.includes("RESOURCE_EXHAUSTED")
      ) {
        console.warn("Gemini API rate limit / daily quota exceeded (429).");
        res.status(429).json({
          error:
            "Daily free-tier Gemini API quota exceeded. Please retry later or select a billing-enabled API key in Settings > Secrets.",
        });
        return;
      }

      if (
        status === 403 ||
        status === 400 ||
        rawMessage.includes("API_KEY_INVALID") ||
        rawMessage.includes("PERMISSION_DENIED")
      ) {
        console.warn("Gemini API key validation error:", status);
        res.status(status).json({
          error:
            "Gemini API key is missing or invalid. Please check your key in Settings > Secrets.",
        });
        return;
      }

      console.error("Screenshot analysis error:", rawMessage || error);
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: "Failed to analyze the DLS screenshot. Please try again.",
      });
    }
  });

  const httpServer = http.createServer(app);

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr:
          process.env.DISABLE_HMR === "true" ? false : { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`DLS AI Assistant server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
