import { useEffect, useRef, useState } from "react";
import type { DrydockResult } from "@/lib/engine/contract";
import { getDrydockEngine } from "@/lib/engine/adapter";
import { amount } from "@/lib/model";
export function Amount({
  value,
  tokens = false,
}: {
  value: string | number;
  tokens?: boolean;
}) {
  return (
    <span className="mono" title={String(value)}>
      {amount(value, tokens)}
    </span>
  );
}
export const engine = getDrydockEngine();
export function useRequest<T>(
  input: unknown,
  load: () => Promise<DrydockResult<T>>,
) {
  // Inline loaders change identity on render. Only a new request key should
  // restart the debounce, using the latest committed loader.
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  }, [load]);
  const key = JSON.stringify(input);
  const [data, set] = useState<{ key: string; value?: T; error?: string }>();
  useEffect(() => {
    if (key === "null") return;
    let active = true;
    const timer = setTimeout(
      () =>
        loader
          .current()
          .then((r) => {
            if (active)
              set(
                r.ok
                  ? { key, value: r.value }
                  : { key, error: r.error.message },
              );
          })
          .catch(() => {
            if (active) set({ key, error: "Unable to run request." });
          }),
      35,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [key]);
  return data?.key === key ? data : { value: undefined, error: undefined };
}
export function Field({
  label,
  value,
  onChange,
  min = 0,
  max,
  step = "any",
  disabled = false,
}: {
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  min?: number;
  max?: number;
  step?: string;
  disabled?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        required={!label.startsWith("Fixed total")}
        disabled={disabled}
        step={step}
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o.replaceAll("-", " ")}
          </option>
        ))}
      </select>
    </label>
  );
}
export function ErrorText({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="error">
      {message}
    </p>
  ) : null;
}
