import addRegular from '@fluentui/svg-icons/icons/add_20_regular.svg?raw';
import arrowBidirectionalFilled from '@fluentui/svg-icons/icons/arrow_bidirectional_up_down_20_filled.svg?raw';
import arrowBidirectionalRegular from '@fluentui/svg-icons/icons/arrow_bidirectional_up_down_20_regular.svg?raw';
import arrowClockwiseRegular from '@fluentui/svg-icons/icons/arrow_clockwise_20_regular.svg?raw';
import arrowSyncRegular from '@fluentui/svg-icons/icons/arrow_sync_20_regular.svg?raw';
import branchRegular from '@fluentui/svg-icons/icons/branch_20_regular.svg?raw';
import checkmarkRegular from '@fluentui/svg-icons/icons/checkmark_20_regular.svg?raw';
import checkmarkCircleFilled from '@fluentui/svg-icons/icons/checkmark_circle_20_filled.svg?raw';
import checkmarkCircleRegular from '@fluentui/svg-icons/icons/checkmark_circle_20_regular.svg?raw';
import chevronDownRegular from '@fluentui/svg-icons/icons/chevron_down_20_regular.svg?raw';
import chevronRightRegular from '@fluentui/svg-icons/icons/chevron_right_20_regular.svg?raw';
import copyRegular from '@fluentui/svg-icons/icons/copy_20_regular.svg?raw';
import deleteRegular from '@fluentui/svg-icons/icons/delete_20_regular.svg?raw';
import dismissCircleFilled from '@fluentui/svg-icons/icons/dismiss_circle_20_filled.svg?raw';
import dismissCircleRegular from '@fluentui/svg-icons/icons/dismiss_circle_20_regular.svg?raw';
import eyeRegular from '@fluentui/svg-icons/icons/eye_20_regular.svg?raw';
import eyeOffRegular from '@fluentui/svg-icons/icons/eye_off_20_regular.svg?raw';
import folderFilled from '@fluentui/svg-icons/icons/folder_20_filled.svg?raw';
import folderRegular from '@fluentui/svg-icons/icons/folder_20_regular.svg?raw';
import globeFilled from '@fluentui/svg-icons/icons/globe_20_filled.svg?raw';
import globeRegular from '@fluentui/svg-icons/icons/globe_20_regular.svg?raw';
import homeFilled from '@fluentui/svg-icons/icons/home_20_filled.svg?raw';
import homeRegular from '@fluentui/svg-icons/icons/home_20_regular.svg?raw';
import infoRegular from '@fluentui/svg-icons/icons/info_20_regular.svg?raw';
import keyRegular from '@fluentui/svg-icons/icons/key_20_regular.svg?raw';
import openRegular from '@fluentui/svg-icons/icons/open_20_regular.svg?raw';
import optionsRegular from '@fluentui/svg-icons/icons/options_20_regular.svg?raw';
import pauseCircleFilled from '@fluentui/svg-icons/icons/pause_circle_20_filled.svg?raw';
import pauseCircleRegular from '@fluentui/svg-icons/icons/pause_circle_20_regular.svg?raw';
import playRegular from '@fluentui/svg-icons/icons/play_20_regular.svg?raw';
import plugConnectedRegular from '@fluentui/svg-icons/icons/plug_connected_20_regular.svg?raw';
import plugDisconnectedRegular from '@fluentui/svg-icons/icons/plug_disconnected_20_regular.svg?raw';
import powerRegular from '@fluentui/svg-icons/icons/power_20_regular.svg?raw';
import pulseFilled from '@fluentui/svg-icons/icons/pulse_20_filled.svg?raw';
import pulseRegular from '@fluentui/svg-icons/icons/pulse_20_regular.svg?raw';
import searchRegular from '@fluentui/svg-icons/icons/search_20_regular.svg?raw';
import settingsFilled from '@fluentui/svg-icons/icons/settings_20_filled.svg?raw';
import settingsRegular from '@fluentui/svg-icons/icons/settings_20_regular.svg?raw';
import shieldLockRegular from '@fluentui/svg-icons/icons/shield_lock_20_regular.svg?raw';
import signOutRegular from '@fluentui/svg-icons/icons/sign_out_20_regular.svg?raw';
import stopRegular from '@fluentui/svg-icons/icons/stop_20_regular.svg?raw';
import warningFilled from '@fluentui/svg-icons/icons/warning_20_filled.svg?raw';
import warningRegular from '@fluentui/svg-icons/icons/warning_20_regular.svg?raw';
import windowConsoleFilled from '@fluentui/svg-icons/icons/window_console_20_filled.svg?raw';
import windowConsoleRegular from '@fluentui/svg-icons/icons/window_console_20_regular.svg?raw';
import {
  siAnthropic,
  siClaude,
  siCloudflare,
  siCursor,
  siDeepseek,
  siGithub,
  siGooglegemini,
  siModelcontextprotocol,
  siNvidia,
  siOllama,
  siTailscale,
} from 'simple-icons';

export type FluentIconName =
  | 'home'
  | 'globe'
  | 'folder'
  | 'window_console'
  | 'arrow_bidirectional_up_down'
  | 'pulse'
  | 'settings'
  | 'checkmark_circle'
  | 'pause_circle'
  | 'warning'
  | 'dismiss_circle'
  | 'arrow_clockwise'
  | 'arrow_sync'
  | 'copy'
  | 'checkmark'
  | 'eye'
  | 'eye_off'
  | 'chevron_right'
  | 'chevron_down'
  | 'add'
  | 'delete'
  | 'open'
  | 'plug_connected'
  | 'plug_disconnected'
  | 'branch'
  | 'search'
  | 'play'
  | 'stop'
  | 'shield_lock'
  | 'key'
  | 'power'
  | 'sign_out'
  | 'info'
  | 'options';

const REGULAR_ICONS: Record<FluentIconName, string> = {
  home: homeRegular,
  globe: globeRegular,
  folder: folderRegular,
  window_console: windowConsoleRegular,
  arrow_bidirectional_up_down: arrowBidirectionalRegular,
  pulse: pulseRegular,
  settings: settingsRegular,
  checkmark_circle: checkmarkCircleRegular,
  pause_circle: pauseCircleRegular,
  warning: warningRegular,
  dismiss_circle: dismissCircleRegular,
  arrow_clockwise: arrowClockwiseRegular,
  arrow_sync: arrowSyncRegular,
  copy: copyRegular,
  checkmark: checkmarkRegular,
  eye: eyeRegular,
  eye_off: eyeOffRegular,
  chevron_right: chevronRightRegular,
  chevron_down: chevronDownRegular,
  add: addRegular,
  delete: deleteRegular,
  open: openRegular,
  plug_connected: plugConnectedRegular,
  plug_disconnected: plugDisconnectedRegular,
  branch: branchRegular,
  search: searchRegular,
  play: playRegular,
  stop: stopRegular,
  shield_lock: shieldLockRegular,
  key: keyRegular,
  power: powerRegular,
  sign_out: signOutRegular,
  info: infoRegular,
  options: optionsRegular,
};

const FILLED_ICONS: Partial<Record<FluentIconName, string>> = {
  home: homeFilled,
  globe: globeFilled,
  folder: folderFilled,
  window_console: windowConsoleFilled,
  arrow_bidirectional_up_down: arrowBidirectionalFilled,
  pulse: pulseFilled,
  settings: settingsFilled,
  checkmark_circle: checkmarkCircleFilled,
  pause_circle: pauseCircleFilled,
  warning: warningFilled,
  dismiss_circle: dismissCircleFilled,
};

function normalizeSvg(raw: string): string {
  return raw
    .replace(/\s(width|height)="[^"]*"/g, '')
    .replace(/fill="(?!none)[^"]*"/g, 'fill="currentColor"')
    .replace('<svg ', '<svg width="100%" height="100%" fill="currentColor" ');
}

export interface IconProps {
  name: FluentIconName;
  filled?: boolean;
  size?: number;
  class?: string;
}

export function Icon({ name, filled = false, size = 16, class: className = '' }: IconProps) {
  const raw = (filled ? FILLED_ICONS[name] : undefined) ?? REGULAR_ICONS[name];
  const html = normalizeSvg(raw);
  return (
    <span
      aria-hidden="true"
      class={`inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: `${size}px`, height: `${size}px` }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export type BrandName =
  | 'tailscale'
  | 'cloudflare'
  | 'claude'
  | 'gemini'
  | 'chatgpt'
  | 'cursor'
  | 'deepseek'
  | 'nvidia'
  | 'ollama'
  | 'anthropic'
  | 'mcp'
  | 'github';

const BRAND_PATHS: Record<BrandName, string> = {
  tailscale: siTailscale.path,
  cloudflare: siCloudflare.path,
  claude: siClaude.path,
  gemini: siGooglegemini.path,
  chatgpt:
    'M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z',
  cursor: siCursor.path,
  deepseek: siDeepseek.path,
  nvidia: siNvidia.path,
  ollama: siOllama.path,
  anthropic: siAnthropic.path,
  mcp: siModelcontextprotocol.path,
  github: siGithub.path,
};

export function BrandIcon({
  name,
  size = 16,
  class: className = '',
}: {
  name: BrandName;
  size?: number;
  class?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="currentColor"
      width={size}
      height={size}
      class={`shrink-0 ${className}`}
    >
      <path d={BRAND_PATHS[name]} />
    </svg>
  );
}
