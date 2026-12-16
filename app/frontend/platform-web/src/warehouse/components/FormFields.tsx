import { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, useId } from 'react';

export function FormField({
  label,
  error,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
  htmlFor: string;
}): JSX.Element {
  return (
    <div className="wms-field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error && <span>{hint}</span>}
      {error && (
        <span className="error" id={`${htmlFor}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label: string;
  error?: string;
  hint?: string;
};

function Input({
  type,
  label,
  error,
  hint,
  id,
  ...rest
}: InputProps & { type: string }): JSX.Element {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <FormField label={label} error={error} hint={hint} htmlFor={inputId}>
      <input
        id={inputId}
        type={type}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${inputId}-error` : undefined}
        {...rest}
      />
    </FormField>
  );
}

export const TextInput = (props: InputProps): JSX.Element => <Input type="text" {...props} />;
export const NumberInput = (props: InputProps): JSX.Element => (
  <Input type="number" inputMode="decimal" {...props} />
);
export const DateInput = (props: InputProps): JSX.Element => <Input type="date" {...props} />;

export function Select({
  label,
  error,
  hint,
  options,
  placeholder,
  id,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  error?: string;
  hint?: string;
  options: { value: string; label: string }[];
  placeholder?: string;
}): JSX.Element {
  const generated = useId();
  const selectId = id ?? generated;
  return (
    <FormField label={label} error={error} hint={hint} htmlFor={selectId}>
      <select id={selectId} aria-invalid={Boolean(error)} {...rest}>
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </FormField>
  );
}

export function Checkbox({
  label,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string }): JSX.Element {
  return (
    <label className="wms-field checkbox">
      <input type="checkbox" {...rest} /> {label}
    </label>
  );
}
