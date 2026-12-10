import { authClient } from "@__SLUG__/auth/client";
import { useState } from "react";
import { Button } from "./controls";

export function AppleSignIn() {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  async function signIn() {
    setPending(true);

    try {
      const { error } = await authClient.signIn.social({
        provider: "apple",
        callbackURL: new URL("/sign-in", window.location.href).href,
      });

      if (error) setMessage(error.message ?? "We couldn't reach Apple.");
    } catch {
      setMessage("We couldn't reach Apple.");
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
        Continue with Apple
      </Button>
      {message && (
        <p className="text-sm" role="alert">
          {message}
        </p>
      )}
    </>
  );
}
