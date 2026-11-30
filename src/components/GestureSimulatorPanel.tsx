import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Check,
  Code2,
  Copy,
  Hand,
  MousePointerClick,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Terminal,
} from "lucide-react";
import type { DlsAnalysisResult } from "../types/dls";
import type { DecisionEngineResult } from "../utils/decisionEngine";
import {
  ALL_GESTURE_ACTIONS,
  buildGesturePlan,
  DEFAULT_HUMANIZATION_CONFIG,
  dispatchSyntheticPointerEvent,
  evaluateTouchStepPoint,
  HUMANIZATION_PRESETS,
  mapDecisionToGestureAction,
  sampleCursorsAtTime,
  SCREEN_RESOLUTIONS,
  type GestureActionType,
  type GesturePlan,
  type HumanizationConfig,
  type HumanizationPresetId,
  type LiveTouchCursor,
  type ReactionWaitState,
  type ScreenResolutionId,
} from "../utils/gestureSimulator";

const HUMANIZATION_STORAGE_KEY = "dls_ai_accessibility_humanization_v1";

function loadHumanizationConfig(): HumanizationConfig {
  try {
    const raw = localStorage.getItem(HUMANIZATION_STORAGE_KEY);
    if (!raw) return DEFAULT_HUMANIZATION_CONFIG;
    const parsed = JSON.parse(raw) as Partial<HumanizationConfig>;
    return {
      enabled:
        typeof parsed.enabled === "boolean"
          ? parsed.enabled
          : DEFAULT_HUMANIZATION_CONFIG.enabled,
      preset: parsed.preset || DEFAULT_HUMANIZATION_CONFIG.preset,
      reactionDelayMinMs:
        typeof parsed.reactionDelayMinMs === "number"
          ? parsed.reactionDelayMinMs
          : DEFAULT_HUMANIZATION_CONFIG.reactionDelayMinMs,
      reactionDelayMaxMs:
        typeof parsed.reactionDelayMaxMs === "number"
          ? parsed.reactionDelayMaxMs
          : DEFAULT_HUMANIZATION_CONFIG.reactionDelayMaxMs,
      curveIntensityPct:
        typeof parsed.curveIntensityPct === "number"
          ? parsed.curveIntensityPct
          : DEFAULT_HUMANIZATION_CONFIG.curveIntensityPct,
      tapJitterPx:
        typeof parsed.tapJitterPx === "number"
          ? parsed.tapJitterPx
          : DEFAULT_HUMANIZATION_CONFIG.tapJitterPx,
      durationVariancePct:
        typeof parsed.durationVariancePct === "number"
          ? parsed.durationVariancePct
          : DEFAULT_HUMANIZATION_CONFIG.durationVariancePct,
    };
  } catch {
    return DEFAULT_HUMANIZATION_CONFIG;
  }
}

interface GestureSimulatorPanelProps {
  analysis: DlsAnalysisResult;
  engineEvaluation: DecisionEngineResult;
  surfaceRef: RefObject<HTMLDivElement | null>;
  showTouchHud: boolean;
  onToggleTouchHud: () => void;
  autoExecuteOnFrame: boolean;
  onToggleAutoExecute: () => void;
  frameExecutionKey: string;
  onLiveCursorsChange: (cursors: LiveTouchCursor[]) => void;
  onActivePlanChange: (plan: GesturePlan | null) => void;
  onReactionWaitChange?: (state: ReactionWaitState | null) => void;
}

export default function GestureSimulatorPanel({
  analysis,
  engineEvaluation,
  surfaceRef,
  showTouchHud,
  onToggleTouchHud,
  autoExecuteOnFrame,
  onToggleAutoExecute,
  frameExecutionKey,
  onLiveCursorsChange,
  onActivePlanChange,
  onReactionWaitChange,
}: GestureSimulatorPanelProps) {
  const [resolutionId, setResolutionId] =
    useState<ScreenResolutionId>("2400x1080");
  const [overrideAction, setOverrideAction] =
    useState<GestureActionType | null>(null);
  const [humanization, setHumanization] = useState<HumanizationConfig>(() =>
    loadHumanizationConfig()
  );
  const [rollSeed, setRollSeed] = useState(0);
  const [isExecuting, setIsExecuting] = useState(false);
  const [activeStepIds, setActiveStepIds] = useState<string[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [reactionWaitState, setReactionWaitState] =
    useState<ReactionWaitState | null>(null);
  const [lastExecutionText, setLastExecutionText] = useState<string | null>(
    null
  );
  const [copiedKey, setCopiedKey] = useState<
    "adb" | "json" | "a11y" | "kotlin" | null
  >(null);

  const rafRef = useRef<number | null>(null);
  const executionRunIdRef = useRef<number>(0);

  useEffect(() => {
    try {
      localStorage.setItem(
        HUMANIZATION_STORAGE_KEY,
        JSON.stringify(humanization)
      );
    } catch {
      // ignore
    }
  }, [humanization]);

  const autoMappedAction = useMemo(
    () => mapDecisionToGestureAction(engineEvaluation),
    [engineEvaluation]
  );

  const currentPlan = useMemo(
    () =>
      buildGesturePlan(
        analysis,
        engineEvaluation,
        resolutionId,
        overrideAction,
        humanization
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [analysis, engineEvaluation, resolutionId, overrideAction, humanization, rollSeed]
  );

  useEffect(() => {
    onActivePlanChange(currentPlan);
  }, [currentPlan, onActivePlanChange]);

  const stopExecution = useCallback(() => {
    executionRunIdRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsExecuting(false);
    setActiveStepIds([]);
    setReactionWaitState(null);
    onReactionWaitChange?.(null);
    onLiveCursorsChange([]);
  }, [onLiveCursorsChange, onReactionWaitChange]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const executePlan = useCallback(
    (planToRun: GesturePlan) => {
      stopExecution();
      const runId = ++executionRunIdRef.current;
      const startedSteps = new Set<string>();
      const endedSteps = new Set<string>();

      onActivePlanChange(planToRun);
      setIsExecuting(true);
      setElapsedMs(0);

      const startTime = performance.now();

      const tick = (now: number) => {
        if (executionRunIdRef.current !== runId) return;
        const elapsed = now - startTime;
        setElapsedMs(Math.min(planToRun.totalDurationMs, Math.round(elapsed)));

        const surface = surfaceRef.current;

        if (elapsed >= planToRun.reactionDelayMs) {
          const touchElapsed = elapsed - planToRun.reactionDelayMs;
          for (const step of planToRun.steps) {
            const stepStart = step.startOffsetMs;
            const stepEnd = step.startOffsetMs + step.durationMs;

            if (touchElapsed >= stepStart && !startedSteps.has(step.id)) {
              startedSteps.add(step.id);
              dispatchSyntheticPointerEvent(
                surface,
                "pointerdown",
                step.normStart.x,
                step.normStart.y,
                step.pointerId
              );
            }

            if (
              touchElapsed > stepStart &&
              touchElapsed < stepEnd &&
              step.eventKind === "swipe"
            ) {
              const rawProgress =
                (touchElapsed - stepStart) / Math.max(1, step.durationMs);
              const { x: curX, y: curY } = evaluateTouchStepPoint(
                step,
                rawProgress,
                planToRun.humanizationApplied
              );
              dispatchSyntheticPointerEvent(
                surface,
                "pointermove",
                curX,
                curY,
                step.pointerId
              );
            }

            if (touchElapsed >= stepEnd && !endedSteps.has(step.id)) {
              endedSteps.add(step.id);
              dispatchSyntheticPointerEvent(
                surface,
                "pointerup",
                step.normEnd.x,
                step.normEnd.y,
                step.pointerId
              );
            }
          }
        }

        const {
          cursors,
          activeStepIds: activeIds,
          reactionWait,
        } = sampleCursorsAtTime(planToRun, elapsed);
        setActiveStepIds(activeIds);
        setReactionWaitState(reactionWait);
        onReactionWaitChange?.(reactionWait);
        onLiveCursorsChange(cursors);

        if (elapsed < planToRun.totalDurationMs + 40) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          setIsExecuting(false);
          setActiveStepIds([]);
          setReactionWaitState(null);
          onReactionWaitChange?.(null);
          onLiveCursorsChange([]);
          setLastExecutionText(
            `Dispatched ${planToRun.actionType} (${planToRun.subLabel}) · Reaction ${planToRun.reactionDelayMs}ms + ${planToRun.activeTouchDurationMs}ms gesture · ${
              planToRun.humanizationApplied ? "Curved & Jittered" : "Fixed Linear"
            }`
          );
        }
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [
      onActivePlanChange,
      onLiveCursorsChange,
      onReactionWaitChange,
      stopExecution,
      surfaceRef,
    ]
  );

  // Auto-execute when switching frames if Auto-Execute is enabled
  const prevFrameKeyRef = useRef<string>(frameExecutionKey);
  useEffect(() => {
    if (prevFrameKeyRef.current !== frameExecutionKey) {
      prevFrameKeyRef.current = frameExecutionKey;
      if (autoExecuteOnFrame) {
        const autoPlan = buildGesturePlan(
          analysis,
          engineEvaluation,
          resolutionId,
          null,
          humanization
        );
        executePlan(autoPlan);
      }
    }
  }, [
    analysis,
    autoExecuteOnFrame,
    engineEvaluation,
    executePlan,
    frameExecutionKey,
    humanization,
    resolutionId,
  ]);

  const handleActionTrigger = (action: GestureActionType) => {
    setOverrideAction(action);
    setRollSeed((s) => s + 1);
    const plan = buildGesturePlan(
      analysis,
      engineEvaluation,
      resolutionId,
      action,
      humanization
    );
    executePlan(plan);
  };

  const handleExecuteWithFreshSample = () => {
    setRollSeed((s) => s + 1);
    const freshPlan = buildGesturePlan(
      analysis,
      engineEvaluation,
      resolutionId,
      overrideAction,
      humanization
    );
    executePlan(freshPlan);
  };

  const applyPreset = (presetId: Exclude<HumanizationPresetId, "custom">) => {
    const p = HUMANIZATION_PRESETS[presetId];
    setHumanization({
      enabled: true,
      preset: presetId,
      reactionDelayMinMs: p.reactionDelayMinMs,
      reactionDelayMaxMs: p.reactionDelayMaxMs,
      curveIntensityPct: p.curveIntensityPct,
      tapJitterPx: p.tapJitterPx,
      durationVariancePct: p.durationVariancePct,
    });
    setRollSeed((s) => s + 1);
  };

  const updateCustomField = (
    patch: Partial<Omit<HumanizationConfig, "preset">>
  ) => {
    setHumanization((prev) => {
      const nextMin =
        patch.reactionDelayMinMs !== undefined
          ? patch.reactionDelayMinMs
          : prev.reactionDelayMinMs;
      const nextMax =
        patch.reactionDelayMaxMs !== undefined
          ? patch.reactionDelayMaxMs
          : prev.reactionDelayMaxMs;
      return {
        ...prev,
        ...patch,
        preset: "custom",
        reactionDelayMinMs: Math.min(nextMin, nextMax),
        reactionDelayMaxMs: Math.max(nextMin, nextMax),
      };
    });
    setRollSeed((s) => s + 1);
  };

  const copyPayload = async (
    key: "adb" | "json" | "a11y" | "kotlin",
    text: string
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <section
      aria-label="Automated clicker and Accessibility Service simulator"
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <MousePointerClick className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">
              Automated Clicker & Accessibility Service Simulator
            </h2>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            Aim {currentPlan.aimAngleDeg}° · Reaction{" "}
            {currentPlan.reactionDelayMs}ms · Gesture{" "}
            {currentPlan.activeTouchDurationMs}ms · Total{" "}
            {currentPlan.totalDurationMs}ms
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Target device screen resolution"
            value={resolutionId}
            onChange={(e) =>
              setResolutionId(e.target.value as ScreenResolutionId)
            }
            className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            {Object.values(SCREEN_RESOLUTIONS).map((res) => (
              <option key={res.id} value={res.id}>
                {res.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleTouchHud}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showTouchHud
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            }`}
          >
            <Hand className="w-3.5 h-3.5" />
            <span>{showTouchHud ? "Hide Touch HUD" : "Show Touch HUD"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleAutoExecute}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              autoExecuteOnFrame
                ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            }`}
          >
            Auto-Run on Frame: {autoExecuteOnFrame ? "On" : "Off"}
          </button>

          {isExecuting ? (
            <button
              type="button"
              onClick={stopExecution}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleExecuteWithFreshSample}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Execute {currentPlan.actionType}</span>
            </button>
          )}
        </div>
      </div>

      {/* Accessibility Service Humanization Configuration */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 bg-white space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <div>
              <h3 className="text-xs sm:text-sm font-semibold text-slate-900">
                Accessibility Service Humanization Profile
              </h3>
              <p className="text-[11px] text-slate-500">
                Variable human reaction latency, quadratic Bézier thumb arcs, and bounded Gaussian tap timing & jitter
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setHumanization((prev) => ({
                  ...prev,
                  enabled: !prev.enabled,
                }))
              }
              className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                humanization.enabled
                  ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                  : "border-slate-300 bg-slate-100 text-slate-700"
              }`}
            >
              {humanization.enabled ? "Humanized: On" : "Robotic (Fixed)"}
            </button>

            {(["casual", "pro", "fast"] as const).map((pid) => (
              <button
                key={pid}
                type="button"
                onClick={() => applyPreset(pid)}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  humanization.enabled && humanization.preset === pid
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                }`}
              >
                {HUMANIZATION_PRESETS[pid].label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setRollSeed((s) => s + 1)}
              className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              title="Sample a new randomized delay, curve, and jitter pattern"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Re-roll</span>
            </button>
          </div>
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums ${
            humanization.enabled ? "" : "opacity-50 pointer-events-none"
          }`}
        >
          {/* Reaction Delay Range */}
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Reaction Delay
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {humanization.reactionDelayMinMs}–
                {humanization.reactionDelayMaxMs} ms
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Min ms</span>
                <input
                  type="number"
                  min={40}
                  max={450}
                  step={5}
                  value={humanization.reactionDelayMinMs}
                  onChange={(e) =>
                    updateCustomField({
                      reactionDelayMinMs: Math.max(
                        40,
                        Math.min(450, Number(e.target.value) || 40)
                      ),
                    })
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Max ms</span>
                <input
                  type="number"
                  min={60}
                  max={600}
                  step={5}
                  value={humanization.reactionDelayMaxMs}
                  onChange={(e) =>
                    updateCustomField({
                      reactionDelayMaxMs: Math.max(
                        60,
                        Math.min(600, Number(e.target.value) || 60)
                      ),
                    })
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
            </div>
          </div>

          {/* Curved Path Intensity */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 block">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Curved Path Arc
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {humanization.curveIntensityPct}% Bézier
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={75}
              step={1}
              value={humanization.curveIntensityPct}
              onChange={(e) =>
                updateCustomField({
                  curveIntensityPct: Number(e.target.value),
                })
              }
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <div className="text-[10px] text-slate-500">
              Smoothstep thumb acceleration along quadratic curve
            </div>
          </label>

          {/* Tap Landing Jitter */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 block">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Tap Landing Jitter
              </span>
              <span className="font-mono font-semibold text-slate-900">
                ±{humanization.tapJitterPx} px
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={24}
              step={1}
              value={humanization.tapJitterPx}
              onChange={(e) =>
                updateCustomField({ tapJitterPx: Number(e.target.value) })
              }
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <div className="text-[10px] text-slate-500">
              Bell-curve offset around button & joystick centers
            </div>
          </label>

          {/* Timing Variance */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 block">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Hold & Tap Variance
              </span>
              <span className="font-mono font-semibold text-slate-900">
                ±{humanization.durationVariancePct}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={40}
              step={1}
              value={humanization.durationVariancePct}
              onChange={(e) =>
                updateCustomField({
                  durationVariancePct: Number(e.target.value),
                })
              }
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <div className="text-[10px] text-slate-500">
              Randomizes hold duration & multi-finger stagger
            </div>
          </label>
        </div>
      </div>

      {/* Action Selector & Instant Execution Triggers */}
      <div className="px-4 sm:px-5 py-3.5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setOverrideAction(null);
              setRollSeed((s) => s + 1);
              executePlan(
                buildGesturePlan(
                  analysis,
                  engineEvaluation,
                  resolutionId,
                  null,
                  humanization
                )
              );
            }}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              overrideAction === null
                ? "border-emerald-700 bg-emerald-700 text-white"
                : "border-slate-200 bg-white hover:bg-slate-50 text-slate-800"
            }`}
          >
            Auto ({autoMappedAction})
          </button>

          {ALL_GESTURE_ACTIONS.map((act) => {
            const isSelected =
              (overrideAction ?? autoMappedAction) === act.id &&
              overrideAction !== null;
            return (
              <button
                key={act.id}
                type="button"
                onClick={() => handleActionTrigger(act.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                }`}
              >
                {act.label}
              </button>
            );
          })}
        </div>

        <div className="text-xs text-slate-600 tabular-nums">
          {isExecuting
            ? reactionWaitState?.active
              ? `Simulating human reaction delay · ${reactionWaitState.remainingMs} / ${reactionWaitState.totalMs} ms`
              : `Executing curved path · ${elapsedMs} / ${currentPlan.totalDurationMs} ms`
            : lastExecutionText ||
              `Ready: ${currentPlan.subLabel} · Sampled reaction ${currentPlan.reactionDelayMs}ms`}
        </div>
      </div>

      {/* Touch Event Coordinate Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs sm:text-[13px] tabular-nums">
          <thead>
            <tr className="border-b border-slate-200 bg-white text-slate-500 font-medium">
              <th className="py-2.5 pl-4 sm:pl-5 pr-2 whitespace-nowrap">
                Step
              </th>
              <th className="py-2.5 px-2 whitespace-nowrap">Pointer</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Control</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Path / Jitter</th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Screen ({currentPlan.resolution.width}×
                {currentPlan.resolution.height})
              </th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Timing (+Reaction)
              </th>
              <th className="py-2.5 pl-2 pr-4 sm:pr-5 whitespace-nowrap">
                Android ADB Command
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {currentPlan.steps.map((step) => {
              const isFiring = activeStepIds.includes(step.id);
              const pxText =
                step.eventKind === "swipe"
                  ? `(${step.pixelStart.x},${step.pixelStart.y}) → (${step.pixelEnd.x},${step.pixelEnd.y})`
                  : `(${step.pixelStart.x}, ${step.pixelStart.y})`;
              const pathDesc =
                step.eventKind === "swipe" && step.pixelControl
                  ? `Bézier Q(${step.pixelControl.x},${step.pixelControl.y})`
                  : step.jitterOffsetPx.dx !== 0 || step.jitterOffsetPx.dy !== 0
                    ? `Jitter ${step.jitterOffsetPx.dx >= 0 ? "+" : ""}${step.jitterOffsetPx.dx},${step.jitterOffsetPx.dy >= 0 ? "+" : ""}${step.jitterOffsetPx.dy}px`
                    : `${step.eventKind} (fixed)`;
              const absStartMs =
                currentPlan.reactionDelayMs + step.startOffsetMs;

              return (
                <tr
                  key={step.id}
                  className={`h-10 transition-colors ${
                    isFiring ? "bg-amber-50 font-medium" : "hover:bg-slate-50/70"
                  }`}
                >
                  <td className="py-2 pl-4 sm:pl-5 pr-2 font-mono text-slate-500">
                    #{step.stepIndex}
                  </td>
                  <td className="py-2 px-2 whitespace-nowrap text-slate-700">
                    Touch {step.pointerId}
                  </td>
                  <td className="py-2 px-2 font-medium text-slate-900 whitespace-nowrap">
                    {step.controlName}
                  </td>
                  <td className="py-2 px-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                    {pathDesc}
                  </td>
                  <td className="py-2 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {pxText}
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-slate-600 whitespace-nowrap">
                    +{absStartMs}ms · {step.durationMs}ms
                  </td>
                  <td className="py-2 pl-2 pr-4 sm:pr-5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                    {step.adbCommand}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Footer Export & Bridge Scope Note */}
      <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-600 max-w-xl">
          Browser execution simulates the reaction pause, curved Bézier paths, and jittered PointerEvents in the preview canvas. Export the Accessibility Service JSON or Kotlin GestureDescription for an Android companion service.
        </p>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              void copyPayload(
                "a11y",
                currentPlan.accessibilityServiceConfigJson
              )
            }
            className="min-h-[34px] px-3 py-1 rounded-xl border border-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-900 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copiedKey === "a11y" ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied A11y JSON</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Copy Accessibility JSON</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              void copyPayload(
                "kotlin",
                currentPlan.accessibilityKotlinSnippet
              )
            }
            className="min-h-[34px] px-3 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copiedKey === "kotlin" ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied Kotlin</span>
              </>
            ) : (
              <>
                <Code2 className="w-3.5 h-3.5" />
                <span>Copy Kotlin Gesture</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void copyPayload("adb", currentPlan.adbScript)}
            className="min-h-[34px] px-3 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copiedKey === "adb" ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied ADB</span>
              </>
            ) : (
              <>
                <Terminal className="w-3.5 h-3.5" />
                <span>Copy ADB Script</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              void copyPayload("json", JSON.stringify(currentPlan, null, 2))
            }
            className="min-h-[34px] px-3 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copiedKey === "json" ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied Plan</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Touch JSON</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
