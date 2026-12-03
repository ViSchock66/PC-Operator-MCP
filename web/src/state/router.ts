import { signal } from '@preact/signals';

export type PageId =
  | 'home'
  | 'connection'
  | 'workspaces'
  | 'processes'
  | 'agents'
  | 'activity'
  | 'settings';

export type ConnectionSubtab = 'tunnel' | 'auth' | 'setup';
export type AgentsSubtab = 'tasks' | 'handoff' | 'byok';
export type SubtabId = ConnectionSubtab | AgentsSubtab;

export interface RouteState {
  page: PageId;
  subtab: SubtabId;
}

const VALID_PAGES = new Set<PageId>([
  'home',
  'connection',
  'workspaces',
  'processes',
  'agents',
  'activity',
  'settings',
]);

const VALID_CONNECTION_SUBTABS = new Set<ConnectionSubtab>(['tunnel', 'auth', 'setup']);
const VALID_AGENTS_SUBTABS = new Set<AgentsSubtab>(['tasks', 'handoff', 'byok']);

export function parseHash(hash: string): RouteState {
  const cleaned = hash.replace(/^#\/?/, '').trim();
  const [seg0, seg1] = cleaned.split('/');
  if (seg0 === 'handoff') {
    return { page: 'agents', subtab: 'handoff' };
  }
  const page: PageId = VALID_PAGES.has(seg0 as PageId) ? (seg0 as PageId) : 'home';
  if (page === 'agents') {
    const subtab: AgentsSubtab = VALID_AGENTS_SUBTABS.has(seg1 as AgentsSubtab)
      ? (seg1 as AgentsSubtab)
      : 'tasks';
    return { page, subtab };
  }
  const subtab: ConnectionSubtab = VALID_CONNECTION_SUBTABS.has(seg1 as ConnectionSubtab)
    ? (seg1 as ConnectionSubtab)
    : 'tunnel';
  return { page, subtab };
}

export function formatHash(page: PageId, subtab?: SubtabId): string {
  if (page === 'connection' && subtab && subtab !== 'tunnel') {
    return `#/connection/${subtab}`;
  }
  if (page === 'agents' && subtab && subtab !== 'tasks') {
    return `#/agents/${subtab}`;
  }
  return `#/${page}`;
}

export const routeSignal = signal<RouteState>(
  typeof window !== 'undefined' ? parseHash(window.location.hash) : { page: 'home', subtab: 'tunnel' },
);

export function navigate(page: PageId, subtab?: SubtabId): void {
  const defaultSubtab: SubtabId = page === 'agents' ? 'tasks' : 'tunnel';
  const targetSubtab = subtab ?? (page === routeSignal.value.page ? routeSignal.value.subtab : defaultSubtab);
  const targetHash = formatHash(page, targetSubtab);
  if (typeof window !== 'undefined' && window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }
  routeSignal.value = {
    page,
    subtab: targetSubtab,
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    routeSignal.value = parseHash(window.location.hash);
  });
}
