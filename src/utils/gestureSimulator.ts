import type { DlsAnalysisResult, TacticalAction } from "../types/dls";
import type { DecisionEngineResult } from "./decisionEngine";

export type GestureActionType =
  | "PASS"
  | "SHOOT"
  | "DRIBBLE"
  | "DEFEND"
  | "GOAL";

export type ScreenResolutionId = "2400x1080" | "1920x1080" | "1280x720";

export type HumanizationPresetId = "casual" | "pro" | "fast" | "custom";

export interface HumanizationConfig {
  enabled: boolean;
  preset: HumanizationPresetId;
  reactionDelayMinMs: number;
  reactionDelayMaxMs: number;
  curveIntensityPct: number;
  tapJitterPx: number;
  durationVariancePct: number;
}

export const HUMANIZATION_PRESETS: Record<
  Exclude<HumanizationPresetId, "custom">,
  Omit<HumanizationConfig, "enabled" | "preset"> & { label: string }
> = {
  casual: {
    label: "Casual Human",
    reactionDelayMinMs: 165,
    reactionDelayMaxMs: 310,
    curveIntensityPct: 44,
    tapJitterPx: 11,
    durationVariancePct: 26,
  },
  pro: {
    label: "Pro Balanced",
    reactionDelayMinMs: 110,
    reactionDelayMaxMs: 225,
    curveIntensityPct: 32,
    tapJitterPx: 7,
    durationVariancePct: 18,
  },
  fast: {
    label: "Fast Reflex",
    reactionDelayMinMs: 75,
    reactionDelayMaxMs: 155,
    curveIntensityPct: 22,
    tapJitterPx: 5,
    durationVariancePct: 14,
  },
};

export const DEFAULT_HUMANIZATION_CONFIG: HumanizationConfig = {
  enabled: true,
  preset: "pro",
  reactionDelayMinMs: HUMANIZATION_PRESETS.pro.reactionDelayMinMs,
  reactionDelayMaxMs: HUMANIZATION_PRESETS.pro.reactionDelayMaxMs,
  curveIntensityPct: HUMANIZATION_PRESETS.pro.curveIntensityPct,
  tapJitterPx: HUMANIZATION_PRESETS.pro.tapJitterPx,
  durationVariancePct: HUMANIZATION_PRESETS.pro.durationVariancePct,
};

export interface ScreenResolution {
  id: ScreenResolutionId;
  label: string;
  width: number;
  height: number;
}

export const SCREEN_RESOLUTIONS: Record<ScreenResolutionId, ScreenResolution> = {
  "2400x1080": {
    id: "2400x1080",
    label: "2400 × 1080 (20:9 Mobile)",
    width: 2400,
    height: 1080,
  },
  "1920x1080": {
    id: "1920x1080",
    label: "1920 × 1080 (16:9 HD)",
    width: 1920,
    height: 1080,
  },
  "1280x720": {
    id: "1280x720",
    label: "1280 × 720 (720p)",
    width: 1280,
    height: 720,
  },
};

export const DLS_HUD_ANCHORS = {
  joystickCenter: { x: 14, y: 76, radius: 7.5 },
  buttonB: { x: 82, y: 78, label: "B (Pass / Press)" },
  buttonC: { x: 89, y: 63, label: "C (Through / Switch)" },
  buttonA: { x: 92, y: 78, label: "A (Shoot / Tackle)" },
} as const;

export interface SimulatedTouchStep {
  id: string;
  stepIndex: number;
  pointerId: 0 | 1;
  controlName: string;
  eventKind: "tap" | "hold" | "swipe";
  normStart: { x: number; y: number };
  normControl?: { x: number; y: number };
  normEnd: { x: number; y: number };
  curveWaypoints?: Array<{ x: number; y: number }>;
  pixelStart: { x: number; y: number };
  pixelControl?: { x: number; y: number };
  pixelEnd: { x: number; y: number };
  baseStartOffsetMs: number;
  startOffsetMs: number;
  baseDurationMs: number;
  durationMs: number;
  jitterOffsetPx: { dx: number; dy: number };
  adbCommand: string;
}

export interface GesturePlan {
  actionType: GestureActionType;
  subLabel: string;
  aimAngleDeg: number;
  humanizationApplied: boolean;
  humanizationConfig: HumanizationConfig;
  reactionDelayMs: number;
  activeTouchDurationMs: number;
  totalDurationMs: number;
  resolution: ScreenResolution;
  steps: SimulatedTouchStep[];
  adbScript: string;
  accessibilityServiceConfigJson: string;
  accessibilityKotlinSnippet: string;
}

export interface LiveTouchCursor {
  pointerId: 0 | 1;
  label: string;
  x: number;
  y: number;
  eventKind: "tap" | "hold" | "swipe";
  progress: number;
}

export interface ReactionWaitState {
  active: boolean;
  remainingMs: number;
  totalMs: number;
}

function clampPct(n: number, min = 2, max = 98): number {
  if (!Number.isFinite(n)) return 50;
  return Math.max(min, Math.min(max, Number(n.toFixed(2))));
}

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Bounded bell-shaped random in [-1, 1] approximating natural human thumb variance.
 */
function bellRandom(): number {
  const u = (Math.random() + Math.random() + Math.random()) / 3;
  return (u - 0.5) * 2;
}

function randomInRange(min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const t = (Math.random() + Math.random()) / 2;
  return Math.round(lo + (hi - lo) * t);
}

function toPixels(
  norm: { x: number; y: number },
  res: ScreenResolution
): { x: number; y: number } {
  return {
    x: Math.round((norm.x / 100) * res.width),
    y: Math.round((norm.y / 100) * res.height),
  };
}

function formatAdbCommand(
  kind: "tap" | "hold" | "swipe",
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  durationMs: number,
  controlPt?: { x: number; y: number }
): string {
  if (kind === "tap") {
    return `adb shell input tap ${p1.x} ${p1.y}`;
  }
  if (kind === "swipe" && controlPt) {
    return `adb shell input swipe ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${Math.round(
      durationMs
    )} # curve Q(${controlPt.x},${controlPt.y})`;
  }
  return `adb shell input swipe ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${Math.round(
    durationMs
  )}`;
}

export function mapDecisionToGestureAction(
  engine: DecisionEngineResult
): GestureActionType {
  if (engine.primaryAction === "SHOOT") {
    return engine.inShootingZone && engine.confidence >= 72 ? "GOAL" : "SHOOT";
  }
  if (
    engine.primaryAction === "PASS" ||
    engine.primaryAction === "THROUGH_PASS"
  ) {
    return "PASS";
  }
  if (engine.primaryAction === "DRIBBLE") return "DRIBBLE";
  return "DEFEND";
}

function computeGoalCornerTarget(
  analysis: DlsAnalysisResult,
  fallback: { toX: number; toY: number }
): { toX: number; toY: number } {
  const oppGk = analysis.players.find(
    (p) => p.team === "goalkeeper_opponent"
  );
  const dir = analysis.attackDirection;

  if (dir === "right_to_left") {
    const aimY = oppGk ? (oppGk.y > 50 ? 41 : 59) : 44;
    return { toX: 4, toY: aimY };
  }
  if (dir === "towards_goal") {
    const aimX = oppGk ? (oppGk.x > 50 ? 41 : 59) : 45;
    return { toX: aimX, toY: 16 };
  }
  if (dir === "left_to_right") {
    const aimY = oppGk ? (oppGk.y > 50 ? 41 : 59) : 44;
    return { toX: 96, toY: aimY };
  }
  return fallback;
}

function evalQuadraticBezier(
  p0: { x: number; y: number },
  c: { x: number; y: number },
  p1: { x: number; y: number },
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  return {
    x: Number((u * u * p0.x + 2 * u * t * c.x + t * t * p1.x).toFixed(2)),
    y: Number((u * u * p0.y + 2 * u * t * c.y + t * t * p1.y).toFixed(2)),
  };
}

function buildAccessibilityServiceJson(params: {
  actionType: GestureActionType;
  subLabel: string;
  resolution: ScreenResolution;
  humanization: HumanizationConfig;
  reactionDelayMs: number;
  activeTouchDurationMs: number;
  steps: SimulatedTouchStep[];
}): string {
  const payload = {
    serviceProfile: "DLS_Accessibility_Touch_Bridge",
    androidApiMinimum: 24,
    mode: params.humanization.enabled ? "HUMANIZED_NATURAL" : "FIXED_ROBOTIC",
    preset: params.humanization.preset,
    targetResolution: {
      width: params.resolution.width,
      height: params.resolution.height,
    },
    tacticalAction: params.actionType,
    controlLabel: params.subLabel,
    timingModel: {
      reactionDelayMs: params.reactionDelayMs,
      reactionDelayWindowMs: [
        params.humanization.reactionDelayMinMs,
        params.humanization.reactionDelayMaxMs,
      ],
      durationVariancePct: params.humanization.enabled
        ? params.humanization.durationVariancePct
        : 0,
      velocityProfile: params.humanization.enabled
        ? "EASE_IN_OUT_SMOOTHSTEP"
        : "LINEAR_CONSTANT",
      totalSequenceWindowMs: params.reactionDelayMs + params.activeTouchDurationMs,
    },
    spatialVariance: {
      curveIntensityPct: params.humanization.enabled
        ? params.humanization.curveIntensityPct
        : 0,
      tapJitterRadiusPx: params.humanization.enabled
        ? params.humanization.tapJitterPx
        : 0,
    },
    strokes: params.steps.map((s) => ({
      stepIndex: s.stepIndex,
      pointerId: s.pointerId,
      controlName: s.controlName,
      gestureType:
        s.eventKind === "swipe" && s.pixelControl
          ? "QUADRATIC_BEZIER_SWIPE"
          : s.eventKind === "hold"
            ? "JITTERED_HOLD"
            : "JITTERED_TAP",
      startDelayAfterReactionMs: s.startOffsetMs,
      durationMs: s.durationMs,
      pixelJitterDelta: s.jitterOffsetPx,
      pathPointsPx: {
        start: s.pixelStart,
        control: s.pixelControl ?? null,
        end: s.pixelEnd,
      },
    })),
  };
  return JSON.stringify(payload, null, 2);
}

function buildAccessibilityKotlinSnippet(params: {
  actionType: GestureActionType;
  reactionDelayMs: number;
  humanization: HumanizationConfig;
  steps: SimulatedTouchStep[];
}): string {
  const strokeLines = params.steps
    .map((s, idx) => {
      const pathVar = `path${idx + 1}`;
      const startLine = `    val ${pathVar} = Path().apply { moveTo(${s.pixelStart.x}f, ${s.pixelStart.y}f)`;
      const curveLine =
        s.eventKind === "swipe" && s.pixelControl
          ? `; quadTo(${s.pixelControl.x}f, ${s.pixelControl.y}f, ${s.pixelEnd.x}f, ${s.pixelEnd.y}f) }`
          : s.eventKind === "swipe"
            ? `; lineTo(${s.pixelEnd.x}f, ${s.pixelEnd.y}f) }`
            : ` }`;
      const strokeAdd = `    builder.addStroke(GestureDescription.StrokeDescription(${pathVar}, ${s.startOffsetMs}L, ${s.durationMs}L))`;
      return `${startLine}${curveLine}\n${strokeAdd}`;
    })
    .join("\n");

  const minDelay = params.humanization.enabled
    ? params.humanization.reactionDelayMinMs
    : 0;
  const maxDelay = params.humanization.enabled
    ? params.humanization.reactionDelayMaxMs
    : 0;

  return [
    `// Android AccessibilityService (API 24+) — Humanized ${params.actionType} Dispatch`,
    `// Reaction range: ${minDelay}-${maxDelay}ms | Curve: ${params.humanization.enabled ? params.humanization.curveIntensityPct : 0}% | Jitter: ±${params.humanization.enabled ? params.humanization.tapJitterPx : 0}px`,
    `fun dispatchHumanized${params.actionType}(service: AccessibilityService) {`,
    `  val reactionDelayMs = ${params.reactionDelayMs}L // Sampled within [${minDelay}, ${maxDelay}]`,
    `  Handler(Looper.getMainLooper()).postDelayed({`,
    `    val builder = GestureDescription.Builder()`,
    strokeLines,
    `    service.dispatchGesture(builder.build(), null, null)`,
    `  }, reactionDelayMs)`,
    `}`,
  ].join("\n");
}

export function buildGesturePlan(
  analysis: DlsAnalysisResult,
  engine: DecisionEngineResult,
  resolutionId: ScreenResolutionId,
  overrideAction?: GestureActionType | null,
  humanization: HumanizationConfig = DEFAULT_HUMANIZATION_CONFIG
): GesturePlan {
  const resolution = SCREEN_RESOLUTIONS[resolutionId];
  const resolvedAction =
    overrideAction || mapDecisionToGestureAction(engine);

  const fromX = engine.targetCoordinates.fromX;
  const fromY = engine.targetCoordinates.fromY;
  let toX = engine.targetCoordinates.toX;
  let toY = engine.targetCoordinates.toY;

  if (resolvedAction === "GOAL") {
    const corner = computeGoalCornerTarget(analysis, { toX, toY });
    toX = corner.toX;
    toY = corner.toY;
  }

  // Compute directional unit vector in screen coordinates
  const dx = toX - fromX;
  const dy = toY - fromY;
  const mag = Math.hypot(dx, dy) || 1;
  const ux = dx / mag;
  const uy = dy / mag;
  const aimAngleDeg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);

  const joyCenter = {
    x: DLS_HUD_ANCHORS.joystickCenter.x,
    y: DLS_HUD_ANCHORS.joystickCenter.y,
  };
  // Aspect correction for 16:9 screen so joystick circle feels natural
  const joyDragEnd = {
    x: clampPct(joyCenter.x + ux * 6.2, 4, 24),
    y: clampPct(joyCenter.y + uy * 9.5, 58, 94),
  };

  interface BaseStepDraft {
    pointerId: 0 | 1;
    controlName: string;
    eventKind: "tap" | "hold" | "swipe";
    normStart: { x: number; y: number };
    normEnd: { x: number; y: number };
    startOffsetMs: number;
    durationMs: number;
  }

  const rawSteps: BaseStepDraft[] = [];
  let subLabel = "";

  if (resolvedAction === "PASS") {
    const isThrough = engine.primaryAction === "THROUGH_PASS";
    subLabel = isThrough ? "Through Pass (C)" : "Ground Pass (B)";
    const btn = isThrough ? DLS_HUD_ANCHORS.buttonC : DLS_HUD_ANCHORS.buttonB;
    const holdMs = isThrough ? 190 : 120;

    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Aim Vector",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: 0,
      durationMs: 260,
    });
    rawSteps.push({
      pointerId: 1,
      controlName: btn.label,
      eventKind: isThrough ? "hold" : "tap",
      normStart: { x: btn.x, y: btn.y },
      normEnd: { x: btn.x, y: btn.y },
      startOffsetMs: 90,
      durationMs: holdMs,
    });
  } else if (resolvedAction === "SHOOT") {
    subLabel = "Shot Strike (A)";
    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Shot Aim",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: 0,
      durationMs: 300,
    });
    rawSteps.push({
      pointerId: 1,
      controlName: DLS_HUD_ANCHORS.buttonA.label,
      eventKind: "hold",
      normStart: {
        x: DLS_HUD_ANCHORS.buttonA.x,
        y: DLS_HUD_ANCHORS.buttonA.y,
      },
      normEnd: {
        x: DLS_HUD_ANCHORS.buttonA.x,
        y: DLS_HUD_ANCHORS.buttonA.y,
      },
      startOffsetMs: 80,
      durationMs: 210,
    });
  } else if (resolvedAction === "GOAL") {
    subLabel = "Goal Finish (Far-Post Aim + Charged A)";
    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Corner Aim",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: 0,
      durationMs: 360,
    });
    rawSteps.push({
      pointerId: 1,
      controlName: "Button A (Charged Strike)",
      eventKind: "hold",
      normStart: {
        x: DLS_HUD_ANCHORS.buttonA.x,
        y: DLS_HUD_ANCHORS.buttonA.y,
      },
      normEnd: {
        x: DLS_HUD_ANCHORS.buttonA.x,
        y: DLS_HUD_ANCHORS.buttonA.y,
      },
      startOffsetMs: 70,
      durationMs: 270,
    });
  } else if (resolvedAction === "DRIBBLE") {
    subLabel = "Progressive Carry & Sprint";
    const extendedJoy = {
      x: clampPct(joyCenter.x + ux * 7.2, 4, 24),
      y: clampPct(joyCenter.y + uy * 11.0, 58, 94),
    };
    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Carry Drag",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: extendedJoy,
      startOffsetMs: 0,
      durationMs: 480,
    });
    rawSteps.push({
      pointerId: 1,
      controlName: "Sprint Hold (Right Edge)",
      eventKind: "hold",
      normStart: { x: 75, y: 84 },
      normEnd: { x: 75, y: 84 },
      startOffsetMs: 60,
      durationMs: 380,
    });
  } else {
    // DEFEND
    subLabel = "Switch & Contain Press (C + Hold B)";
    rawSteps.push({
      pointerId: 1,
      controlName: DLS_HUD_ANCHORS.buttonC.label,
      eventKind: "tap",
      normStart: {
        x: DLS_HUD_ANCHORS.buttonC.x,
        y: DLS_HUD_ANCHORS.buttonC.y,
      },
      normEnd: {
        x: DLS_HUD_ANCHORS.buttonC.x,
        y: DLS_HUD_ANCHORS.buttonC.y,
      },
      startOffsetMs: 0,
      durationMs: 90,
    });
    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Contain Track",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: 60,
      durationMs: 420,
    });
    rawSteps.push({
      pointerId: 1,
      controlName: DLS_HUD_ANCHORS.buttonB.label,
      eventKind: "hold",
      normStart: {
        x: DLS_HUD_ANCHORS.buttonB.x,
        y: DLS_HUD_ANCHORS.buttonB.y,
      },
      normEnd: {
        x: DLS_HUD_ANCHORS.buttonB.x,
        y: DLS_HUD_ANCHORS.buttonB.y,
      },
      startOffsetMs: 130,
      durationMs: 340,
    });
  }

  const isHumanized = humanization.enabled;
  const reactionDelayMs = isHumanized
    ? randomInRange(
        humanization.reactionDelayMinMs,
        humanization.reactionDelayMaxMs
      )
    : 0;

  const varianceRatio = isHumanized
    ? Math.max(0, Math.min(0.45, humanization.durationVariancePct / 100))
    : 0;
  const jitterPxLimit = isHumanized
    ? Math.max(0, Math.min(28, humanization.tapJitterPx))
    : 0;
  const curveRatio = isHumanized
    ? Math.max(0, Math.min(0.85, humanization.curveIntensityPct / 100))
    : 0;

  const steps: SimulatedTouchStep[] = rawSteps.map((s, idx) => {
    // 1. Apply natural Gaussian tap/landing jitter in target pixels -> normalized %
    const jxPx = jitterPxLimit > 0 ? Math.round(bellRandom() * jitterPxLimit) : 0;
    const jyPx = jitterPxLimit > 0 ? Math.round(bellRandom() * jitterPxLimit) : 0;
    const jxPct = (jxPx / resolution.width) * 100;
    const jyPct = (jyPx / resolution.height) * 100;

    const normStart = {
      x: clampPct(s.normStart.x + jxPct),
      y: clampPct(s.normStart.y + jyPct),
    };

    const endJxPct =
      s.eventKind === "swipe" && jitterPxLimit > 0
        ? (Math.round(bellRandom() * jitterPxLimit) / resolution.width) * 100
        : jxPct;
    const endJyPct =
      s.eventKind === "swipe" && jitterPxLimit > 0
        ? (Math.round(bellRandom() * jitterPxLimit) / resolution.height) * 100
        : jyPct;

    const normEnd =
      s.eventKind === "swipe"
        ? {
            x: clampPct(s.normEnd.x + endJxPct, 3, 28),
            y: clampPct(s.normEnd.y + endJyPct, 54, 96),
          }
        : normStart;

    // 2. Apply randomized inter-step offset & duration variance
    const offsetDelta =
      s.startOffsetMs > 0 && varianceRatio > 0
        ? Math.round(bellRandom() * Math.min(35, s.startOffsetMs * varianceRatio))
        : 0;
    const startOffsetMs = Math.max(0, s.startOffsetMs + offsetDelta);

    const durFactor =
      varianceRatio > 0 ? 1 + bellRandom() * varianceRatio : 1;
    const durationMs = clampInt(s.durationMs * durFactor, 55, 900);

    // 3. Compute quadratic Bezier control point for curved swipe movement
    let normControl: { x: number; y: number } | undefined;
    let pixelControl: { x: number; y: number } | undefined;
    let curveWaypoints: Array<{ x: number; y: number }> | undefined;

    if (s.eventKind === "swipe" && curveRatio > 0.02) {
      const sdx = normEnd.x - normStart.x;
      const sdy = normEnd.y - normStart.y;
      const len = Math.hypot(sdx, sdy) || 1;
      const perpX = -sdy / len;
      const perpY = sdx / len;
      const sign = Math.random() >= 0.5 ? 1 : -1;
      const arcAmplitude = len * curveRatio * (0.65 + Math.random() * 0.45) * sign;
      const alongShift = 0.44 + Math.random() * 0.14;

      normControl = {
        x: clampPct(normStart.x + sdx * alongShift + perpX * arcAmplitude, 2, 30),
        y: clampPct(normStart.y + sdy * alongShift + perpY * arcAmplitude, 52, 97),
      };
      pixelControl = toPixels(normControl, resolution);

      curveWaypoints = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) =>
        evalQuadraticBezier(normStart, normControl!, normEnd, t)
      );
    }

    const pixelStart = toPixels(normStart, resolution);
    const pixelEnd = toPixels(normEnd, resolution);

    return {
      id: `step-${idx + 1}`,
      stepIndex: idx + 1,
      pointerId: s.pointerId,
      controlName: s.controlName,
      eventKind: s.eventKind,
      normStart,
      normControl,
      normEnd,
      curveWaypoints,
      pixelStart,
      pixelControl,
      pixelEnd,
      baseStartOffsetMs: s.startOffsetMs,
      startOffsetMs,
      baseDurationMs: s.durationMs,
      durationMs,
      jitterOffsetPx: { dx: jxPx, dy: jyPx },
      adbCommand: formatAdbCommand(
        s.eventKind,
        pixelStart,
        pixelEnd,
        durationMs,
        pixelControl
      ),
    };
  });

  const activeTouchDurationMs = steps.reduce(
    (max, s) => Math.max(max, s.startOffsetMs + s.durationMs),
    0
  );
  const totalDurationMs = reactionDelayMs + activeTouchDurationMs;

  const adbScript = [
    `# DLS Gesture Sequence: ${resolvedAction} (${subLabel})`,
    `# Mode: ${isHumanized ? "Humanized Accessibility Simulation" : "Fixed Robotic"} | Reaction Delay: ${reactionDelayMs}ms`,
    `# Target Resolution: ${resolution.width}x${resolution.height}`,
    isHumanized && reactionDelayMs > 0
      ? `sleep ${(reactionDelayMs / 1000).toFixed(3)} # simulated human reaction time`
      : "# 0ms reaction delay",
    ...steps.map((s) => s.adbCommand),
  ].join("\n");

  const accessibilityServiceConfigJson = buildAccessibilityServiceJson({
    actionType: resolvedAction,
    subLabel,
    resolution,
    humanization,
    reactionDelayMs,
    activeTouchDurationMs,
    steps,
  });

  const accessibilityKotlinSnippet = buildAccessibilityKotlinSnippet({
    actionType: resolvedAction,
    reactionDelayMs,
    humanization,
    steps,
  });

  return {
    actionType: resolvedAction,
    subLabel,
    aimAngleDeg,
    humanizationApplied: isHumanized,
    humanizationConfig: humanization,
    reactionDelayMs,
    activeTouchDurationMs,
    totalDurationMs,
    resolution,
    steps,
    adbScript,
    accessibilityServiceConfigJson,
    accessibilityKotlinSnippet,
  };
}

/**
 * Evaluates a touch step's position along a quadratic Bezier curve with
 * smoothstep ease-in/out thumb acceleration when humanization is enabled.
 */
export function evaluateTouchStepPoint(
  step: SimulatedTouchStep,
  rawProgress: number,
  humanized: boolean
): { x: number; y: number; easedProgress: number } {
  const clamped = Math.max(0, Math.min(1, rawProgress));
  const t = humanized
    ? clamped * clamped * (3 - 2 * clamped) // smoothstep ease-in/out
    : clamped;

  if (step.eventKind === "swipe" && step.normControl) {
    const pt = evalQuadraticBezier(
      step.normStart,
      step.normControl,
      step.normEnd,
      t
    );
    return { x: pt.x, y: pt.y, easedProgress: t };
  }

  return {
    x: step.normStart.x + (step.normEnd.x - step.normStart.x) * t,
    y: step.normStart.y + (step.normEnd.y - step.normStart.y) * t,
    easedProgress: t,
  };
}

/**
 * Dispatches real synthetic PointerEvents on the target DOM surface so browser
 * listeners / canvas overlays receive genuine coordinates during live simulation.
 */
export function dispatchSyntheticPointerEvent(
  targetEl: HTMLElement | null,
  eventType: "pointerdown" | "pointermove" | "pointerup",
  normX: number,
  normY: number,
  pointerId: number
) {
  if (!targetEl || typeof PointerEvent === "undefined") return;
  const rect = targetEl.getBoundingClientRect();
  const clientX = rect.left + (normX / 100) * rect.width;
  const clientY = rect.top + (normY / 100) * rect.height;

  const evt = new PointerEvent(eventType, {
    bubbles: true,
    cancelable: true,
    pointerId: pointerId + 1,
    pointerType: "touch",
    isPrimary: pointerId === 0,
    clientX,
    clientY,
    pressure: eventType === "pointerup" ? 0 : 0.7,
  });
  targetEl.dispatchEvent(evt);
}

/**
 * Evaluates active touch cursor positions at elapsed time tMs inside a GesturePlan,
 * respecting the initial human reaction delay before fingers touch the screen.
 */
export function sampleCursorsAtTime(
  plan: GesturePlan,
  elapsedMs: number
): {
  cursors: LiveTouchCursor[];
  activeStepIds: string[];
  reactionWait: ReactionWaitState | null;
} {
  if (plan.reactionDelayMs > 0 && elapsedMs < plan.reactionDelayMs) {
    return {
      cursors: [],
      activeStepIds: [],
      reactionWait: {
        active: true,
        remainingMs: Math.max(0, Math.ceil(plan.reactionDelayMs - elapsedMs)),
        totalMs: plan.reactionDelayMs,
      },
    };
  }

  const touchElapsed = elapsedMs - plan.reactionDelayMs;
  const cursors: LiveTouchCursor[] = [];
  const activeStepIds: string[] = [];

  for (const step of plan.steps) {
    const start = step.startOffsetMs;
    const end = step.startOffsetMs + step.durationMs;
    if (touchElapsed >= start && touchElapsed <= end) {
      const rawProgress = Math.max(
        0,
        Math.min(1, (touchElapsed - start) / Math.max(1, step.durationMs))
      );
      const { x, y, easedProgress } = evaluateTouchStepPoint(
        step,
        rawProgress,
        plan.humanizationApplied
      );
      cursors.push({
        pointerId: step.pointerId,
        label: step.controlName,
        x,
        y,
        eventKind: step.eventKind,
        progress: easedProgress,
      });
      activeStepIds.push(step.id);
    }
  }

  return { cursors, activeStepIds, reactionWait: null };
}

export const ALL_GESTURE_ACTIONS: Array<{
  id: GestureActionType;
  label: string;
  visionMatch?: TacticalAction[];
}> = [
  { id: "PASS", label: "Pass", visionMatch: ["PASS", "THROUGH_PASS"] },
  { id: "SHOOT", label: "Shoot", visionMatch: ["SHOOT"] },
  { id: "DRIBBLE", label: "Dribble", visionMatch: ["DRIBBLE"] },
  { id: "DEFEND", label: "Defend", visionMatch: ["DEFEND"] },
  { id: "GOAL", label: "Goal", visionMatch: ["SHOOT"] },
];
