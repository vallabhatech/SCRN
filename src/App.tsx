import { ContextIntelligencePage } from './components/ContextIntelligencePage';
import { useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/AppShell';
import { AuditTrailPage } from './components/AuditTrailPage';
import { CaseDetailPage } from './components/CaseDetailPage';
import { CaseQueuePage } from './components/CaseQueuePage';
import { DemoSimulatorPage } from './components/DemoSimulatorPage';
import { OverviewPage } from './components/OverviewPage';
import { ReplayEvaluationPage } from './components/ReplayEvaluationPage';
import { TypologyLabPage } from './components/TypologyLabPage';
import { scrnApi } from './services/scrnApi';
import type { Case, DemoScenarioId, ScrnStoreState, ScreenId } from './types/scrn';

export default function App() {
  const [store, setStore] = useState<ScrnStoreState>(() => scrnApi.getSnapshotSync());
  const [activeScreen, setActiveScreen] = useState<ScreenId>('overview');
  const [activeCaseId, setActiveCaseId] = useState<string>(
    store.cases[0]?.id ?? 'SCRN-CASE-1042'
  );
  const [seedCandidateCase, setSeedCandidateCase] = useState<Case | null>(null);
  const [queueRefreshToken, setQueueRefreshToken] = useState(0);
  const [isRunningScenario, setIsRunningScenario] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const syncStore = useCallback(async () => {
    const [casesRes, candidates, replayRuns, auditEvents] = await Promise.all([
      scrnApi.listCases({}, { latencyMs: 0 }),
      scrnApi.listCandidates(),
      scrnApi.listReplayRuns(),
      scrnApi.listAuditEvents(),
    ]);
    const snap = scrnApi.getSnapshotSync();
    setStore({
      ...snap,
      cases: casesRes.items,
      candidates,
      replay_runs: replayRuns,
      audit_events: auditEvents,
    });
    setQueueRefreshToken((t) => t + 1);
  }, []);

  useEffect(() => {
    // Sync initial state cleanly on mount
    setStore(scrnApi.getSnapshotSync());
  }, []);

  const handleNavigate = (screen: ScreenId, caseId?: string) => {
    if (caseId) {
      setActiveCaseId(caseId);
    }
    setActiveScreen(screen);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleRunScenario = async (scenarioId: DemoScenarioId): Promise<string> => {
    setIsRunningScenario(true);
    try {
      const res = await scrnApi.runDemoScenario(scenarioId);
      setStore(res.store);
      setQueueRefreshToken((t) => t + 1);
      return res.caseItem.id;
    } finally {
      setIsRunningScenario(false);
    }
  };

  const handleRunMainScenarioAndOpen = async () => {
    const caseId = await handleRunScenario('victim-to-cashout');
    handleNavigate('case-detail', caseId);
  };

  const handleResetDemo = async () => {
    setIsResetting(true);
    try {
      const resetStore = await scrnApi.resetDemoState();
      setStore(resetStore);
      setActiveCaseId(resetStore.cases[0]?.id ?? 'SCRN-CASE-1042');
      setSeedCandidateCase(null);
      setQueueRefreshToken((t) => t + 1);
    } finally {
      setIsResetting(false);
    }
  };

  const handleCaseUpdated = async () => {
    await syncStore();
  };

  const handleCreateCandidateFromCase = (caseItem: Case) => {
    setSeedCandidateCase(caseItem);
    handleNavigate('typology-lab');
  };

  return (
    <AppShell
      activeScreen={activeScreen}
      activeCaseId={activeCaseId}
      onNavigate={handleNavigate}
      onResetDemo={handleResetDemo}
      isResetting={isResetting}
    >
      {activeScreen === 'context-intelligence' && <ContextIntelligencePage />}
      {activeScreen === 'overview' && (
        <OverviewPage
          cases={store.cases}
          candidates={store.candidates}
          auditEvents={store.audit_events}
          processedEventsCount={store.simulated_event_log.filter((e) => e.processed).length}
          isRunningScenario={isRunningScenario}
          onRunMainScenario={handleRunMainScenarioAndOpen}
          onNavigate={handleNavigate}
        />
      )}

      {activeScreen === 'queue' && (
        <CaseQueuePage
          refreshToken={queueRefreshToken}
          onSelectCase={(id) => handleNavigate('case-detail', id)}
        />
      )}

      {activeScreen === 'case-detail' && (
        <CaseDetailPage
          caseId={activeCaseId}
          onBackToQueue={() => handleNavigate('queue')}
          onCaseUpdated={handleCaseUpdated}
          onCreateCandidateFromCase={handleCreateCandidateFromCase}
        />
      )}

      {activeScreen === 'typology-lab' && (
        <TypologyLabPage
          candidates={store.candidates}
          seedFromCase={seedCandidateCase}
          onClearSeedCase={() => setSeedCandidateCase(null)}
          onCandidatesChanged={syncStore}
        />
      )}

      {activeScreen === 'replay' && (
        <ReplayEvaluationPage
          candidates={store.candidates}
          replayRuns={store.replay_runs}
          onReplayCompleted={syncStore}
        />
      )}

      {activeScreen === 'audit' && <AuditTrailPage auditEvents={store.audit_events} />}

      {activeScreen === 'simulator' && (
        <DemoSimulatorPage
          activeScenarios={store.active_scenarios}
          eventLog={store.simulated_event_log}
          onRunScenario={handleRunScenario}
          onResetDemo={handleResetDemo}
          onOpenCase={(id) => handleNavigate('case-detail', id)}
        />
      )}
    </AppShell>
  );
}
