import type { ComponentChildren } from 'preact';
import { useId, useState } from 'preact/hooks';
import { Icon, type FluentIconName } from './Icon';

export function SettingsGroup({
  title,
  action,
  grid = false,
  children,
  class: className = '',
}: {
  title?: string;
  action?: ComponentChildren;
  /** Cuadrícula de 2 columnas desde 1100 px (una fila impar final ocupa todo el ancho). */
  grid?: boolean;
  children: ComponentChildren;
  class?: string;
}) {
  return (
    <section class={`mt-9 first:mt-0 ${className}`}>
      {(title || action) && (
        <div class="mb-2.5 flex items-center justify-between gap-3">
          {title ? <h2 class="text-[14px] leading-5 font-semibold text-fg">{title}</h2> : <span />}
          {action}
        </div>
      )}
      <div
        class={
          grid
            ? 'grid grid-cols-1 gap-[3px] min-[1100px]:grid-cols-2 [&>:last-child:nth-child(odd)]:min-[1100px]:col-span-2'
            : 'flex flex-col gap-[3px]'
        }
      >
        {children}
      </div>
    </section>
  );
}

export interface SettingsCardProps {
  icon?: FluentIconName;
  iconSlot?: ComponentChildren;
  title: ComponentChildren;
  description?: ComponentChildren;
  descriptionMono?: boolean;
  action?: ComponentChildren;
  /** Filas «etiqueta + valor»: el texto mide lo que ocupa y la acción (el valor) toma el resto. */
  fluidAction?: boolean;
  /** Relleno derecho de 8 px, para filas que terminan en botones de icono. */
  tight?: boolean;
  href?: string;
  onClick?: () => void;
  clickable?: boolean;
  class?: string;
}

export function SettingsCard({
  icon,
  iconSlot,
  title,
  description,
  descriptionMono = false,
  action,
  fluidAction = false,
  tight = false,
  href,
  onClick,
  clickable = false,
  class: className = '',
}: SettingsCardProps) {
  const isInteractive = Boolean(href || onClick || clickable);
  const padEnd = fluidAction || tight ? 'pr-2' : 'pr-4';
  const baseClass = `flex min-h-[56px] w-full items-center justify-between gap-4 rounded-md border border-stroke-card bg-card py-2 pl-4 ${padEnd} text-left transition-[background-color] duration-[83ms] ease-[var(--ease-fluent)] ${
    isInteractive ? 'hover:bg-card-hover cursor-pointer' : ''
  } ${className}`;

  const body = (
    <>
      <div
        class={`flex min-w-0 items-center gap-4 ${fluidAction ? 'max-w-[55%] shrink-0' : 'flex-1'}`}
      >
        {iconSlot ?? (icon ? <Icon name={icon} size={20} class="text-fg-2" /> : null)}
        <div class="min-w-0 flex-1">
          <div class="text-[14px] leading-5 text-fg truncate">{title}</div>
          {description ? (
            <div
              class={`text-[12px] leading-4 text-fg-2 truncate ${descriptionMono ? 'font-mono' : ''}`}
            >
              {description}
            </div>
          ) : null}
        </div>
      </div>
      <div
        class={
          fluidAction
            ? 'flex min-w-0 flex-1 items-center justify-end gap-1'
            : 'flex shrink-0 items-center gap-2'
        }
      >
        {action}
        {isInteractive && !action ? (
          <Icon name="chevron_right" size={16} class="text-fg-3" />
        ) : isInteractive && href ? (
          <Icon name="chevron_right" size={16} class="text-fg-3" />
        ) : null}
      </div>
    </>
  );

  if (href) {
    return (
      <a href={href} class={`${baseClass} no-underline`}>
        {body}
      </a>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} class={baseClass}>
        {body}
      </button>
    );
  }
  return <div class={baseClass}>{body}</div>;
}

export function Expander({
  icon,
  title,
  description,
  defaultOpen = false,
  action,
  children,
}: {
  icon?: FluentIconName;
  title: ComponentChildren;
  description?: ComponentChildren;
  defaultOpen?: boolean;
  action?: ComponentChildren;
  children: ComponentChildren;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();

  return (
    <div class="rounded-md border border-stroke-card bg-card overflow-hidden">
      <div class="flex min-h-[56px] items-center justify-between gap-3 px-4 py-2">
        <button
          type="button"
          aria-expanded={open ? 'true' : 'false'}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
          class="flex min-w-0 flex-1 items-center gap-4 text-left cursor-pointer bg-transparent border-0 p-0"
        >
          {icon ? <Icon name={icon} size={20} class="text-fg-2" /> : null}
          <div class="min-w-0 flex-1">
            <div class="text-[14px] leading-5 text-fg truncate">{title}</div>
            {description ? (
              <div class="text-[12px] leading-4 text-fg-2 truncate">{description}</div>
            ) : null}
          </div>
          <Icon
            name={open ? 'chevron_down' : 'chevron_right'}
            size={16}
            class="text-fg-2 shrink-0"
          />
        </button>
        {action ? <div class="shrink-0">{action}</div> : null}
      </div>
      {open ? (
        <div id={panelId} class="border-t border-stroke-card bg-bg/40 px-4 py-3.5">
          {children}
        </div>
      ) : null}
    </div>
  );
}