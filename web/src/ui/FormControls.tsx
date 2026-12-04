import type { ComponentChildren } from 'preact';

export interface TextFieldProps {
  id?: string;
  type?: 'text' | 'password' | 'number' | 'search' | 'url';
  value: string | number;
  onValueChange: (val: string) => void;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  minLength?: number;
  maxLength?: number;
  mono?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  class?: string;
}

export function TextField({
  id,
  type = 'text',
  value,
  onValueChange,
  placeholder,
  min,
  max,
  step,
  minLength,
  maxLength,
  mono = false,
  disabled = false,
  ariaLabel,
  class: className = '',
}: TextFieldProps) {
  return (
    <input
      id={id}
      type={type as 'text'}
      value={value}
      placeholder={placeholder}
      min={min}
      max={max}
      step={step}
      minLength={minLength}
      maxLength={maxLength}
      disabled={disabled}
      aria-label={ariaLabel}
      onInput={(e) => onValueChange((e.currentTarget as HTMLInputElement).value)}
      class={`fluent-input w-full ${mono ? 'font-mono text-[13px]' : ''} ${className}`}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  id?: string;
  value: string;
  onValueChange: (val: string) => void;
  options: SelectOption[];
  ariaLabel?: string;
  ariaLabelledBy?: string;
  disabled?: boolean;
  class?: string;
}

export function Select({
  id,
  value,
  onValueChange,
  options,
  ariaLabel,
  ariaLabelledBy,
  disabled = false,
  class: className = '',
}: SelectProps) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      onChange={(e) => onValueChange((e.currentTarget as HTMLSelectElement).value)}
      class={`fluent-select ${className}`}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

export interface CheckboxProps {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ComponentChildren;
  disabled?: boolean;
}

export function Checkbox({ id, checked, onChange, label, disabled = false }: CheckboxProps) {
  return (
    <label
      class={`inline-flex items-center gap-2.5 text-[14px] text-fg select-none ${
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
      }`}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)}
        class="peer sr-only"
      />
      <span
        aria-hidden="true"
        class={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-fg ${
          checked ? 'border-accent bg-accent text-on-accent' : 'border-stroke-control bg-transparent'
        }`}
      >
        {checked ? (
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="h-3 w-3"
          >
            <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
          </svg>
        ) : null}
      </span>
      <span>{label}</span>
    </label>
  );
}
