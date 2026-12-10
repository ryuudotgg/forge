import { authClient } from "@__SLUG__/auth/client";
import { useState } from "react";
import { Button } from "./controls";

export function PasskeySignIn({
  onSignedIn,
}: {
  readonly onSignedIn: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  async function signIn() {
    setPending(true);

    try {
      const { error } = await authClient.signIn.passkey();
      if (error) setMessage(error.message ?? "We couldn't sign you in.");
      else onSignedIn();
    } catch {
      setMessage("We couldn't sign you in.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        disabled={pending}
        onClick={signIn}
        type="button"
        variant="outline"
      >
        Sign in with a passkey
      </Button>
      {message && (
        <p className="text-sm" role="alert">
          {message}
        </p>
      )}
    </>
  );
}

export function AddPasskey() {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  async function add() {
    setPending(true);

    try {
      const { error } = await authClient.passkey.addPasskey();

      setMessage(
        error
          ? (error.message ?? "We couldn't add a passkey.")
          : "Your passkey was added.",
      );
    } catch {
      setMessage("We couldn't add a passkey.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button disabled={pending} onClick={add} type="button" variant="outline">
        Add a passkey
      </Button>
      {message && (
        <p className="text-center text-sm" role="alert">
          {message}
        </p>
      )}
    </>
  );
}
