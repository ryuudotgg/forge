import { authClient } from "@__SLUG__/auth/client";
import { type FormEvent, useId, useState } from "react";
import { Button, Input, Label } from "./controls";

export function MagicLinkSignIn() {
  const id = useId();
  const [sentTo, setSentTo] = useState<string>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const email = String(new FormData(event.currentTarget).get("email"));

    setPending(true);

    try {
      const { error } = await authClient.signIn.magicLink({
        email,
        callbackURL: new URL("/sign-in", window.location.href).href,
      });

      if (error)
        setMessage(error.message ?? "We couldn't send a sign in link.");
      else {
        setMessage(undefined);
        setSentTo(email);
      }
    } catch {
      setMessage("We couldn't send a sign in link.");
    } finally {
      setPending(false);
    }
  }

  if (sentTo !== undefined)
    return (
      <div className="grid gap-3">
        <p className="text-center text-sm">
          Check your email. We sent a sign in link to {sentTo}.
        </p>
        <Button
          onClick={() => setSentTo(undefined)}
          type="button"
          variant="ghost"
        >
          Use a different email
        </Button>
      </div>
    );

  return (
    <form className="grid gap-3" method="post" onSubmit={send}>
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
        Email me a sign in link
      </Button>
      {message && (
        <p className="text-sm" role="alert">
          {message}
        </p>
      )}
    </form>
  );
}
