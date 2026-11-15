"use client";

import type { ComponentProps } from "react";
import { DictationField } from "@bitbaum/chatkit/react";

export type CharCountTextareaProps = Omit<
  ComponentProps<typeof DictationField>,
  "value" | "maxLength" | "hint" | "voice"
> & {
  maxLength: number;
  value: string;
  showCounter?: boolean;
};

/**
 * Prose field with a character counter: chatkit's `DictationField` (so it
 * has the microphone), with "X / MAX" as the field's hint once there is text.
 */
export function CharCountTextarea({
  maxLength,
  value,
  showCounter = true,
  ...props
}: CharCountTextareaProps) {
  const hint = showCounter && value.length > 0 ? `${value.length} / ${maxLength}` : undefined;
  return <DictationField value={value} maxLength={maxLength} hint={hint} {...props} />;
}
