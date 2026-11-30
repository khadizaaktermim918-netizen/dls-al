import type { DlsAnalysisResult, TacticalAction } from "../types/dls";
import { aspectDistance } from "../utils/gameStateMatrix";

interface MiniPitchRadarProps {
  analysis: DlsAnalysisResult;
  selectedPlayerId?: string | null;
  onSelectPlayer?: (playerId: string | null) => void;
}

const VECTOR_COLORS: Record<TacticalAction, string> = {
  PASS: "#34D399",
  THROUGH_PASS: "#38BDF8",
  SHOOT: "#FBBF24",
  DRIBBLE: "#C084FC",
  DEFEND: "#FB7185",
};

function clamp(val: number, min = 4, max = 96): number {
  if (!Number.isFinite(val)) return 50;
  return Math.max(min, Math.min(max, val));
}

export default function MiniPitchRadar({
  analysis,
  selectedPlayerId = null,
  onSelectPlayer,
}: MiniPitchRadarProps) {
  const vectorColor = VECTOR_COLORS[analysis.recommendation.action] || "#34D399";
  const ourPlayers = analysis.players.filter(
    (p) => p.team === "ours" || p.team === "goalkeeper_ours"
  );
  const opponentPlayers = analysis.players.filter(
    (p) => p.team === "opponent" || p.team === "goalkeeper_opponent"
  );

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            2D Tactical Pitch Map & Baseline Boxes
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {analysis.ball.pitchZone} · {ourPlayers.length} ours /{" "}
            {opponentPlayers.length} opponents · Pitch{" "}
            {analysis.pitchSegmentation?.coveragePercent ?? 68}%
          </p>
        </div>
        <span className="text-xs font-medium text-slate-600 tabular-nums">
          Ball ({Math.round(analysis.ball.x)}%, {Math.round(analysis.ball.y)}%)
        </span>
      </div>

      {/* 2D Pitch Radar SVG */}
      <div className="relative w-full aspect-[16/10] rounded-xl overflow-hidden bg-[#0E291E] border border-emerald-900/40">
        <svg
          viewBox="0 0 100 64"
          className="w-full h-full block"
          role="img"
          aria-label="2D tactical pitch radar showing detected player and ball positions"
        >
          {/* Pitch Stripes */}
          <rect x="0" y="0" width="100" height="64" fill="#0E291E" />
          <rect x="10" y="0" width="10" height="64" fill="#113124" />
          <rect x="30" y="0" width="10" height="64" fill="#113124" />
          <rect x="50" y="0" width="10" height="64" fill="#113124" />
          <rect x="70" y="0" width="10" height="64" fill="#113124" />
          <rect x="90" y="0" width="10" height="64" fill="#113124" />

          {/* Pitch Markings */}
          <rect
            x="4"
            y="4"
            width="92"
            height="56"
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="0.45"
          />
          <line
            x1="50"
            y1="4"
            x2="50"
            y2="60"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />
          <circle
            cx="50"
            cy="32"
            r="8"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />
          <circle cx="50" cy="32" r="0.7" fill="rgba(255,255,255,0.4)" />

          {/* Left Penalty Box */}
          <rect
            x="4"
            y="16"
            width="14"
            height="32"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />
          <rect
            x="4"
            y="24"
            width="5"
            height="16"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />

          {/* Right Penalty Box */}
          <rect
            x="82"
            y="16"
            width="14"
            height="32"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />
          <rect
            x="91"
            y="24"
            width="5"
            height="16"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />

          <defs>
            <marker
              id="radar-arrow"
              viewBox="0 0 10 10"
              refX="7"
              refY="5"
              markerWidth="3.8"
              markerHeight="3.8"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={vectorColor} />
            </marker>
          </defs>

          {/* Tactical Action Vector */}
          <line
            x1={clamp(analysis.recommendation.targetCoordinates.fromX)}
            y1={clamp((analysis.recommendation.targetCoordinates.fromY / 100) * 64, 5, 59)}
            x2={clamp(analysis.recommendation.targetCoordinates.toX)}
            y2={clamp((analysis.recommendation.targetCoordinates.toY / 100) * 64, 5, 59)}
            stroke={vectorColor}
            strokeWidth="0.9"
            strokeDasharray={
              analysis.recommendation.action === "THROUGH_PASS" ? "2 1.2" : undefined
            }
            markerEnd="url(#radar-arrow)"
          />

          {/* Players */}
          {analysis.players.map((p) => {
            const isOurs = p.team === "ours" || p.team === "goalkeeper_ours";
            const isSelected = selectedPlayerId === p.id;
            const cx = clamp(p.x);
            const cy = clamp((p.y / 100) * 64, 5, 59);
            return (
              <g key={p.id}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSelected ? "3.1" : p.isControlled ? "2.6" : "2.1"}
                  fill={isOurs ? "#10B981" : "#EF4444"}
                  stroke={isSelected || p.isControlled ? "#FCD34D" : "#FFFFFF"}
                  strokeWidth={isSelected || p.isControlled ? "0.75" : "0.45"}
                />
                <text
                  x={cx}
                  y={cy - 3.2}
                  textAnchor="middle"
                  fill="#F8FAFC"
                  fontSize="2.5"
                  fontWeight="600"
                >
                  {p.role}
                </text>
              </g>
            );
          })}

          {/* Selected Player Relative Ball Distance Vector */}
          {selectedPlayerId &&
            (() => {
              const target = analysis.players.find(
                (p) => p.id === selectedPlayerId
              );
              if (!target) return null;
              return (
                <line
                  x1={clamp(analysis.ball.x)}
                  y1={clamp((analysis.ball.y / 100) * 64, 5, 59)}
                  x2={clamp(target.x)}
                  y2={clamp((target.y / 100) * 64, 5, 59)}
                  stroke="#FCD34D"
                  strokeWidth="0.65"
                  strokeDasharray="1.4 1"
                />
              );
            })()}

          {/* Football */}
          <circle
            cx={clamp(analysis.ball.x)}
            cy={clamp((analysis.ball.y / 100) * 64, 5, 59)}
            r="1.5"
            fill="#FBBF24"
            stroke="#0F172A"
            strokeWidth="0.45"
          />
        </svg>
      </div>

      {/* Detected Player Bounding Box Roster Table */}
      <div className="divide-y divide-slate-100 border-t border-slate-100">
        {analysis.players.map((player) => {
          const isOurs =
            player.team === "ours" || player.team === "goalkeeper_ours";
          const isSelected = selectedPlayerId === player.id;
          return (
            <button
              key={player.id}
              type="button"
              onClick={() =>
                onSelectPlayer?.(isSelected ? null : player.id)
              }
              className={`w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between gap-3 text-sm text-left transition-colors cursor-pointer ${
                isSelected ? "bg-amber-50" : "hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                    isOurs ? "bg-emerald-600" : "bg-rose-600"
                  }`}
                />
                <span className="font-semibold text-slate-900 text-xs tabular-nums shrink-0">
                  {player.trackId}
                </span>
                <span className="font-medium text-slate-800 truncate">
                  {player.label}
                </span>
                <span className="text-xs text-slate-500 whitespace-nowrap">
                  {player.role}
                  {player.hasBall ? " · Ball" : ""}
                  {player.isControlled ? " · Active" : ""}
                </span>
              </div>

              <div className="flex items-center gap-2.5 text-xs text-slate-500 tabular-nums shrink-0">
                <span className="text-slate-700 font-medium">
                  d={aspectDistance(
                    analysis.ball.x,
                    analysis.ball.y,
                    player.x,
                    player.y
                  ).toFixed(1)}
                  u
                </span>
                <span>
                  ({Math.round(player.x)}%, {Math.round(player.y)}%)
                </span>
                <span className="text-slate-600">
                  {player.confidence ?? 88}%
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
