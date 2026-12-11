import { authClient } from "@__SLUG__/auth/client";
import { type FormEvent, useId, useState } from "react";
import { Button, Input, Label } from "./controls";
__TWO_FACTOR_IMPORT__

type Mode = "sign-in" | "sign-up";

export function EmailPasswordSignIn({
  onSignedIn,
}: {
  readonly onSignedIn: () => void;
}) {
  const id = useId();
  const [mode, setMode] = useState<Mode>("sign-in");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
__TWO_FACTOR_STATE__
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    const name = String(form.get("name"));

    const failure =
      mode === "sign-in"
        ? "We couldn't sign you in."
        : "We couldn't create your account.";

    setPending(true);

    try {
      const { __SIGN_IN_RESULT__ } =
        mode === "sign-in"
          ? await authClient.signIn.email({ email, password })
          : await authClient.signUp.email({ email, password, name });

      if (error) setMessage(error.message ?? failure);
__TWO_FACTOR_BRANCH__
      else onSignedIn();
    } catch {
      setMessage(failure);
    } finally {
      setPending(false);
    }
  }

__TWO_FACTOR_STEP__
  return (
    <form className="grid gap-3" method="post" onSubmit={submit}>
      {mode === "sign-up" && (
        <>
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input autoComplete="name" id={`${id}-name`} name="name" required />
        </>
      )}
      <Label htmlFor={`${id}-email`}>Email</Label>
      <Input
        autoComplete="email"
        id={`${id}-email`}
        name="email"
        placeholder="you@example.com"
        required
        type="email"
      />
      <Label htmlFor={`${id}-password`}>Password</Label>
      <Input
        autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
        id={`${id}-password`}
        minLength={8}
        name="password"
        required
        type="password"
      />
      <Button disabled={pending} type="submit">
        {mode === "sign-in" ? "Sign in" : "Create account"}
      </Button>
      <Button
        disabled={pending}
        onClick={() => {
          setMessage(undefined);
          setMode(mode === "sign-in" ? "sign-up" : "sign-in");
        }}
        type="button"
        variant="ghost"
      >
        {mode === "sign-in"
          ? "Create an account instead"
          : "Sign in to an existing account"}
      </Button>
      {message && (
        <p className="text-sm" role="alert">
          {message}
        </p>
      )}
    </form>
  );
}
