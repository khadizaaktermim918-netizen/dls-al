import type {
  AttackDirection,
  DlsAnalysisResult,
  TacticalAction,
} from "../types/dls";
import {
  aspectDistance,
  buildGameStateMatrix,
  type GameStateMatrix,
  type GameStateMatrixRow,
} from "./gameStateMatrix";

export interface DecisionConditionCheck {
  id: string;
  factor: "Opponent Distance" | "Teammate Availability" | "Pitch Control" | "Possession" | "Shot Window";
  measuredValue: string;
  thresholdRule: string;
  status: "Triggered" | "Favorable" | "Blocked" | "Neutral";
  mappedBias: string;
}

export interface ActionScoreBreakdown {
  action: TacticalAction;
  label: string;
  subType: string;
  dlsButtonHint: string;
  score: number;
  reasons: string[];
}

export interface DecisionEngineResult {
  primaryAction: TacticalAction;
  secondaryAction: TacticalAction;
  primaryLabel: string;
  primarySubType: string;
  dlsButtonHint: string;
  confidence: number;
  pitchControlPct: number;
  attackProgressPct: number;
  inShootingZone: boolean;
  targetCoordinates: {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
  };
  targetPlayer: {
    playerId: string;
    trackId: string;
    label: string;
    role: string;
    ballDistance: number;
    nearestOpponentDist: number;
  } | null;
  signals: {
    nearestOppDist: number;
    nearestOurDist: number;
    openPassingLanes: number;
    contestedPassingLanes: number;
    forwardRunnersCount: number;
    ballCarrier: string;
  };
  conditions: DecisionConditionCheck[];
  actionScores: ActionScoreBreakdown[];
  rationaleEn: string;
  rationaleBn: string;
  matchesVisionAction: boolean;
}

function clamp(val: number, min = 2, max = 98): number {
  if (!Number.isFinite(val)) return 50;
  return Math.max(min, Math.min(max, Number(val.toFixed(1))));
}

/**
 * Computes deterministic pitch control percentage (0-100%) across a 10x6 spatial grid
 * over the normalized pitch [0..1, 0..1] by comparing nearest our-team vs opponent distance.
 */
function computePitchControlPct(matrix: GameStateMatrix): number {
  const ours = matrix.rows.filter((r) => r.team === "ours");
  const opps = matrix.rows.filter((r) => r.team === "opponent");
  if (ours.length === 0 && opps.length === 0) return 50;
  if (ours.length === 0) return 10;
  if (opps.length === 0) return 90;

  let ourCells = 0;
  const cols = 10;
  const rows = 6;
  const totalCells = cols * rows;

  for (let c = 0; c < cols; c++) {
    const gx = (c + 0.5) / cols;
    for (let r = 0; r < rows; r++) {
      const gy = (r + 0.5) / rows;

      let minOur = 99;
      for (const p of ours) {
        const d = Math.hypot((p.pitchNx - gx) * 1.6, (p.pitchNy - gy) * 0.9);
        if (d < minOur) minOur = d;
      }

      let minOpp = 99;
      for (const p of opps) {
        const d = Math.hypot((p.pitchNx - gx) * 1.6, (p.pitchNy - gy) * 0.9);
        if (d < minOpp) minOpp = d;
      }

      if (minOur <= minOpp) {
        ourCells += 1;
      }
    }
  }

  return Math.round((ourCells / totalCells) * 100);
}

function computeAttackProgress(
  nx: number,
  ny: number,
  direction: AttackDirection
): number {
  if (direction === "right_to_left") {
    return clamp((1 - nx) * 100, 0, 100);
  }
  if (direction === "towards_goal") {
    return clamp((1 - ny) * 100, 0, 100);
  }
  // left_to_right or unclear default
  return clamp(nx * 100, 0, 100);
}

function isPlayerAhead(
  player: GameStateMatrixRow,
  ballNx: number,
  ballNy: number,
  direction: AttackDirection
): boolean {
  if (direction === "right_to_left") {
    return player.pitchNx < ballNx - 0.06;
  }
  if (direction === "towards_goal") {
    return player.pitchNy < ballNy - 0.06;
  }
  return player.pitchNx > ballNx + 0.06;
}

function computeGoalTarget(
  ballX: number,
  ballY: number,
  direction: AttackDirection
): { toX: number; toY: number } {
  if (direction === "right_to_left") {
    return { toX: 4, toY: clamp(ballY * 0.45 + 27, 36, 64) };
  }
  if (direction === "towards_goal") {
    return { toX: clamp(ballX * 0.45 + 27, 36, 64), toY: 16 };
  }
  return { toX: 96, toY: clamp(ballY * 0.45 + 27, 36, 64) };
}

function computeLeadPoint(
  player: GameStateMatrixRow,
  direction: AttackDirection
): { toX: number; toY: number } {
  if (direction === "right_to_left") {
    return { toX: clamp(player.x - 8, 5, 95), toY: clamp(player.y, 10, 92) };
  }
  if (direction === "towards_goal") {
    return { toX: clamp(player.x, 8, 92), toY: clamp(player.y - 7, 10, 92) };
  }
  return { toX: clamp(player.x + 8, 5, 95), toY: clamp(player.y, 10, 92) };
}

export function evaluateGameStateMatrix(
  analysis: DlsAnalysisResult,
  previousAnalysis?: DlsAnalysisResult | null,
  providedMatrix?: GameStateMatrix
): DecisionEngineResult {
  const matrix =
    providedMatrix || buildGameStateMatrix(analysis, previousAnalysis);
  const direction = analysis.attackDirection || "left_to_right";
  const pitchControlPct = computePitchControlPct(matrix);
  const attackProgressPct = Math.round(
    computeAttackProgress(matrix.ball.pitchNx, matrix.ball.pitchNy, direction)
  );

  const ourCandidates = matrix.rows.filter(
    (r) =>
      r.team === "ours" &&
      !r.hasBall &&
      r.ballDistance >= 4.5 &&
      r.stateLabel !== "Ball Carrier"
  );
  const openTargets = ourCandidates.filter((r) => r.stateLabel === "Open Lane");
  const contestedTargets = ourCandidates.filter(
    (r) => r.stateLabel === "Contested Lane"
  );

  const forwardRunners = [...openTargets, ...contestedTargets].filter((r) =>
    isPlayerAhead(r, matrix.ball.pitchNx, matrix.ball.pitchNy, direction)
  );

  const bestForwardRunner =
    forwardRunners.length > 0
      ? [...forwardRunners].sort((a, b) => {
          const aScore =
            (a.stateLabel === "Open Lane" ? 20 : 0) +
            a.nearestOpponentDist -
            a.ballDistance * 0.15;
          const bScore =
            (b.stateLabel === "Open Lane" ? 20 : 0) +
            b.nearestOpponentDist -
            b.ballDistance * 0.15;
          return bScore - aScore;
        })[0]
      : null;

  const bestGroundTarget =
    openTargets.length > 0
      ? [...openTargets].sort((a, b) => {
          const aScore = a.nearestOpponentDist * 1.4 - a.ballDistance * 0.25;
          const bScore = b.nearestOpponentDist * 1.4 - b.ballDistance * 0.25;
          return bScore - aScore;
        })[0]
      : contestedTargets.length > 0
        ? [...contestedTargets].sort(
            (a, b) => b.nearestOpponentDist - a.nearestOpponentDist
          )[0]
        : null;

  const nearestOppDist = matrix.ball.nearestOppDist;
  const nearestOurDist = matrix.ball.nearestOurDist;
  const carrier = matrix.ball.carrier;
  const zoneLower = (matrix.ball.pitchZone || "").toLowerCase();
  const mentionsBox =
    zoneLower.includes("box") ||
    zoneLower.includes("penalty") ||
    zoneLower.includes("arc");
  const centralAngle =
    direction === "towards_goal"
      ? matrix.ball.pitchNx >= 0.22 && matrix.ball.pitchNx <= 0.78
      : matrix.ball.pitchNy >= 0.22 && matrix.ball.pitchNy <= 0.78;
  const inShootingZone =
    (attackProgressPct >= 68 || mentionsBox) && centralAngle;

  // --- Evaluate all 5 DLS Actions ---
  // 1. DEFEND
  let defendScore = 8;
  const defendReasons: string[] = [];
  if (carrier === "opponent") {
    defendScore += 62;
    defendReasons.push("Opponent currently controls the ball");
  } else if (carrier === "loose" && nearestOppDist < nearestOurDist) {
    defendScore += 46;
    defendReasons.push(
      `Loose ball is closer to opponent (${nearestOppDist}u vs ${nearestOurDist}u)`
    );
  } else {
    defendReasons.push("Our team holds ball possession");
  }
  if (pitchControlPct < 45) {
    defendScore += 14;
    defendReasons.push(`Low pitch control (${pitchControlPct}%) favors containment`);
  }
  if (attackProgressPct < 36 && carrier !== "ours") {
    defendScore += 12;
    defendReasons.push("Ball is inside defensive third");
  }

  // 2. SHOOT
  let shootScore = carrier === "opponent" ? 5 : 14;
  const shootReasons: string[] = [];
  if (carrier !== "opponent") {
    if (inShootingZone) {
      shootScore += 52;
      shootReasons.push(
        `Ball in shooting zone (${attackProgressPct}% depth, central angle)`
      );
    } else if (attackProgressPct >= 62) {
      shootScore += 24;
      shootReasons.push(`Wide/deep final third (${attackProgressPct}% depth)`);
    } else {
      shootReasons.push(`Outside shooting range (${attackProgressPct}% depth)`);
    }

    if (nearestOppDist >= 8.0 && inShootingZone) {
      shootScore += 16;
      shootReasons.push(
        `Clear shot window (${nearestOppDist}u opponent clearance)`
      );
    } else if (nearestOppDist < 6.0) {
      shootScore -= 12;
      shootReasons.push(`Tight block risk (${nearestOppDist}u opponent pressure)`);
    }

    if (pitchControlPct >= 50 && inShootingZone) {
      shootScore += 8;
      shootReasons.push(`Positive pitch control (${pitchControlPct}%)`);
    }
  } else {
    shootReasons.push("Opponent has possession");
  }

  // 3. THROUGH_PASS
  let throughScore = carrier === "opponent" ? 6 : 16;
  const throughReasons: string[] = [];
  if (carrier !== "opponent") {
    if (bestForwardRunner) {
      throughScore += 40;
      throughReasons.push(
        `Forward runner ${bestForwardRunner.trackId} (${bestForwardRunner.role}) ahead of ball`
      );
      if (bestForwardRunner.stateLabel === "Open Lane") {
        throughScore += 18;
        throughReasons.push("Unblocked passing corridor into forward space");
      } else {
        throughScore += 6;
        throughReasons.push("Contested corridor requires lofted/angled through ball");
      }
      if (bestForwardRunner.nearestOpponentDist >= 10.0) {
        throughScore += 14;
        throughReasons.push(
          `Runner has ${bestForwardRunner.nearestOpponentDist}u defender cushion`
        );
      }
    } else {
      throughReasons.push("No open teammate making an advanced forward run");
    }

    if (attackProgressPct >= 35 && attackProgressPct <= 84) {
      throughScore += 10;
      throughReasons.push("Space behind defensive line in build-up/transition zone");
    }
  } else {
    throughReasons.push("Must regain ball before playing forward");
  }

  // 4. PASS (Ground / Short)
  let passScore = carrier === "opponent" ? 6 : 20;
  const passReasons: string[] = [];
  if (carrier !== "opponent") {
    if (openTargets.length >= 1) {
      passScore += 34;
      passReasons.push(
        `${openTargets.length} open ground passing ${
          openTargets.length === 1 ? "lane" : "lanes"
        } available`
      );
    } else if (contestedTargets.length >= 1) {
      passScore += 16;
      passReasons.push("Only contested support lanes available");
    } else {
      passReasons.push("All teammates tightly marked");
    }

    if (nearestOppDist < 10.5) {
      passScore += 24;
      passReasons.push(
        `High press (${nearestOppDist}u) favors quick ground pass`
      );
    } else if (nearestOppDist < 15.0) {
      passScore += 10;
      passReasons.push(`Moderate pressure (${nearestOppDist}u)`);
    }

    if (bestGroundTarget && bestGroundTarget.nearestOpponentDist >= 9.0) {
      passScore += 12;
      passReasons.push(
        `Target ${bestGroundTarget.trackId} has ${bestGroundTarget.nearestOpponentDist}u clearance`
      );
    }
  } else {
    passReasons.push("Opponent controls possession");
  }

  // 5. DRIBBLE
  let dribbleScore = carrier === "opponent" ? 4 : 15;
  const dribbleReasons: string[] = [];
  if (carrier !== "opponent") {
    if (nearestOppDist >= 14.0) {
      dribbleScore += 44;
      dribbleReasons.push(
        `Open grass ahead (${nearestOppDist}u to nearest opponent)`
      );
    } else if (nearestOppDist >= 10.0) {
      dribbleScore += 22;
      dribbleReasons.push(`Manageable carry space (${nearestOppDist}u)`);
    } else {
      dribbleScore -= 12;
      dribbleReasons.push(`Crowded pocket (${nearestOppDist}u opponent distance)`);
    }

    if (pitchControlPct >= 48) {
      dribbleScore += 14;
      dribbleReasons.push(`Territorial pitch control (${pitchControlPct}%)`);
    }
    if (openTargets.length === 0 && !inShootingZone) {
      dribbleScore += 16;
      dribbleReasons.push("No open passing lane; carry to draw defenders");
    }
    if (!inShootingZone && attackProgressPct < 74) {
      dribbleScore += 8;
      dribbleReasons.push("Room to progress toward final third");
    }
  } else {
    dribbleReasons.push("Cannot dribble without possession");
  }

  const rawBreakdowns: ActionScoreBreakdown[] = [
    {
      action: "PASS",
      label: "Pass",
      subType: "Ground Pass",
      dlsButtonHint: "Tap B (Short Ground Pass)",
      score: Math.max(1, Math.min(99, Math.round(passScore))),
      reasons: passReasons,
    },
    {
      action: "THROUGH_PASS",
      label: "Through Pass",
      subType: "Through Ball",
      dlsButtonHint: "Tap C (Lofted Through) or B",
      score: Math.max(1, Math.min(99, Math.round(throughScore))),
      reasons: throughReasons,
    },
    {
      action: "SHOOT",
      label: "Shoot",
      subType: "Power / Finesse Shot",
      dlsButtonHint: "Press A (Aim Away from GK)",
      score: Math.max(1, Math.min(99, Math.round(shootScore))),
      reasons: shootReasons,
    },
    {
      action: "DRIBBLE",
      label: "Dribble",
      subType: "Progressive Carry",
      dlsButtonHint: "Joystick + Sprint into Space",
      score: Math.max(1, Math.min(99, Math.round(dribbleScore))),
      reasons: dribbleReasons,
    },
    {
      action: "DEFEND",
      label: "Defend",
      subType: "Contain & Press",
      dlsButtonHint: "Hold B (Press) / Tap C (Switch)",
      score: Math.max(1, Math.min(99, Math.round(defendScore))),
      reasons: defendReasons,
    },
  ];

  const actionScores = [...rawBreakdowns].sort((a, b) => b.score - a.score);
  const top = actionScores[0];
  const runnerUp = actionScores[1];
  const margin = top.score - runnerUp.score;
  const confidence = Math.max(
    55,
    Math.min(98, Math.round(top.score * 0.72 + margin * 0.9 + 14))
  );

  // Target Coordinates & Target Player for top action
  let targetCoordinates = {
    fromX: clamp(matrix.ball.x),
    fromY: clamp(matrix.ball.y),
    toX: clamp(matrix.ball.x),
    toY: clamp(matrix.ball.y),
  };
  let targetPlayerRow: GameStateMatrixRow | null = null;

  if (top.action === "THROUGH_PASS" && bestForwardRunner) {
    targetPlayerRow = bestForwardRunner;
    const lead = computeLeadPoint(bestForwardRunner, direction);
    targetCoordinates = {
      fromX: clamp(matrix.ball.x),
      fromY: clamp(matrix.ball.y),
      toX: lead.toX,
      toY: lead.toY,
    };
  } else if (top.action === "PASS" && bestGroundTarget) {
    targetPlayerRow = bestGroundTarget;
    targetCoordinates = {
      fromX: clamp(matrix.ball.x),
      fromY: clamp(matrix.ball.y),
      toX: clamp(bestGroundTarget.x),
      toY: clamp(bestGroundTarget.y),
    };
  } else if (top.action === "SHOOT") {
    const goalPt = computeGoalTarget(matrix.ball.x, matrix.ball.y, direction);
    targetCoordinates = {
      fromX: clamp(matrix.ball.x),
      fromY: clamp(matrix.ball.y),
      toX: goalPt.toX,
      toY: goalPt.toY,
    };
  } else if (top.action === "DRIBBLE") {
    const stepX =
      direction === "right_to_left"
        ? -14
        : direction === "towards_goal"
          ? 0
          : 14;
    const stepY = direction === "towards_goal" ? -12 : 0;
    targetCoordinates = {
      fromX: clamp(matrix.ball.x),
      fromY: clamp(matrix.ball.y),
      toX: clamp(matrix.ball.x + stepX, 6, 94),
      toY: clamp(matrix.ball.y + stepY, 12, 90),
    };
  } else if (top.action === "DEFEND") {
    const presser = matrix.rows.find((r) => r.team === "ours");
    targetPlayerRow = presser || null;
    targetCoordinates = {
      fromX: presser ? clamp(presser.x) : clamp(matrix.ball.x + 8),
      fromY: presser ? clamp(presser.y) : clamp(matrix.ball.y),
      toX: clamp(matrix.ball.x),
      toY: clamp(matrix.ball.y),
    };
  }

  // Evaluated Condition Gate Rules
  const conditions: DecisionConditionCheck[] = [
    {
      id: "possession",
      factor: "Possession",
      measuredValue: `${carrier} (${nearestOurDist}u vs ${nearestOppDist}u)`,
      thresholdRule: "ours / loose-closer vs opponent",
      status: carrier === "opponent" ? "Blocked" : "Favorable",
      mappedBias:
        carrier === "opponent" ? "Forces Defend mode" : "Unlocks Attack actions",
    },
    {
      id: "opp-dist",
      factor: "Opponent Distance",
      measuredValue: `${nearestOppDist.toFixed(1)} u`,
      thresholdRule: "<10.5u Press · >=14.0u Dribble Space",
      status:
        nearestOppDist < 10.5
          ? "Triggered"
          : nearestOppDist >= 14.0
            ? "Favorable"
            : "Neutral",
      mappedBias:
        nearestOppDist < 10.5
          ? "Favors quick Pass release"
          : nearestOppDist >= 14.0
            ? "Favors Dribble / Carry"
            : "Balanced time on ball",
    },
    {
      id: "teammates",
      factor: "Teammate Availability",
      measuredValue: `${openTargets.length} open · ${forwardRunners.length} forward`,
      thresholdRule: ">=1 Open Lane or Forward Runner",
      status:
        openTargets.length > 0 || forwardRunners.length > 0
          ? "Favorable"
          : "Blocked",
      mappedBias:
        bestForwardRunner && top.action === "THROUGH_PASS"
          ? `Through Ball → ${bestForwardRunner.trackId}`
          : bestGroundTarget
            ? `Ground Pass → ${bestGroundTarget.trackId}`
            : "No unblocked pass option",
    },
    {
      id: "pitch-control",
      factor: "Pitch Control",
      measuredValue: `${pitchControlPct}% ours · ${attackProgressPct}% depth`,
      thresholdRule: ">=48% Control · >=68% Final Third",
      status: pitchControlPct >= 48 ? "Favorable" : "Neutral",
      mappedBias:
        pitchControlPct >= 48
          ? "Supports progressive attack"
          : "Favors compact Defend / safe Pass",
    },
    {
      id: "shot-window",
      factor: "Shot Window",
      measuredValue: inShootingZone
        ? `In Zone (${attackProgressPct}% depth)`
        : `Out of Range (${attackProgressPct}%)`,
      thresholdRule: ">=68% depth & central corridor",
      status: inShootingZone ? "Triggered" : "Neutral",
      mappedBias: inShootingZone
        ? "Unlocks Shoot priority"
        : "Defers to Pass / Dribble",
    },
  ];

  // Clear natural English & Bengali rationales grounded in real matrix numbers
  const targetLabel = targetPlayerRow
    ? `${targetPlayerRow.trackId} (${targetPlayerRow.role})`
    : "goal target";
  const rationaleEn =
    top.action === "DEFEND"
      ? `Opponent controls possession (${nearestOppDist}u to ball) with ${pitchControlPct}% pitch control — close the ball carrier and contain central space.`
      : top.action === "SHOOT"
        ? `Ball is in the shooting window (${attackProgressPct}% attacking depth, ${nearestOppDist}u opponent clearance) with ${pitchControlPct}% pitch control — take the shot.`
        : top.action === "THROUGH_PASS"
          ? `${targetLabel} is making a forward run with ${targetPlayerRow?.nearestOpponentDist ?? 10}u defender clearance — play a through ball into stride.`
          : top.action === "PASS"
            ? `Opponent pressure is ${nearestOppDist}u away and ${openTargets.length} passing lanes are open — play a ground pass to ${targetLabel}.`
            : `Nearest opponent is ${nearestOppDist}u away with ${pitchControlPct}% pitch control — dribble forward into open space.`;

  const rationaleBn =
    top.action === "DEFEND"
      ? `প্রতিপক্ষের দখলে বল রয়েছে এবং আমাদের পিচ নিয়ন্ত্রণ ${pitchControlPct}% — এখন দ্রুত প্রেস করে বলের পথ বন্ধ করা ও ডিফেন্ড করাই সঠিক সিদ্ধান্ত।`
      : top.action === "SHOOT"
        ? `বল এখন শট নেওয়ার উপযুক্ত জোনে (${attackProgressPct}% আক্রমণ গভীরতা, প্রতিপক্ষ ${nearestOppDist} u দূরে) — গোলে শট নিন।`
        : top.action === "THROUGH_PASS"
          ? `সামনে ${targetLabel} ফাঁকা জায়গায় রান নিচ্ছে (ডিফেন্ডার থেকে ${targetPlayerRow?.nearestOpponentDist ?? 10} u দূরে) — সামনে থ্রু পাস বাড়ানোই সেরা সিদ্ধান্ত।`
          : top.action === "PASS"
            ? `প্রতিপক্ষ ${nearestOppDist} u দূরত্ব থেকে চাপ দিচ্ছে এবং ${openTargets.length}টি পাসিং লেন খোলা আছে — ${targetLabel}-কে গ্রাউন্ড পাস দিন।`
            : `নিকটতম প্রতিপক্ষ ${nearestOppDist} u দূরে থাকায় সামনে যথেষ্ট ফাঁকা জায়গা আছে (${pitchControlPct}% পিচ কন্ট্রোল) — ড্রিবল করে বল এগিয়ে নিন।`;

  return {
    primaryAction: top.action,
    secondaryAction: runnerUp.action,
    primaryLabel: top.label,
    primarySubType: top.subType,
    dlsButtonHint: top.dlsButtonHint,
    confidence,
    pitchControlPct,
    attackProgressPct,
    inShootingZone,
    targetCoordinates,
    targetPlayer: targetPlayerRow
      ? {
          playerId: targetPlayerRow.playerId,
          trackId: targetPlayerRow.trackId,
          label: targetPlayerRow.label,
          role: targetPlayerRow.role,
          ballDistance: targetPlayerRow.ballDistance,
          nearestOpponentDist: targetPlayerRow.nearestOpponentDist,
        }
      : null,
    signals: {
      nearestOppDist,
      nearestOurDist,
      openPassingLanes: openTargets.length,
      contestedPassingLanes: contestedTargets.length,
      forwardRunnersCount: forwardRunners.length,
      ballCarrier: carrier,
    },
    conditions,
    actionScores,
    rationaleEn,
    rationaleBn,
    matchesVisionAction: top.action === analysis.recommendation.action,
  };
}

export function getDistanceToBall(
  ballX: number,
  ballY: number,
  px: number,
  py: number
): number {
  return aspectDistance(ballX, ballY, px, py);
}
