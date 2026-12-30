"use client";

import { useId, useState, type ClipboardEvent, type ChangeEvent } from "react";
import {
  PHRASE_PASTE_HELPER,
  looksLikeSecretPaste,
  secretPasteWarning,
} from "@/lib/wallet/phrase";

type GuardedInputProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  multiline?: boolean;
};

export function GuardedInput({
  label,
  value,
  onChange,
  placeholder,
  disabled,
  multiline = false,
}: GuardedInputProps) {
  const id = useId();
  const warningId = `${id}-warning`;
  const [warning, setWarning] = useState<string | null>(null);

  function rejectIfSecret(next: string): boolean {
    if (!looksLikeSecretPaste(next)) {
      setWarning(null);
      return false;
    }
    onChange("");
    setWarning(secretPasteWarning(next));
    return true;
  }

  function handleChange(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const next = event.target.value;
    if (rejectIfSecret(next)) {
      return;
    }
    onChange(next);
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const pasted = event.clipboardData.getData("text");
    if (!looksLikeSecretPaste(pasted) && !looksLikeSecretPaste(`${value}${pasted}`)) {
      return;
    }
    event.preventDefault();
    onChange("");
    setWarning(secretPasteWarning(pasted));
  }

  const shared = {
    id,
    value,
    disabled,
    placeholder,
    onChange: handleChange,
    onPaste: handlePaste,
    "aria-invalid": warning ? true : undefined,
    "aria-describedby": warning ? warningId : undefined,
    className:
      "mt-2 w-full rounded-2xl border border-[#C8C2B4] bg-[#FFFDF7] px-3 py-2 font-mono text-sm text-[#14213D] outline-none focus-visible:ring-2 focus-visible:ring-[#3157E8]",
  };

  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-[#14213D]">
        {label}
      </label>
      {multiline ? <textarea rows={3} {...shared} /> : <input type="text" autoComplete="off" spellCheck={false} {...shared} />}
      {warning ? (
        <p id={warningId} role="alert" className="mt-2 text-sm text-[#14213D]">
          {warning} {PHRASE_PASTE_HELPER}
        </p>
      ) : null}
    </div>
  );
}
