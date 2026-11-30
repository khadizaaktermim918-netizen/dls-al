import type {
  DlsAnalysisResult,
  FrameEntry,
  PitchPoint,
  TacticalAction,
} from "../types/dls";

export type LaneOrThreatState =
  | "Ball Carrier"
  | "Open Lane"
  | "Contested Lane"
  | "Marked"
  | "Immediate Press"
  | "Closing"
  | "Recovering";

export interface GameStateMatrixRow {
  playerId: string;
  trackId: string;
  team: "ours" | "opponent";
  rawTeam: string;
  role: string;
  label: string;
  x: number;
  y: number;
  pitchNx: number;
  pitchNy: number;
  dxToBall: number;
  dyToBall: number;
  ballDistance: number;
  ballProximityRank: number;
  nearestOpponentDist: number;
  nearestTeammateDist: number;
  frameDeltaDist: number | null;
  markingStatus: string;
  hasBall: boolean;
  isControlled: boolean;
  stateLabel: LaneOrThreatState;
  confidence: number;
}

export interface FrameMatrixSnapshot {
  frameIndex: number;
  timestampLabel: string;
  ballX: number;
  ballY: number;
  ballCarrier: string;
  nearestOurDist: number;
  nearestOppDist: number;
  openLanesCount: number;
  pressureLevel: string;
  recommendedAction: TacticalAction;
  confidence: number;
}

export interface GameStateMatrix {
  ball: {
    x: number;
    y: number;
    pitchNx: number;
    pitchNy: number;
    carrier: string;
    pitchZone: string;
    nearestOurDist: number;
    nearestOppDist: number;
    pressureRatio: number;
  };
  teamSummary: {
    oursCount: number;
    opponentCount: number;
    oursCentroid: { x: number; y: number };
    opponentCentroid: { x: number; y: number };
    oursSpread: number;
    opponentSpread: number;
    openPassingLanes: number;
    bestOpenTarget: GameStateMatrixRow | null;
    closestChallenger: GameStateMatrixRow | null;
  };
  rows: GameStateMatrixRow[];
}

// Use 16:9 aspect scaling (1.777 : 1) so horizontal and vertical screen percentages
// map to isotropic pitch-plane units.
const ASPECT_X_SCALE = 1.6;
const ASPECT_Y_SCALE = 0.9;

export function aspectDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = (x2 - x1) * ASPECT_X_SCALE;
  const dy = (y2 - y1) * ASPECT_Y_SCALE;
  return Number(Math.hypot(dx, dy).toFixed(1));
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const sx = ax * ASPECT_X_SCALE;
  const sy = ay * ASPECT_Y_SCALE;
  const ex = bx * ASPECT_X_SCALE;
  const ey = by * ASPECT_Y_SCALE;
  const qx = px * ASPECT_X_SCALE;
  const qy = py * ASPECT_Y_SCALE;

  const vx = ex - sx;
  const vy = ey - sy;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 0.0001) return Math.hypot(qx - sx, qy - sy);

  const t = Math.max(0, Math.min(1, ((qx - sx) * vx + (qy - sy) * vy) / lenSq));
  const projX = sx + t * vx;
  const projY = sy + t * vy;
  return Math.hypot(qx - projX, qy - projY);
}

function getPitchBounds(polygon?: PitchPoint[]) {
  if (!polygon || polygon.length < 3) {
    return { minX: 4, maxX: 96, minY: 18, maxY: 94 };
  }
  let minX = 100;
  let maxX = 0;
  let minY = 100;
  let maxY = 0;
  for (const pt of polygon) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  if (maxX - minX < 10) {
    minX = 4;
    maxX = 96;
  }
  if (maxY - minY < 10) {
    minY = 18;
    maxY = 94;
  }
  return { minX, maxX, minY, maxY };
}

function normalizeToPitch(
  x: number,
  y: number,
  bounds: { minX: number; maxX: number; minY: number; maxY: number }
): { nx: number; ny: number } {
  const nx = Math.max(
    0,
    Math.min(1, (x - bounds.minX) / Math.max(1, bounds.maxX - bounds.minX))
  );
  const ny = Math.max(
    0,
    Math.min(1, (y - bounds.minY) / Math.max(1, bounds.maxY - bounds.minY))
  );
  return {
    nx: Number(nx.toFixed(2)),
    ny: Number(ny.toFixed(2)),
  };
}

export function buildGameStateMatrix(
  analysis: DlsAnalysisResult,
  previousAnalysis?: DlsAnalysisResult | null
): GameStateMatrix {
  const bounds = getPitchBounds(analysis.pitchSegmentation?.polygon);
  const ballX = analysis.ball.x;
  const ballY = analysis.ball.y;
  const ballPitch = normalizeToPitch(ballX, ballY, bounds);

  const prevByTrack = new Map<string, { x: number; y: number }>();
  if (previousAnalysis?.isValidGameplay) {
    for (const p of previousAnalysis.players) {
      if (p.trackId) {
        prevByTrack.set(p.trackId, { x: p.x, y: p.y });
      }
    }
  }

  const players = analysis.players || [];
  const ourGroup = players.filter(
    (p) => p.team === "ours" || p.team === "goalkeeper_ours"
  );
  const oppGroup = players.filter(
    (p) => p.team === "opponent" || p.team === "goalkeeper_opponent"
  );

  const draftRows = players.map((p) => {
    const isOurs = p.team === "ours" || p.team === "goalkeeper_ours";
    const team: "ours" | "opponent" = isOurs ? "ours" : "opponent";
    const oppList = isOurs ? oppGroup : ourGroup;
    const sameList = (isOurs ? ourGroup : oppGroup).filter(
      (other) => other.id !== p.id
    );

    const ballDistance = aspectDistance(ballX, ballY, p.x, p.y);
    const dxToBall = Number((p.x - ballX).toFixed(1));
    const dyToBall = Number((p.y - ballY).toFixed(1));

    let nearestOpponentDist = 99.9;
    for (const opp of oppList) {
      const d = aspectDistance(p.x, p.y, opp.x, opp.y);
      if (d < nearestOpponentDist) nearestOpponentDist = d;
    }

    let nearestTeammateDist = 99.9;
    for (const mate of sameList) {
      const d = aspectDistance(p.x, p.y, mate.x, mate.y);
      if (d < nearestTeammateDist) nearestTeammateDist = d;
    }

    const prevPos = p.trackId ? prevByTrack.get(p.trackId) : undefined;
    const frameDeltaDist = prevPos
      ? aspectDistance(prevPos.x, prevPos.y, p.x, p.y)
      : null;

    const pitchCoord = normalizeToPitch(p.x, p.y, bounds);

    // Passing lane / threat classification
    let stateLabel: LaneOrThreatState;
    if (p.hasBall || ballDistance < 3.5) {
      stateLabel = isOurs ? "Ball Carrier" : "Immediate Press";
    } else if (isOurs) {
      // Check if an opponent intercepts the ball->player corridor
      let minLaneObstruction = 99.9;
      for (const opp of oppGroup) {
        const segDist = pointToSegmentDistance(
          opp.x,
          opp.y,
          ballX,
          ballY,
          p.x,
          p.y
        );
        if (segDist < minLaneObstruction) minLaneObstruction = segDist;
      }
      if (nearestOpponentDist < 7.5 || p.markingStatus === "marked") {
        stateLabel = "Marked";
      } else if (minLaneObstruction < 6.5) {
        stateLabel = "Contested Lane";
      } else {
        stateLabel = "Open Lane";
      }
    } else {
      if (ballDistance < 10) {
        stateLabel = "Immediate Press";
      } else if (ballDistance < 22) {
        stateLabel = "Closing";
      } else {
        stateLabel = "Recovering";
      }
    }

    return {
      playerId: p.id,
      trackId: p.trackId || p.id,
      team,
      rawTeam: p.team,
      role: p.role,
      label: p.label,
      x: Number(p.x.toFixed(1)),
      y: Number(p.y.toFixed(1)),
      pitchNx: pitchCoord.nx,
      pitchNy: pitchCoord.ny,
      dxToBall,
      dyToBall,
      ballDistance,
      ballProximityRank: 0,
      nearestOpponentDist: Number(nearestOpponentDist.toFixed(1)),
      nearestTeammateDist: Number(nearestTeammateDist.toFixed(1)),
      frameDeltaDist,
      markingStatus: p.markingStatus,
      hasBall: p.hasBall,
      isControlled: p.isControlled,
      stateLabel,
      confidence: p.confidence ?? 88,
    } satisfies GameStateMatrixRow;
  });

  // Sort by ballDistance ascending and assign proximity rank
  const sortedRows = [...draftRows]
    .sort((a, b) => a.ballDistance - b.ballDistance)
    .map((row, idx) => ({ ...row, ballProximityRank: idx + 1 }));

  const ourRows = sortedRows.filter((r) => r.team === "ours");
  const oppRows = sortedRows.filter((r) => r.team === "opponent");

  const computeCentroid = (list: GameStateMatrixRow[]) => {
    if (list.length === 0) return { x: 50, y: 50 };
    const sx = list.reduce((acc, r) => acc + r.x, 0);
    const sy = list.reduce((acc, r) => acc + r.y, 0);
    return {
      x: Number((sx / list.length).toFixed(1)),
      y: Number((sy / list.length).toFixed(1)),
    };
  };

  const computeSpread = (
    list: GameStateMatrixRow[],
    centroid: { x: number; y: number }
  ) => {
    if (list.length === 0) return 0;
    const sum = list.reduce(
      (acc, r) => acc + aspectDistance(r.x, r.y, centroid.x, centroid.y),
      0
    );
    return Number((sum / list.length).toFixed(1));
  };

  const oursCentroid = computeCentroid(ourRows);
  const opponentCentroid = computeCentroid(oppRows);

  const nearestOurDist = ourRows.length > 0 ? ourRows[0].ballDistance : 99.9;
  const nearestOppDist = oppRows.length > 0 ? oppRows[0].ballDistance : 99.9;

  const pressureRatio =
    nearestOppDist > 0
      ? Number(Math.min(9.9, Math.max(0.1, 12 / nearestOppDist)).toFixed(2))
      : 1;

  const openTargets = ourRows.filter((r) => r.stateLabel === "Open Lane");
  const bestOpenTarget =
    openTargets.length > 0
      ? [...openTargets].sort(
          (a, b) => b.nearestOpponentDist - a.nearestOpponentDist
        )[0]
      : null;

  const closestChallenger = oppRows.length > 0 ? oppRows[0] : null;

  return {
    ball: {
      x: Number(ballX.toFixed(1)),
      y: Number(ballY.toFixed(1)),
      pitchNx: ballPitch.nx,
      pitchNy: ballPitch.ny,
      carrier: analysis.ball.carrier,
      pitchZone: analysis.ball.pitchZone,
      nearestOurDist,
      nearestOppDist,
      pressureRatio,
    },
    teamSummary: {
      oursCount: ourRows.length,
      opponentCount: oppRows.length,
      oursCentroid,
      opponentCentroid,
      oursSpread: computeSpread(ourRows, oursCentroid),
      opponentSpread: computeSpread(oppRows, opponentCentroid),
      openPassingLanes: openTargets.length,
      bestOpenTarget,
      closestChallenger,
    },
    rows: sortedRows,
  };
}

export function buildMultiFrameTimeline(
  frames: FrameEntry[]
): FrameMatrixSnapshot[] {
  const snapshots: FrameMatrixSnapshot[] = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.status !== "done" || !f.analysis || !f.analysis.isValidGameplay) {
      continue;
    }
    const prev =
      i > 0 && frames[i - 1]?.analysis?.isValidGameplay
        ? frames[i - 1].analysis
        : null;
    const matrix = buildGameStateMatrix(f.analysis, prev);
    snapshots.push({
      frameIndex: f.frameIndex,
      timestampLabel: f.timestampLabel,
      ballX: matrix.ball.x,
      ballY: matrix.ball.y,
      ballCarrier: matrix.ball.carrier,
      nearestOurDist: matrix.ball.nearestOurDist,
      nearestOppDist: matrix.ball.nearestOppDist,
      openLanesCount: matrix.teamSummary.openPassingLanes,
      pressureLevel: f.analysis.matchSituation.pressureLevel,
      recommendedAction: f.analysis.recommendation.action,
      confidence: f.analysis.recommendation.confidence,
    });
  }
  return snapshots;
}

export function gameStateMatrixToCsv(matrix: GameStateMatrix): string {
  const headers = [
    "rank",
    "trackId",
    "team",
    "role",
    "label",
    "x_pct",
    "y_pct",
    "pitch_nx",
    "pitch_ny",
    "dx_ball",
    "dy_ball",
    "ball_dist",
    "nearest_opp_dist",
    "nearest_mate_dist",
    "frame_delta",
    "state",
    "confidence",
  ];
  const lines = [headers.join(",")];
  for (const r of matrix.rows) {
    lines.push(
      [
        r.ballProximityRank,
        r.trackId,
        r.team,
        r.role,
        `"${r.label.replace(/"/g, '""')}"`,
        r.x,
        r.y,
        r.pitchNx,
        r.pitchNy,
        r.dxToBall,
        r.dyToBall,
        r.ballDistance,
        r.nearestOpponentDist,
        r.nearestTeammateDist,
        r.frameDeltaDist ?? "",
        `"${r.stateLabel}"`,
        r.confidence,
      ].join(",")
    );
  }
  return lines.join("\n");
}
