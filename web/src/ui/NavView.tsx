import { t } from '../i18n';
import { formatHash, type PageId } from '../state/router';
import { Icon, type FluentIconName } from './Icon';

export interface NavItemDef {
  id: PageId;
  label: string;
  icon: FluentIconName;
  attentionSeverity?: 'caution' | 'critical' | null;
}

export function NavView({
  activePage,
  items,
  footerItem,
  status,
}: {
  activePage: PageId;
  items: NavItemDef[];
  footerItem: NavItemDef;
  /** Texto del pie, p. ej. «Daemon activo · v0.9.0». Sin valor, el pie no se muestra. */
  status?: string;
}) {
  const renderLink = (item: NavItemDef) => {
    const active = activePage === item.id;
    const dotClass =
      item.attentionSeverity === 'critical'
        ? 'bg-critical'
        : item.attentionSeverity === 'caution'
          ? 'bg-caution'
          : '';

    return (
      <a
        key={item.id}
        href={formatHash(item.id)}
        aria-current={active ? 'page' : undefined}
        aria-label={item.label}
        title={item.label}
        class={`group flex h-9 items-center justify-center gap-3 rounded-md px-0 text-[14px] leading-5 no-underline transition-[background-color] duration-[83ms] ease-[var(--ease-fluent)] min-[1008px]:justify-start min-[1008px]:px-3 ${
          active
            ? 'bg-subtle-hover text-fg font-medium'
            : 'text-fg-2 hover:bg-subtle-hover hover:text-fg'
        }`}
      >
        <Icon name={item.icon} size={16} />
        <span class="hidden min-[1008px]:inline truncate">{item.label}</span>
        {item.attentionSeverity ? (
          <span
            aria-label={t('app.attention')}
            class={`ml-auto h-2 w-2 rounded-full shrink-0 hidden min-[1008px]:inline-block ${dotClass}`}
          />
        ) : null}
      </a>
    );
  };

  return (
    <aside class="flex w-12 min-[1008px]:w-[232px] shrink-0 flex-col justify-between bg-bg px-1.5 min-[1008px]:px-3 pt-6 pb-5 select-none">
      <div>
        <div class="mb-7 flex h-9 items-center justify-center gap-3 px-0 min-[1008px]:justify-start min-[1008px]:px-3">
          <img
            src="/admin/assets/favicon.svg?v=7"
            alt=""
            width={26}
            height={26}
            class="h-[26px] w-[26px] shrink-0"
          />
          <span class="hidden min-[1008px]:inline text-[13px] leading-4 font-semibold text-fg truncate">
            {t('app.brand')}
          </span>
        </div>

        <nav aria-label={t('app.navLabel')} class="flex flex-col gap-0.5">
          {items.map(renderLink)}
        </nav>
      </div>

      <div class="flex flex-col gap-2 pt-2">
        {renderLink(footerItem)}
        {status ? (
          <div
            title={status}
            class="flex items-center justify-center gap-2 px-0 text-[12px] leading-4 text-fg-2 min-[1008px]:justify-start min-[1008px]:px-3"
          >
            <span aria-hidden="true" class="h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
            <span class="hidden truncate min-[1008px]:inline">{status}</span>
          </div>
        ) : null}
      </div>
    </aside>
  );
}

export function PageHeader({ title }: { title: string }) {
  return (
    <header class="mb-6">
      <h1 class="font-display text-[28px] leading-9 font-semibold text-fg tracking-[-0.01em]">
        {title}
      </h1>
    </header>
  );
}