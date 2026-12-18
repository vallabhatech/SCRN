import { useState, type ReactNode } from 'react';
import {
  Activity,
  FileSearch,
  FlaskConical,
  GitCompare,
  History,
  LayoutDashboard,
  ListFilter,
  Menu,
  RotateCcw,
  X,
} from 'lucide-react';
import type { ScreenId } from '../types/scrn';

interface AppShellProps {
  activeScreen: ScreenId;
  activeCaseId: string;
  onNavigate: (screen: ScreenId, caseId?: string) => void;
  onResetDemo: () => Promise<void>;
  isResetting: boolean;
  children: ReactNode;
}

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ id: ScreenId; label: string; icon: typeof LayoutDashboard }>;
}> = [
  {
    label: 'Investigations',
    items: [
      { id: 'overview', label: 'Operations desk', icon: LayoutDashboard },
      { id: 'queue', label: 'Case queue', icon: ListFilter },
      { id: 'case-detail', label: 'Open case', icon: FileSearch },
    ],
  },
  {
    label: 'Detection work',
    items: [
      { id: 'context-intelligence', label: 'Context intelligence', icon: GitCompare },
      { id: 'typology-lab', label: 'Typology lab', icon: FlaskConical },
      { id: 'replay', label: 'Replay & evaluation', icon: GitCompare },
      { id: 'simulator', label: 'Scenario room', icon: Activity },
    ],
  },
  {
    label: 'Records',
    items: [{ id: 'audit', label: 'Activity record', icon: History }],
  },
];

const SCREEN_TITLES: Record<ScreenId, string> = {
  'context-intelligence': 'Context intelligence',
  overview: 'Operations desk',
  queue: 'Case queue',
  'case-detail': 'Investigation',
  'typology-lab': 'Typology lab',
  replay: 'Replay & evaluation',
  audit: 'Activity record',
  simulator: 'Scenario room',
};

export function AppShell({
  activeScreen,
  activeCaseId,
  onNavigate,
  onResetDemo,
  isResetting,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleNavClick = (id: ScreenId) => {
    setMobileMenuOpen(false);
    onNavigate(id, id === 'case-detail' ? activeCaseId : undefined);
  };

  const navigation = (
    <nav aria-label="Workbench sections" className="sc-nav">
      <a className="sc-nav-item" href="/ingest"><Activity size={16}/>Ledger intake</a>
      {NAV_GROUPS.map((group) => (
        <div className="sc-nav-group" key={group.label}>
          <p className="sc-nav-heading">{group.label}</p>
          {group.items.map((item) => {
            const Icon = item.icon;
            const isActive = activeScreen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`sc-nav-item${isActive ? ' is-active' : ''}`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {item.id === 'queue' && <span className="sc-nav-mark" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );

  const brand = (
    <div className="sc-brand">
      <div className="sc-mark" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div>
        <div className="sc-brand-name">SCRN</div>
        <p>Scam-to-Cashout Response Network</p>
      </div>
    </div>
  );

  return (
    <div className="sc-shell min-h-screen flex flex-col">
      <div className="sc-notice" role="note" aria-label="Prototype data notice">
        <span className="sc-notice-tag"><i />Training environment</span>
        <span className="sc-notice-copy">Synthetic case data · No live accounts or payment actions</span>
        <span className="sc-notice-side">Analyst decision support</span>
      </div>

      <div className="flex flex-1 min-h-0">
        <aside aria-label="Primary workbench navigation" className="sc-sidebar hidden lg:flex lg:flex-col lg:shrink-0">
          {brand}
          <div className="sc-workspace">
            <span className="sc-workspace-kicker">Workspace</span>
            <span>Retail fraud operations</span>
            <span className="sc-env"><i /> Local simulation</span>
          </div>
          {navigation}
          <div className="sc-sidebar-foot">
            <span className="sc-foot-label">Prototype record</span>
            <p>All entities and activity are generated for demonstration.</p>
          </div>
        </aside>

        {mobileMenuOpen && (
          <div className="sc-mobile-wrap fixed inset-0 z-50 lg:hidden flex">
            <button
              type="button"
              className="sc-scrim fixed inset-0"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation"
            />
            <aside aria-label="Mobile navigation" className="sc-sidebar sc-mobile-drawer relative h-full flex flex-col z-10">
              <div className="sc-mobile-top">
                {brand}
                <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation menu" className="sc-icon-button">
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <div className="sc-workspace">
                <span className="sc-workspace-kicker">Workspace</span>
                <span>Retail fraud operations</span>
                <span className="sc-env"><i /> Local simulation</span>
              </div>
              {navigation}
            </aside>
          </div>
        )}

        <div className="flex-1 flex flex-col min-w-0">
          <header className="sc-topbar flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="sc-icon-button lg:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="sc-breadcrumb min-w-0">
                <span className="sc-breadcrumb-root">SCRN</span>
                <span aria-hidden="true">/</span>
                <span className="truncate">{SCREEN_TITLES[activeScreen]}</span>
                {activeScreen === 'case-detail' && (
                  <>
                    <span aria-hidden="true">/</span>
                    <code>{activeCaseId}</code>
                  </>
                )}
              </div>
            </div>
            <div className="sc-topbar-right">
              <span className="sc-session"><i /> Demo session</span>
              <button
                type="button"
                onClick={onResetDemo}
                disabled={isResetting}
                className="sc-reset"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isResetting ? 'Resetting…' : 'Reset data'}</span>
              </button>
            </div>
          </header>
          <main className="sc-main flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
            {children}
          </main>
          <footer className="sc-footer">
            <span>SCRN · Analyst workbench prototype</span>
            <span>Generated records · Human review required</span>
          </footer>
        </div>
      </div>
    </div>
  );
}

