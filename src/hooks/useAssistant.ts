"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { resolveCopilotInput } from "@/lib/copilot/resolver";
import { canonicalAssistantAction, reportForAction } from "@/lib/ai/actions";
import { readAssistantSession, type AssistantSession } from "@/lib/ai/session";
import { loadAssistantReport } from "@/lib/ai/reports";
import { ASSISTANT_FEATURES, type AssistantExplanation, type AssistantReportKind } from "@/lib/ai/types";
import type { CopilotAction, CopilotContext } from "@/lib/copilot/types";

export function useAssistant() {
  const businessId = useStore(s => s.business.id);
  const selectedPeriod = useStore(s => s.selectedPeriod);
  const activeModule = useStore(s => s.activeModule);
  const periodLocks = useStore(s => s.periodLocks);
  const scope = `${businessId}:${selectedPeriod}:${activeModule}`;
  const [session, setSession] = useState<{ businessId: string; data: AssistantSession | null; error: string } | null>(null);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [input, setInput] = useState("");
  const [result, setResult] = useState<{ scope: string; data: AssistantExplanation } | null>(null);
  const [notice, setNotice] = useState<{ scope: string; message: string } | null>(null);
  const [busyScope, setBusyScope] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const currentSession = session?.businessId === businessId ? session : null;
  const context: CopilotContext = {
    activeModule, selectedPeriod, periodLocks,
    permissions: currentSession?.data?.permissions ?? [], role: currentSession?.data?.role,
  };
  const decision = useMemo(() => resolveCopilotInput(input, context), [input, activeModule, selectedPeriod, periodLocks, currentSession]);

  useEffect(() => {
    const controller = new AbortController();
    setSession(null);
    void readAssistantSession(businessId, controller.signal).then(data => {
      if (!controller.signal.aborted) setSession({ businessId, data, error: "" });
    }).catch(() => {
      if (!controller.signal.aborted) setSession({ businessId, data: null, error: "Assistant permissions are unavailable. Your workspace is still available." });
    });
    return () => controller.abort();
  }, [businessId, sessionAttempt]);

  useEffect(() => {
    pending.current?.abort();
    setInput("");
    setBusyScope(null);
    setResult(null);
    setNotice(null);
    return () => pending.current?.abort();
  }, [scope]);

  function cancel() {
    pending.current?.abort();
    pending.current = null;
    setBusyScope(null);
  }

  function updateInput(value: string) {
    cancel();
    setInput(value.slice(0, 500));
    setResult(null);
    setNotice(null);
  }

  function stillCurrent(captured: string) {
    const state = useStore.getState();
    return captured === `${state.business.id}:${state.selectedPeriod}:${state.activeModule}`;
  }

  async function explain(kind: AssistantReportKind) {
    if (!ASSISTANT_FEATURES.explanations) return;
    cancel();
    const controller = new AbortController();
    pending.current = controller;
    const captured = scope;
    setBusyScope(captured);
    setResult(null);
    setNotice(null);
    try {
      const data = await loadAssistantReport(kind, selectedPeriod, businessId, controller.signal);
      if (!controller.signal.aborted && stillCurrent(captured)) setResult({ scope: captured, data });
    } catch (error) {
      if (!controller.signal.aborted && stillCurrent(captured)) setNotice({ scope: captured, message: error instanceof Error ? error.message : "This explanation is unavailable. Open the source report to continue." });
    } finally {
      if (pending.current === controller) { pending.current = null; setBusyScope(null); }
    }
  }

  async function confirm(onAction: (action: CopilotAction) => void) {
    if (!decision.action || decision.status !== "action" || busyScope) return;
    const kind = reportForAction(decision.action.id);
    if (kind) return explain(kind);
    cancel();
    const controller = new AbortController();
    pending.current = controller;
    const captured = scope;
    const proposed = decision.action;
    setBusyScope(captured);
    setNotice(null);
    try {
      const verified = await readAssistantSession(businessId, controller.signal);
      if (controller.signal.aborted || !stillCurrent(captured)) return;
      const action = canonicalAssistantAction(proposed, { ...context, permissions: verified.permissions });
      if (!action) throw new Error("This action is unavailable for your current permissions or period. Use the existing workspace controls.");
      // This callback can only navigate, filter, download, or open an existing form.
      onAction(action);
      setInput("");
    } catch (error) {
      if (!controller.signal.aborted && stillCurrent(captured)) setNotice({ scope: captured, message: error instanceof Error ? error.message : "The action could not be opened." });
    } finally {
      if (pending.current === controller) { pending.current = null; setBusyScope(null); }
    }
  }

  return {
    input, updateInput, decision, context, businessId, selectedPeriod, activeModule,
    permissions: context.permissions, ready: Boolean(currentSession?.data),
    sessionLoading: !currentSession, sessionError: currentSession?.error ?? "",
    retrySession: () => setSessionAttempt(n => n + 1),
    result: result?.scope === scope ? result.data : null,
    error: notice?.scope === scope ? notice.message : "", loading: busyScope === scope,
    explain, confirm, cancel,
  };
}

export type AssistantController = ReturnType<typeof useAssistant>;
