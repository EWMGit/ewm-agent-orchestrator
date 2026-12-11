import { useId, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type { OrchestratorStatus } from './types';

/* ------------------------------------------------------------------ */
/* Colori di sistema                                                   */
/* ------------------------------------------------------------------ */

export type Tint = 'brand' | 'blue' | 'green' | 'orange' | 'red' | 'purple' | 'indigo' | 'teal' | 'gray' | 'yellow';

export const tintVar: Record<Tint, string> = {
  brand: 'var(--brand)',
  blue: 'var(--blue)',
  green: 'var(--green)',
  orange: 'var(--orange)',
  red: 'var(--red)',
  purple: 'var(--purple)',
  indigo: 'var(--indigo)',
  teal: 'var(--teal)',
  gray: 'var(--gray)',
  yellow: 'var(--yellow)',
};

export const stateMeta: Record<OrchestratorStatus['state'], { label: string; tint: Tint }> = {
  idle: { label: 'In attesa', tint: 'gray' },
  running: { label: 'In esecuzione', tint: 'green' },
  paused: { label: 'In pausa', tint: 'orange' },
  throttled: { label: 'Rallentato', tint: 'yellow' },
  cooldown: { label: 'Raffreddamento', tint: 'teal' },
  error: { label: 'Errore', tint: 'red' },
};

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Marchio dell'app: foglia con i nodi degli agenti. Lo stesso disegno è l'icona installabile. */
export function AppMark({ className, size }: { className?: string; size?: number }) {
  const gradientId = `app-mark-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 512 512" className={className} width={size} height={size} aria-hidden focusable="false">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#14b07a" />
          <stop offset="1" stopColor="#066a49" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${gradientId})`} />
      <path d="M146 366C142 222 232 140 376 136c4 148-86 234-230 230Z" fill="#fff" />
      <path d="M128 384l46-46" stroke="#fff" strokeWidth="22" strokeLinecap="round" />
      <path d="M184 328L318 194" stroke="#0a8a5f" strokeWidth="14" strokeLinecap="round" />
      <circle cx="200" cy="312" r="19" fill="#0a8a5f" />
      <circle cx="258" cy="254" r="19" fill="#0a8a5f" />
      <circle cx="316" cy="196" r="19" fill="#0a8a5f" />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <AppMark className="brand-mark" />
      <span className="min-w-0">
        <strong>EWM Orchestrator</strong>
        <small>Eco Waste Management</small>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pagina: titolo grande + sottotitolo + azioni                        */
/* ------------------------------------------------------------------ */

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="min-w-0">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Schede di sezione                                                   */
/* ------------------------------------------------------------------ */

export function Section({
  title,
  footer,
  accessory,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  footer?: ReactNode;
  accessory?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx('section-panel', className)}>
      <div className="group-inset">
        {(title || accessory) && (
          <div className="section-header">
            {title && <h2>{title}</h2>}
            {accessory}
          </div>
        )}
        <div className={cx('section-body', bodyClassName)}>{children}</div>
        {footer && <p className="section-footer">{footer}</p>}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Pulsanti                                                            */
/* ------------------------------------------------------------------ */

type ButtonVariant = 'filled' | 'tinted' | 'gray' | 'plain' | 'destructive';

export function Button({
  variant = 'gray',
  tint = 'brand',
  size = 'md',
  icon,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  tint?: Tint;
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
}) {
  const color = tintVar[tint];
  const sizes = {
    sm: 'min-h-8 px-2.5 text-[12px] gap-1 rounded-[9px]',
    md: 'min-h-9 px-3.5 text-[13px] gap-1.5 rounded-[10px]',
    lg: 'min-h-11 px-5 text-[15px] gap-2 rounded-[11px]',
  }[size];

  const style: CSSProperties = {};
  let variantClass = '';
  if (variant === 'filled') {
    style.background = tint === 'brand' || tint === 'green' ? 'var(--brand-solid)' : color;
    style.color = tint === 'brand' || tint === 'green' ? 'var(--brand-on-solid)' : '#fff';
    variantClass = 'hover:brightness-110 active:brightness-95 shadow-[var(--shadow-action)]';
  } else if (variant === 'tinted') {
    style.background = `color-mix(in srgb, ${color} 14%, transparent)`;
    style.color = color;
    variantClass = 'hover:brightness-105';
  } else if (variant === 'destructive') {
    style.background = 'color-mix(in srgb, var(--red) 12%, transparent)';
    style.color = 'var(--red)';
    variantClass = 'hover:brightness-105';
  } else if (variant === 'plain') {
    style.color = color;
    variantClass = 'hover:bg-fill';
  } else {
    variantClass = 'border border-separator bg-elevated text-label hover:bg-fill';
  }

  return (
    <button
      type="button"
      {...rest}
      style={{ ...style, ...rest.style }}
      className={cx(
        'inline-flex shrink-0 items-center justify-center font-semibold whitespace-nowrap transition-[filter,background-color,opacity] duration-150 cursor-pointer disabled:cursor-default disabled:opacity-40',
        sizes,
        variantClass,
        className
      )}
    >
      {icon}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Interruttore                                                        */
/* ------------------------------------------------------------------ */

export function Switch({
  checked,
  onChange,
  label,
  tint = 'green',
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  tint?: Tint;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 disabled:opacity-40"
      style={{ background: checked ? tintVar[tint] : 'var(--fill-strong)' }}
    >
      <span
        className="inline-block size-[18px] rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.17)] transition-transform duration-200"
        style={{ transform: `translateX(${checked ? 19 : 3}px)` }}
      />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Controllo segmentato                                                */
/* ------------------------------------------------------------------ */

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: ReactNode }>;
  label: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx('segmented', size === 'sm' ? 'text-[12px]' : 'text-[13px]')}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cx(
              'segmented-option',
              size === 'sm' ? 'px-2.5 py-[3px]' : 'px-3 py-[5px]',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Capsule (badge)                                                     */
/* ------------------------------------------------------------------ */

export function Capsule({
  tint = 'gray',
  children,
  dot,
  live,
  solid,
}: {
  tint?: Tint;
  children: ReactNode;
  dot?: boolean;
  live?: boolean;
  solid?: boolean;
}) {
  const color = tintVar[tint];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-[2px] text-[12px] font-medium whitespace-nowrap"
      style={
        solid
          ? { background: color, color: '#fff' }
          : {
              background: `color-mix(in srgb, ${color} 15%, transparent)`,
              color: tint === 'yellow' ? 'color-mix(in srgb, var(--yellow) 45%, var(--label))' : color,
            }
      }
    >
      {dot && (
        <span className={cx('h-1.5 w-1.5 rounded-full', live && 'live-dot')} style={{ background: solid ? '#fff' : color }} />
      )}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Icona su fondo colorato                                             */
/* ------------------------------------------------------------------ */

export function IconTile({
  tint,
  children,
  size = 28,
}: {
  tint: Tint;
  children: ReactNode;
  size?: number;
}) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.29,
        color: tintVar[tint],
        background: `color-mix(in srgb, ${tintVar[tint]} 12%, var(--bg-elevated))`,
      }}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Riga di lista con etichetta e valore                                */
/* ------------------------------------------------------------------ */

export function Row({
  label,
  detail,
  value,
  icon,
  onClick,
  selected,
  className,
}: {
  label: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  selected?: boolean;
  className?: string;
}) {
  const content = (
    <>
      {icon}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium text-label">{label}</div>
        {detail && <div className="mt-0.5 text-[13px] text-label-2 truncate">{detail}</div>}
      </div>
      {value !== undefined && <div className="shrink-0 text-[15px] text-label-2 tabular">{value}</div>}
    </>
  );
  const base = 'flex w-full items-center gap-3 px-4 py-[11px] text-left';
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cx(base, 'cursor-pointer transition-colors', selected ? 'bg-[var(--brand-soft)]' : 'hover:bg-fill/60', className)}
      >
        {content}
      </button>
    );
  }
  return <div className={cx(base, className)}>{content}</div>;
}

/* ------------------------------------------------------------------ */
/* Campo con etichetta                                                 */
/* ------------------------------------------------------------------ */

export function Field({
  label,
  htmlFor,
  hint,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium text-label-2">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-[12px] text-label-3">{hint}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Banner di esito                                                     */
/* ------------------------------------------------------------------ */

export function Banner({
  kind,
  children,
  onClose,
}: {
  kind: 'error' | 'success';
  children: ReactNode;
  onClose?: () => void;
}) {
  const tint = kind === 'error' ? 'var(--red)' : 'var(--green)';
  const Icon = kind === 'error' ? AlertCircle : CheckCircle2;
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className="flex items-start gap-3 rounded-[12px] px-4 py-3 text-[14px]"
      style={{ background: `color-mix(in srgb, ${tint} 11%, var(--bg-elevated))` }}
    >
      <Icon className="mt-[1px] h-[18px] w-[18px] shrink-0" style={{ color: tint }} />
      <div className="min-w-0 flex-1 text-label">{children}</div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Chiudi messaggio"
          className="-m-1 cursor-pointer rounded-full p-1 text-label-2 hover:bg-fill"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Stato vuoto                                                         */
/* ------------------------------------------------------------------ */

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && <div className="mb-3 text-label-3">{icon}</div>}
      <div className="text-[17px] font-semibold text-label">{title}</div>
      {children && <p className="mt-1 max-w-[44ch] text-[14px] text-label-2">{children}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Barra di avanzamento sottile                                        */
/* ------------------------------------------------------------------ */

export function Meter({ value, tint = 'blue', label }: { value: number; tint?: Tint; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1.5 w-full overflow-hidden rounded-full bg-fill"
    >
      <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: tintVar[tint] }} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Formattazione                                                       */
/* ------------------------------------------------------------------ */

export function formatTime(iso: string | null): string {
  if (!iso) return '–';
  return new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function formatRelative(iso: string | null): string {
  if (!iso) return 'mai';
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60_000);
  if (min < 1) return 'adesso';
  if (min < 60) return `${min} min fa`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h fa`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ieri' : `${d} giorni fa`;
}
