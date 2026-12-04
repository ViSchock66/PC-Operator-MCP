import { useState } from 'preact/hooks';
import { t } from '../i18n';
import { copyToClipboard } from '../lib/clipboard';
import { IconButton } from './Button';

export function CopyValue({
  value,
  secret = false,
  plain = false,
  toastMessage,
  copyLabel,
  class: className = '',
}: {
  value: string;
  secret?: boolean;
  /** Texto monoespaciado sin caja, alineado a la derecha (filas «etiqueta + valor» de Inicio). */
  plain?: boolean;
  toastMessage?: string;
  copyLabel?: string;
  class?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);

  const masked = secret && !revealed;
  const display = masked ? '••••••••' : value || '--';
  const canCopy = Boolean(value && value !== '--');

  const handleCopy = async () => {
    if (!canCopy) return;
    await copyToClipboard(value, toastMessage || t('common.copied'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const valueClass = plain
    ? `min-w-0 truncate text-right font-mono text-[13px] leading-5 text-fg/90 select-all ${
        masked ? 'tracking-[0.18em]' : ''
      }`
    : 'min-w-0 truncate rounded-md bg-control px-2.5 py-1 font-mono text-[13px] leading-5 text-fg select-all';

  return (
    <div class={`flex min-w-0 items-center gap-1 ${className}`}>
      <span class={valueClass} title={masked ? undefined : value}>
        {display}
      </span>
      {secret ? (
        <IconButton
          icon={revealed ? 'eye_off' : 'eye'}
          label={revealed ? t('common.hide') : t('common.show')}
          onClick={() => setRevealed(!revealed)}
        />
      ) : null}
      <IconButton
        icon={copied ? 'checkmark' : 'copy'}
        label={copyLabel || t('common.copy')}
        disabled={!canCopy}
        onClick={handleCopy}
      />
    </div>
  );
}