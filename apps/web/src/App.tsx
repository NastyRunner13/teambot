import { AlertTriangle, Info, Menu, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Redirect, Route, Switch, useLocation } from 'wouter';
import { Blob } from './components/Avatar';
import { FilePreviewDialog } from './components/FilePreview';
import { Sidebar } from './components/Sidebar';
import { useConversations } from './lib/conversations';
import { play, useExit } from './lib/motion';
import { overlayPanel, useStore } from './store';
import { AppsView } from './views/AppsView';
import { AgentChat, ChannelChat, Welcome } from './views/ChatView';
import { NewChatView } from './views/NewChatView';
import { PagesView, PageView } from './views/PagesView';
import { SETTINGS_SECTIONS, SettingsView, type SettingsSection } from './views/SettingsView';
import { JoinPage, SignInPage } from './views/SignIn';
import { SearchView } from './views/SearchView';

function HealthBanner() {
  const health = useStore((s) => s.health);
  const connected = useStore((s) => s.connected);
  const ready = useStore((s) => s.ready);
  if (ready && !connected) {
    return (
      <div className="banner danger">
        <AlertTriangle size={15} /> Lost the connection to the TeamBot server. Reconnecting…
      </div>
    );
  }
  if (!health) return null;
  const problems: React.ReactNode[] = [];
  if (!health.offlineModels && !health.openrouterKey) problems.push(<>No OpenRouter API key yet: add <span className="mono">OPENROUTER_API_KEY</span> to <span className="mono">.env</span> and restart the server.</>);
  if (!health.docker) problems.push(<>Docker isn't reachable, so agents can't use their computers. Start Docker Desktop.</>);
  else if (health.computerImagePulling) problems.push(<>Downloading the agent computer image. This happens once and can take a few minutes; agents start work when it's done.</>);
  else if (!health.computerImage) problems.push(<>The agent computer image is missing. Run <span className="mono">pnpm computer:build</span>, or <span className="mono">docker pull {health.computerImageName}</span>.</>);
  if (!problems.length && !health.offlineModels) return null;
  return (
    <>
      {health.offlineModels && (
        <div className="banner info">
          <Info size={15} />
          <div>
            Offline model mode is on. Agents reply with a canned echo. To use real models, set <span className="mono">OPENROUTER_API_KEY</span>, remove <span className="mono">TEAMBOT_OFFLINE_MODELS</span>, and restart the server.
          </div>
        </div>
      )}
      {problems.length > 0 && (
        <div className="banner">
          <AlertTriangle size={15} />
          <div>
            {problems.map((p, i) => (
              <div key={i}>{p}</div>
            ))}
            <Link href="/settings/system">Check settings</Link>
          </div>
        </div>
      )}
    </>
  );
}

/** The most recent conversation, or a welcome when there are no agents yet. */
function Home() {
  const conversations = useConversations();
  const hasAgents = useStore((s) => s.agents.length > 0);
  if (!hasAgents) return <Welcome />;
  return conversations[0] ? <Redirect to={conversations[0].href} replace /> : <Welcome />;
}

const TOAST_LEAVES: Keyframe[] = [{ opacity: 1 }, { opacity: 0, transform: 'translateY(8px)' }];

function Toast({ text, error }: { text: string; error: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref, TOAST_LEAVES, 160);
  return (
    <div ref={ref} role="status" className={`toast ${error ? 'error' : ''}`}>
      {text}
    </div>
  );
}

type Layout = ReturnType<typeof useStore.getState>;
/** What changes how much room a page has: the sidebar, the panel, and a file open in it (wider). */
const roomOf = (s: Layout) => `${s.sidebarCollapsed} ${s.panel.open} ${s.panel.open && s.panel.view?.kind === 'file'}`;
/** Parts of a page that keep to the middle or the right of it. The rest moves with the page. */
const PARTS = '.messages-inner, .composer, .chat-pill, .panel, .settings-page, .pages, .doc-column';

/**
 * When the sidebar or the panel opens or closes, the page takes its new layout at once, and glides there from where it
 * was: only moved, so nothing is laid out again on every frame.
 */
function useGlide() {
  const room = useStore(roomOf);
  const main = useRef<HTMLElement>(null);
  const before = useRef<{ left: number; middles: Map<Element, number> } | null>(null);
  const measure = () => {
    const el = main.current;
    if (!el) return null;
    const middle = (part: Element) => {
      const r = part.getBoundingClientRect();
      return r.left + r.width / 2;
    };
    return { left: el.getBoundingClientRect().left, middles: new Map([...el.querySelectorAll(PARTS)].map((part) => [part, middle(part)])) };
  };
  // The store tells its listeners before React changes the page.
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        if (roomOf(s) !== roomOf(prev)) before.current = measure();
      }),
    [],
  );
  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    const now = was && measure();
    if (!was || !now) return;
    // A panel over the page is placed by the window, which moving the page would break.
    const slid = overlayPanel() && useStore.getState().panel.open ? 0 : was.left - now.left;
    const glide = (el: Element | null, by: number) => {
      if (Math.abs(by) > 1) play(el, [{ transform: `translateX(${by}px)` }, { transform: 'none' }], 320);
    };
    glide(main.current, slid);
    for (const [part, middle] of now.middles) if (was.middles.has(part)) glide(part, was.middles.get(part)! - middle - slid);
  }, [room]);
  return main;
}

export function App() {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [location] = useLocation();
  const init = useStore((s) => s.init);
  const ready = useStore((s) => s.ready);
  const error = useStore((s) => s.error);
  const toast = useStore((s) => s.toast);
  const signedOut = useStore((s) => s.signedOut);
  const collapsed = useStore((s) => s.sidebarCollapsed);
  const panelOpen = useStore((s) => s.panel.open);
  const main = useGlide();

  useEffect(() => {
    void init();
  }, [init]);
  useEffect(() => setNavigationOpen(false), [location]);
  // Where the panel covers the chat, going to another page closes it, unless it was just opened for that page.
  useEffect(() => {
    useStore.setState((s) => (overlayPanel() && s.panel.open && s.panel.at !== location ? { panel: { ...s.panel, open: false, view: null } } : {}));
  }, [location]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setNavigationOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);

  const join = location.match(/^\/join\/([^/?#]+)/);
  if (join) return <JoinPage token={decodeURIComponent(join[1])} />;
  if (signedOut) return <SignInPage />;
  if (!ready) {
    return (
      <div className="center-fill muted boot">
        <div className="boot-note">
          <Blob color="#7c5cff" shape={0} size={56} mood={error ? 'upset' : 'working'} />
          {error ? `Can't reach the TeamBot server: ${error}` : 'Loading TeamBot…'}
        </div>
      </div>
    );
  }

  return (
    <div className={`app ${collapsed ? 'sidebar-collapsed' : ''} ${navigationOpen ? 'navigation-open' : ''} ${panelOpen ? 'panel-open' : ''}`}>
      <div className="mobile-bar">
        <button className="icon-btn" aria-label={navigationOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={navigationOpen} aria-controls="workspace-navigation" onClick={() => setNavigationOpen(!navigationOpen)}>
          {navigationOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <strong>TeamBot</strong>
      </div>
      <Sidebar />
      <main className="main" ref={main}>
        <HealthBanner />
        <Switch>
          <Route path="/" component={Home} />
          <Route path="/new" component={NewChatView} />
          <Route path="/c/:id">{(p) => <ChannelChat id={p.id} />}</Route>
          <Route path="/agents/:id">{(p) => <AgentChat id={p.id} />}</Route>
          <Route path="/apps">{() => <AppsView page={{ kind: 'browse' }} />}</Route>
          <Route path="/apps/installed">{() => <AppsView page={{ kind: 'installed' }} />}</Route>
          <Route path="/apps/custom">{() => <AppsView page={{ kind: 'custom' }} />}</Route>
          <Route path="/apps/mcp/:name">{(p) => <AppsView page={{ kind: 'server', name: decodeURIComponent(p.name) }} />}</Route>
          <Route path="/apps/:id">{(p) => <AppsView page={{ kind: 'app', id: p.id }} />}</Route>
          <Route path="/skills">{() => <AppsView page={{ kind: 'skills' }} />}</Route>
          <Route path="/skills/drafts/:id">{(p) => <AppsView page={{ kind: 'skills', draft: p.id }} />}</Route>
          <Route path="/skills/:name">{(p) => <AppsView page={{ kind: 'skills', skill: p.name }} />}</Route>
          <Route path="/components">{() => <AppsView page={{ kind: 'components' }} />}</Route>
          <Route path="/components/:name">{(p) => <AppsView page={{ kind: 'components', name: p.name }} />}</Route>
          <Route path="/files">{() => <AppsView page={{ kind: 'files' }} />}</Route>
          <Route path="/pages" component={PagesView} />
          <Route path="/pages/:id">{(p) => <PageView id={p.id} />}</Route>
          <Route path="/search" component={SearchView} />
          <Route path="/settings">{() => <SettingsView section="general" />}</Route>
          <Route path="/settings/:section">
            {(p) => (SETTINGS_SECTIONS.includes(p.section as SettingsSection) ? <SettingsView section={p.section as SettingsSection} /> : <Redirect to="/settings" replace />)}
          </Route>
          {/* Pages that are now part of the chats: old links land on the latest one. */}
          {['/tasks', '/approvals', '/activity'].map((old) => (
            <Route key={old} path={old}>
              <Redirect to="/" replace />
            </Route>
          ))}
          <Route>
            <div className="center-fill muted">Page not found.</div>
          </Route>
        </Switch>
      </main>
      <FilePreviewDialog />
      {toast && <Toast key={toast.text} text={toast.text} error={toast.kind === 'error'} />}
    </div>
  );
}
