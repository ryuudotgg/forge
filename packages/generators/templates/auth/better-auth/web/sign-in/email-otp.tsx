import { authClient } from "@__SLUG__/auth/client";
import { type FormEvent, useId, useState } from "react";
import { Button, Input, Label } from "./controls";

type Step =
  | { readonly name: "email" }
  | { readonly name: "code"; readonly email: string };

export function EmailOtpSignIn({
  onSignedIn,
}: {
  readonly onSignedIn: () => void;
}) {
  const id = useId();
  const [step, setStep] = useState<Step>({ name: "email" });
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const email = String(new FormData(event.currentTarget).get("email"));

    setPending(true);

    try {
      const { error } = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "sign-in",
      });

      if (error) setMessage(error.message ?? "We couldn't send a code.");
      else {
        setMessage(undefined);
        setStep({ name: "code", email });
      }
    } catch {
      setMessage("We couldn't send a code.");
    } finally {
      setPending(false);
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step.name !== "code") return;

    const otp = String(new FormData(event.currentTarget).get("code"));

    setPending(true);

    try {
      const { error } = await authClient.signIn.emailOtp({
        email: step.email,
        otp,
      });

      if (error) setMessage(error.message ?? "We couldn't verify that code.");
      else onSignedIn();
    } catch {
      setMessage("We couldn't verify that code.");
    } finally {
      setPending(false);
    }
  }

  if (step.name === "code")
    return (
      <form className="grid gap-3" method="post" onSubmit={verify}>
        <p className="text-sm">We sent a code to {step.email}.</p>
        <Label htmlFor={`${id}-code`}>Code</Label>
        <Input
          autoComplete="one-time-code"
          id={`${id}-code`}
          inputMode="numeric"
          name="code"
          required
        />
        <Button disabled={pending} type="submit">
          Verify code
        </Button>
        <Button
          disabled={pending}
          onClick={() => {
            setMessage(undefined);
            setStep({ name: "email" });
          }}
          type="button"
          variant="ghost"
        >
          Use a different email
        </Button>
        {message && (
          <p className="text-sm" role="alert">
            {message}
          </p>
        )}
      </form>
    );

  return (
    <form className="grid gap-3" method="post" onSubmit={sendCode}>
      <Label htmlFor={`${id}-email`}>Email</Label>
      <Input
        autoComplete="email"
        id={`${id}-email`}
        name="email"
        placeholder="you@example.com"
        required
        type="email"
      />
      <Button disabled={pending} type="submit">
        Email me a code
      </Button>
      {message && (
        <p className="text-sm" role="alert">
          {message}
        </p>
      )}
    </form>
  );
}
