import { useEffect, useRef, useState } from 'preact/hooks';
import { restartTunnel, startTunnel, stopTunnel, triggerLockdown } from '../api/endpoints';
import { languageSignal, t } from '../i18n';
import { baseName, formatClock, formatDurationHuman, formatHms } from '../lib/format';
import { deriveTunnelStatus, modeLabelKey } from '../lib/status';
import { navigate } from '../state/router';
import { applyStateUpdate, logsSignal, stateSignal, tickSignal, uptimeSyncSignal } from '../state/store';
import { Button, IconButton } from '../ui/Button';
import { ContentDialog } from '../ui/ContentDialog';
import { CopyValue } from '../ui/CopyValue';
import { BrandIcon } from '../ui/Icon';
import { PageHeader } from '../ui/NavView';
import { SettingsCard, SettingsGroup } from '../ui/Settings';
import { InfoBar } from '../ui/Status';
import { pushToast } from '../ui/Toast';
import { ToggleSwitch } from '../ui/ToggleSwitch';

// Cantidad de eventos que muestra la tarjeta "Actividad reciente" (con scroll interno).
const RECENT_LOGS_LIMIT = 10;

// Las llamadas a herramientas se registran como «[Cliente] herramienta (123ms)». Lo demás
// (errores, avisos, otros orígenes) se muestra como mensaje sin separar en columnas.
const TOOL_CALL_LOG = /^\[(.+?)\]\s+(\S+)\s+\((\d+)ms\)\s*$/;

export function HomePage() {
  const s = stateSignal.value;
  const lang = languageSignal.value;
  const now = tickSignal.value;
  const [busyTunnel, setBusyTunnel] = useState(false);
  const [confirmLockdown, setConfirmLockdown] = useState(false);
  const [lockdownClearClients, setLockdownClearClients] = useState(false);
  const [busyLockdown, setBusyLockdown] = useState(false);

  // Actividad reciente: se queda pegada a lo más nuevo mientras la persona no haya subido
  // con el scroll (mismo criterio que la pestaña Actividad).
  const recentBoxRef = useRef<HTMLDivElement>(null);
  const stickToNewestRef = useRef(true);
  const lastLog = logsSignal.value[logsSignal.value.length - 1];
  useEffect(() => {
    const el = recentBoxRef.current;
    if (el && stickToNewestRef.current) el.scrollTop = el.scrollHeight;
  }, [lastLog, Boolean(s)]);

  if (!s) {
    return (
      <div>
        <PageHeader title={t('nav.home')} />
      </div>
    );
  }

  const tun = s.tunnel;
  const derived = deriveTunnelStatus(tun);
  const mode = tun.mode || s.tunnelConfig.mode;
  const mcpUrl = tun.mcpUrl || tun.localMcpUrl || '--';
  const geminiUrl = tun.geminiMcpUrl || (mcpUrl !== '--' ? `${mcpUrl}/gemini` : '--');
  const wsActive = s.workspaces?.active || '--';

  const uptimeSync = uptimeSyncSignal.value;
  const liveUptimeSec =
    uptimeSync.baseSec + Math.max(0, Math.floor((now - uptimeSync.syncedAt) / 1000));

  const subtitle =
    tun.status === 'running' && mode !== 'local'
      ? t('home.viaModeUptime', {
          mode: t(modeLabelKey(mode)),
          uptime: formatDurationHuman(liveUptimeSec, lang),
        })
      : t('home.localOnlySub', { url: tun.localMcpUrl || mcpUrl });

  const handleToggleTunnel = async (next: boolean) => {
    setBusyTunnel(true);
    try {
      await (next ? startTunnel() : stopTunnel());
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyTunnel(false);
    }
  };

  const handleLockdown = async () => {
    setBusyLockdown(true);
    try {
      const res = await triggerLockdown(lockdownClearClients);
      applyStateUpdate(res.state);
      setLockdownClearClients(false);
      pushToast(t('home.toastLockdown'));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyLockdown(false);
    }
  };

    const handleRestartTunnel = async () => {
    setBusyTunnel(true);
    try {
      await restartTunnel();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyTunnel(false);
    }
  };

  const ts = tun.env?.tailscale;
  let tsText = t('home.tailscalePending');
  if (ts) {
    if (!ts.installed) tsText = t('home.tailscaleNotInstalled');
    else if (ts.online) tsText = t('home.tailscaleConnected', { ip: ts.tailnetIp || 'OK' });
    else tsText = t('home.tailscaleDisconnected');
  }

  const sessionsCount = s.parallelSessions?.length ?? 0;
  const clientsText =
    sessionsCount === 0
      ? t('home.clientsZero')
      : sessionsCount === 1
        ? t('home.clientsOne')
        : t('home.clientsMany', { count: sessionsCount });

  const op = s.operator;
  const opTools = op.toolCount || 17;
  let opText = t('home.operatorDisabled');
  if (op.status === 'connected') {
    opText =
      op.activeSessionCount > 1
        ? t('home.operatorConnectedMany', { count: op.activeSessionCount })
        : t('home.operatorConnectedOne', { tools: opTools });
  } else if (op.status === 'standby' || op.enabled) {
    opText = t('home.operatorStandby', { tools: opTools });
  } else if (op.status === 'connecting') {
    opText = t('home.operatorStarting');
  } else if (op.status === 'missing') {
    opText = t('home.operatorMissing');
  } else if (op.status === 'error') {
    opText = t('home.operatorError');
  }

  const fc = s.daemons?.fullControl;
  let fcText = '';
  if (fc?.enabled) {
    if (fc.expiresAt) {
      const rem = Math.max(0, Math.ceil((Date.parse(fc.expiresAt) - now) / 1000));
      fcText = t('home.fullControlTimed', { time: formatHms(rem) });
    } else {
      fcText = t('home.fullControlManual');
    }
  }

  const recentLogs = logsSignal.value.slice(-RECENT_LOGS_LIMIT);

  const statusDotClass =
    derived.severity === 'success'
      ? 'bg-success'
      : derived.severity === 'caution'
        ? 'bg-caution'
        : derived.severity === 'critical'
          ? 'bg-critical'
          : 'bg-fg-3';

  return (
    <div>
      <PageHeader title={t('nav.home')} />

      <div class="flex flex-col gap-2 mb-4 empty:hidden">
        {tun.status === 'needs_action' && tun.actionUrl ? (
          <InfoBar
            severity="caution"
            title={t('home.bannerTailscaleTitle')}
            message={tun.lastError || t('home.bannerTailscaleFallback')}
            actions={
              <>
                <a
                  href={tun.actionUrl}
                  target="_blank"
                  rel="noopener"
                  class="inline-flex h-8 items-center rounded-md bg-accent px-3 text-[14px] font-semibold text-on-accent no-underline hover:bg-accent-hover"
                >
                  {t('home.bannerOpenTailscale')}
                </a>
                <Button onClick={handleRestartTunnel} disabled={busyTunnel}>
                  {t('common.retry')}
                </Button>
              </>
            }
          />
        ) : null}

        {tun.status === 'error' && tun.lastError ? (
          <InfoBar
            severity="critical"
            title={t('home.bannerTunnelErrorTitle')}
            message={tun.lastError}
            actions={
              <Button onClick={handleRestartTunnel} disabled={busyTunnel}>
                {t('common.retry')}
              </Button>
            }
          />
        ) : null}

        {s.server.portRestartRequired ? (
          <InfoBar
            severity="caution"
            title={t('home.bannerPortTitle', { port: s.server.port })}
            message={t('home.bannerPortBody')}
          />
        ) : null}
      </div>

      {/* Hero status card */}
      <div class="flex flex-wrap items-center justify-between gap-4 rounded-md border border-stroke-card bg-card p-6">
        <div class="min-w-0">
          <div class="font-display text-[22px] leading-[30px] font-semibold text-fg">
            {t(derived.titleKey)}
          </div>
          <div class="mt-0.5 flex items-center gap-2 text-[14px] leading-5 text-fg-2">
            <span aria-hidden="true" class={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
            <span class="truncate">{subtitle}</span>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <ToggleSwitch
            checked={derived.isActive}
            disabled={busyTunnel || derived.isBusy}
            label={t('home.tunnelSwitchLabel')}
            onChange={handleToggleTunnel}
          />
          <IconButton
            icon="arrow_clockwise"
            label={t('home.restartTunnelLabel')}
            disabled={busyTunnel || tun.status === 'stopped'}
            onClick={handleRestartTunnel}
          />
          <Button
            variant="danger"
            onClick={() => setConfirmLockdown(true)}
            disabled={busyLockdown}
          >
            {t('home.lockdownBtn')}
          </Button>
        </div>
      </div>

      <SettingsGroup title={t('home.groupConnect')}>
        <SettingsCard
          icon="globe"
          title={t('home.mcpUrlTitle')}
          description={t('home.mcpUrlDesc')}
          fluidAction
          action={<CopyValue plain value={mcpUrl} class="min-w-0 flex-1 justify-end" />}
        />
        <SettingsCard
          iconSlot={<BrandIcon name="gemini" size={20} class="text-fg-2" />}
          title={t('home.geminiUrlTitle')}
          fluidAction
          action={<CopyValue plain value={geminiUrl} class="min-w-0 flex-1 justify-end" />}
        />
        <SettingsCard
          icon="key"
          title={t('home.pinTitle')}
          description={t('home.pinDesc')}
          tight
          action={
            <div class="flex items-center gap-1">
              <CopyValue
                plain
                value={s.auth.pin}
                secret
                toastMessage={t('home.pinCopied')}
              />
              <Button class="ml-2" onClick={() => navigate('connection', 'auth')}>
                {t('home.changePinBtn')}
              </Button>
            </div>
          }
        />
        <SettingsCard
          icon="info"
          title={t('home.setupGuideTitle')}
          description={t('home.setupGuideDesc')}
          href="#/connection/setup"
        />
      </SettingsGroup>

      <SettingsGroup title={t('home.groupStatus')} grid>
        <SettingsCard
          iconSlot={<BrandIcon name="tailscale" size={20} class="text-fg-2" />}
          title={t('home.tailscaleTitle')}
          description={tsText}
          href="#/connection"
        />
        <SettingsCard
          icon="plug_connected"
          title={t('home.clientsTitle')}
          description={clientsText}
          href="#/processes"
        />
        <SettingsCard
          icon="options"
          title={t('home.operatorTitle')}
          description={opText}
          href="#/processes"
        />
        <SettingsCard
          icon="folder"
          title={`${t('home.activeWorkspaceTitle')}: ${baseName(wsActive)}`}
          description={wsActive}
          descriptionMono
          href="#/workspaces"
        />
        {fc?.enabled ? (
          <SettingsCard
            icon="shield_lock"
            title={t('home.fullControlTitle')}
            description={fcText}
            href="#/processes"
          />
        ) : null}
        {(s.tasks?.pendingCount || 0) + (s.tasks?.inProgressCount || 0) > 0 ? (
          <SettingsCard
            icon="arrow_bidirectional_up_down"
            title={t('home.tasksTitle')}
            description={t('home.tasksDesc', {
              pending: s.tasks?.pendingCount || 0,
              running: s.tasks?.inProgressCount || 0,
            })}
            href="#/agents/tasks"
          />
        ) : null}
      </SettingsGroup>

      <SettingsGroup
        title={t('home.recentActivityTitle')}
        action={
          <a
            href="#/activity"
            class="text-[13px] text-accent-text hover:underline no-underline"
          >
            {t('home.viewAll')}
          </a>
        }
      >
        <div
          ref={recentBoxRef}
          role="region"
          tabIndex={0}
          aria-label={t('home.recentActivityTitle')}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToNewestRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
          class="max-h-[216px] overflow-auto rounded-md border border-stroke-card bg-card"
        >
          {recentLogs.length === 0 ? (
            <div class="px-4 py-3 text-[13px] text-fg-3">{t('home.noRecentActivity')}</div>
          ) : (
            <div class="min-w-[560px] pb-2">
              <div class="sticky top-0 z-10 flex h-9 items-center gap-4 bg-card px-4 pt-2 text-[12px] leading-4 text-fg-2">
                <span class="w-[72px] shrink-0">{t('home.colTime')}</span>
                <span class="w-24 shrink-0">{t('home.colClient')}</span>
                <span class="min-w-0 flex-1">{t('home.colTool')}</span>
                <span class="w-20 shrink-0 text-right">{t('home.colDuration')}</span>
              </div>
              {recentLogs.map((entry, idx) => {
                const call = TOOL_CALL_LOG.exec(entry.message);
                const tone =
                  entry.level === 'error'
                    ? 'text-critical'
                    : entry.level === 'warn'
                      ? 'text-caution'
                      : 'text-fg/90';
                return (
                  <div
                    key={`${entry.ts ?? idx}-${idx}`}
                    class="flex h-[30px] items-center gap-4 px-4 font-mono text-[12px] leading-4"
                  >
                    <span class="w-[72px] shrink-0 text-fg-2">{formatClock(entry.ts)}</span>
                    <span class="w-24 shrink-0 truncate text-fg-2">
                      {call ? call[1] : entry.source || 'app'}
                    </span>
                    {call ? (
                      <>
                        <span class={`min-w-0 flex-1 truncate ${tone}`}>{call[2]}</span>
                        <span class="w-20 shrink-0 text-right tabular-nums text-fg-2">
                          {call[3]} ms
                        </span>
                      </>
                    ) : (
                      <span class={`min-w-0 flex-1 truncate ${tone}`} title={entry.message}>
                        {entry.message}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>      </SettingsGroup>

      <ContentDialog
        open={confirmLockdown}
        title={t('home.lockdownConfirmTitle')}
        onClose={() => {
          setConfirmLockdown(false);
          setLockdownClearClients(false);
        }}
        onConfirm={handleLockdown}
        confirmLabel={t('home.lockdownConfirmAction')}
      >
        <div>{t('home.lockdownConfirmBody')}</div>
        <label class="mt-3 flex items-center gap-2 text-[13px] text-fg cursor-pointer select-none">
          <input
            type="checkbox"
            checked={lockdownClearClients}
            onChange={(e) => setLockdownClearClients((e.currentTarget as HTMLInputElement).checked)}
            class="accent-accent cursor-pointer"
          />
          <span>{t('connection.revokeAllClearClientsLabel')}</span>
        </label>
      </ContentDialog>
    </div>
  );
}
