/** Experiment telemetry; independent of the v4 runtime program and simulation time. */
export interface TokenUsage {
  promptTokens:number;completionTokens:number;totalTokens:number;
  /** Optional reported subsets. Missing values remain unknown, never zero. */
  cachedPromptTokens?:number;uncachedPromptTokens?:number;reasoningCompletionTokens?:number;
}
export interface ExperimentUsage extends TokenUsage {
  calls:number;reportedCalls:number;
  /** Calls with a complete input cache split; its sum can cover fewer calls than promptTokens. */
  cacheReportedCalls?:number;
  source?:'codex-subagents';workflowCalls?:number;
}
export interface ExperimentTiming {startedAt:number;finishedAt?:number;elapsedMs:number}
export interface ExperimentStats {usage:ExperimentUsage;timing:ExperimentTiming}
