"use client";

import type { FormEvent, TextareaHTMLAttributes } from "react";
import { filterListingText } from "@/lib/listing-text-input";
import { capitalizeFirstTextLetter } from "@/lib/text-format";

type CapitalizedTextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "defaultValue" | "onInput"> & {
  defaultValue?: string;
  listingDescription?: boolean;
};

export function CapitalizedTextarea({ defaultValue, listingDescription, ...props }: CapitalizedTextareaProps) {
  function handleInput(event: FormEvent<HTMLTextAreaElement>) {
    const field = event.currentTarget;
    const value = listingDescription ? filterListingText("description", field.value) : field.value;
    field.value = capitalizeFirstTextLetter(value);
  }

  return <textarea {...props} defaultValue={defaultValue ? capitalizeFirstTextLetter(defaultValue) : defaultValue} onInput={handleInput} />;
}
