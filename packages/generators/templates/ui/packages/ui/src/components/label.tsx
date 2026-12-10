import type { LabelHTMLAttributes } from "react";

import { cn } from "../lib/utils";

export type LabelProps = LabelHTMLAttributes<HTMLLabelElement>;

export function Label({ children, className, htmlFor, ...props }: LabelProps) {
  return (
    <label
      className={cn("text-sm font-medium leading-none", className)}
      htmlFor={htmlFor}
      {...props}
    >
      {children}
    </label>
  );
}
