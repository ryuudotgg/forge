import { authClient } from "@__SLUG__/auth/client";
import { useState } from "react";
import { Button } from "./controls";

export function SignedIn({
  email,
  onSignedOut,
}: {
  readonly email: string;
  readonly onSignedOut: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  async function signOut() {
    setPending(true);

    try {
      const { error } = await authClient.signOut();
      if (error) setMessage(error.message ?? "We couldn't sign you out.");
      else onSignedOut();
    } catch {
      setMessage("We couldn't sign you out.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 text-center">
      <h1 className="text-xl font-bold">You are signed in</h1>
      <p className="text-sm">Signed in as {email}.</p>
      <Button
        disabled={pending}
        onClick={signOut}
        type="button"
        variant="outline"
      >
        Sign out
      </Button>
      {message && (
        <p className="text-sm" role="alert">
          {message}
        </p>
      )}
    </div>
  );
}
