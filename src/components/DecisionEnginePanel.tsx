import { useMemo } from "react";
import {
  ArrowRight,
  Cpu,
  Crosshair,
  Footprints,
  Shield,
  Zap,
} from "lucide-react";
import type { DlsAnalysisResult, TacticalAction } from "../types/dls";
import {
  evaluateGameStateMatrix,
  type DecisionEngineResult,
} from "../utils/decisionEngine";

interface DecisionEnginePanelProps {
  analysis: DlsAnalysisResult;
  previousAnalysis?: DlsAnalysisResult | null;
  showEngineVectorOnCanvas?: boolean;
  onToggleEngineVector?: () => void;
  onSelectPlayer?: (playerId: string | null) => void;
}

const ACTION_ICONS: Record<TacticalAction, typeof ArrowRight> = {
  PASS: ArrowRight,
  THROUGH_PASS: Zap,
  SHOOT: Crosshair,
  DRIBBLE: Footprints,
  DEFEND: Shield,
};

const ACTION_BAR_COLORS: Record<TacticalAction, string> = {
  PASS: "bg-emerald-600",
  THROUGH_PASS: "bg-sky-500",
  SHOOT: "bg-amber-500",
  DRIBBLE: "bg-violet-600",
  DEFEND: "bg-rose-600",
};

const STATUS_TEXT_STYLES: Record<string, string> = {
  Triggered: "text-amber-700 font-semibold",
  Favorable: "text-emerald-700 font-semibold",
  Blocked: "text-rose-700 font-semibold",
  Neutral: "text-slate-500",
};

export default function DecisionEnginePanel({
  analysis,
  previousAnalysis = null,
  showEngineVectorOnCanvas = false,
  onToggleEngineVector,
  onSelectPlayer,
}: DecisionEnginePanelProps) {
  const evaluation: DecisionEngineResult = useMemo(
    () => evaluateGameStateMatrix(analysis, previousAnalysis),
    [analysis, previousAnalysis]
  );

  const PrimaryIcon = ACTION_ICONS[evaluation.primaryAction] || ArrowRight;

  return (
    <section
      aria-label="Decision engine evaluation"
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">
              Decision Engine Evaluation
            </h2>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            Deterministic rule & score mapping from Game State Matrix ·{" "}
            {evaluation.matchesVisionAction
              ? "Aligned with AI Vision recommendation"
              : `Matrix suggests ${evaluation.primaryLabel} (${evaluation.primarySubType}) vs Vision ${analysis.recommendation.action.replace("_", " ")}`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {evaluation.targetPlayer && onSelectPlayer && (
            <button
              type="button"
              onClick={() => onSelectPlayer(evaluation.targetPlayer!.playerId)}
              className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
            >
              Highlight {evaluation.targetPlayer.trackId}
            </button>
          )}
          {onToggleEngineVector && (
            <button
              type="button"
              onClick={onToggleEngineVector}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showEngineVectorOnCanvas
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800"
              }`}
            >
              {showEngineVectorOnCanvas
                ? "Showing Engine Vector"
                : "Preview Engine Vector"}
            </button>
          )}
        </div>
      </div>

      {/* Evaluated Optimal Action Banner */}
      <div className="px-4 sm:px-5 py-4 bg-slate-50/60 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="text-xs font-medium text-slate-500 tabular-nums">
            Optimal Matrix Decision · {evaluation.primarySubType} ·{" "}
            {evaluation.confidence}% engine confidence
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
              {evaluation.primaryLabel} ({evaluation.primarySubType})
            </span>
            <span className="text-xs font-medium text-emerald-800">
              Control: {evaluation.dlsButtonHint}
            </span>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            {evaluation.rationaleEn}
          </p>
          <p className="text-sm text-slate-800 font-bengali leading-relaxed">
            {evaluation.rationaleBn}
          </p>
        </div>

        <div className="w-12 h-12 rounded-2xl border border-slate-200 bg-white flex items-center justify-center text-emerald-700 shrink-0">
          <PrimaryIcon className="w-6 h-6" />
        </div>
      </div>

      {/* 3 Primary Condition Signals */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
        <div>
          <div className="text-xs text-slate-500">Opponent Distance</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            {evaluation.signals.nearestOppDist.toFixed(1)} u to ball
          </div>
          <div className="text-xs text-slate-500">
            {evaluation.signals.nearestOppDist < 10.5
              ? "Press zone (<10.5 u) · quick release favored"
              : evaluation.signals.nearestOppDist >= 14.0
                ? "Open pocket (>=14.0 u) · dribble space available"
                : "Moderate gap · balanced options"}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500">Teammate Availability</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            {evaluation.signals.openPassingLanes} open ·{" "}
            {evaluation.signals.forwardRunnersCount} forward runners
          </div>
          <div className="text-xs text-slate-500">
            {evaluation.targetPlayer
              ? `Best target: ${evaluation.targetPlayer.trackId} (${evaluation.targetPlayer.nearestOpponentDist} u clear)`
              : `${evaluation.signals.contestedPassingLanes} contested support lanes`}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500">Pitch Control & Depth</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            {evaluation.pitchControlPct}% ours · {evaluation.attackProgressPct}%
            attack depth
          </div>
          <div className="text-xs text-slate-500">
            {evaluation.inShootingZone
              ? "Inside shooting angle & range"
              : `Ball carrier: ${evaluation.signals.ballCarrier}`}
          </div>
        </div>
      </div>

      {/* Action Scoring Breakdown + Condition Rule Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-100">
        {/* Left: 5-Action Score Bars */}
        <div className="lg:col-span-5 p-4 sm:p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-900">
              Action Scoring Matrix (0–100)
            </h3>
            <span className="text-xs text-slate-500">Sorted by utility</span>
          </div>

          <div className="space-y-3">
            {evaluation.actionScores.map((item, idx) => {
              const barColor =
                ACTION_BAR_COLORS[item.action] || "bg-emerald-600";
              return (
                <div key={item.action} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                    <span
                      className={
                        idx === 0
                          ? "font-semibold text-slate-900"
                          : "font-medium text-slate-700"
                      }
                    >
                      {item.label} ·{" "}
                      <span className="text-slate-500 font-normal">
                        {item.subType}
                      </span>
                    </span>
                    <span className="font-mono font-semibold text-slate-900">
                      {item.score}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${item.score}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug">
                    {item.reasons.slice(0, 2).join(" · ")}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Evaluated Condition Gates Table */}
        <div className="lg:col-span-7 p-4 sm:p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-900">
              Evaluated Condition Gates
            </h3>
            <span className="text-xs text-slate-500">
              Matrix signals → DLS action bias
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-medium">
                  <th className="py-2 pr-3 whitespace-nowrap">Condition</th>
                  <th className="py-2 px-2 whitespace-nowrap">Measured</th>
                  <th className="py-2 px-2 whitespace-nowrap">Rule</th>
                  <th className="py-2 px-2 whitespace-nowrap">Status</th>
                  <th className="py-2 pl-2 whitespace-nowrap">Action Bias</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {evaluation.conditions.map((cond) => (
                  <tr key={cond.id} className="h-9">
                    <td className="py-1.5 pr-3 font-medium text-slate-900 whitespace-nowrap">
                      {cond.factor}
                    </td>
                    <td className="py-1.5 px-2 font-mono text-slate-700 whitespace-nowrap">
                      {cond.measuredValue}
                    </td>
                    <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap">
                      {cond.thresholdRule}
                    </td>
                    <td
                      className={`py-1.5 px-2 whitespace-nowrap ${
                        STATUS_TEXT_STYLES[cond.status] || "text-slate-600"
                      }`}
                    >
                      {cond.status}
                    </td>
                    <td className="py-1.5 pl-2 text-slate-700 whitespace-nowrap">
                      {cond.mappedBias}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
