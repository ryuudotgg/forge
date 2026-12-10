import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  LabelHTMLAttributes,
} from "react";

export function Button({
  variant,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly variant?: "default" | "outline" | "ghost";
}) {
  return <button data-variant={variant} type="button" {...props} />;
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} />;
}

export function Label({
  children,
  htmlFor,
  ...props
}: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label htmlFor={htmlFor} {...props}>
      {children}
    </label>
  );
}

export function Separator() {
  return <p className="text-center text-sm">or</p>;
}
