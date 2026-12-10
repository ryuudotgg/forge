import { authClient } from "@__SLUG__/auth/client";
import { type FormEvent, useId, useState } from "react";
import { Button, Input, Label } from "./controls";

export function TwoFactorStep({
  onSignedIn,
}: {
  readonly onSignedIn: () => void;
}) {
  const id = useId();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const code = String(new FormData(event.currentTarget).get("code"));

    setPending(true);

    try {
      const { error } = await authClient.twoFactor.verifyTotp({ code });

      if (error) setMessage(error.message ?? "We couldn't verify that code.");
      else onSignedIn();
    } catch {
      setMessage("We couldn't verify that code.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="grid gap-3" method="post" onSubmit={verify}>
      <p className="text-sm">Enter the code from your authenticator app.</p>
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
      {message && (
        <p className="text-sm" role="alert">
          {message}
        </p>
      )}
    </form>
  );
}
