"use client";

import { authClient } from "@__SLUG__/auth/client";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

__IMPORTS__
type Session =
  | { readonly status: "checking" }
  | { readonly status: "signed-out" }
  | { readonly status: "failed" }
  | { readonly status: "signed-in"; readonly email: string };

export function SignIn() {
  const [session, setSession] = useState<Session>({ status: "checking" });
  const latest = useRef(0);

  const refresh = useCallback(() => {
    latest.current += 1;

    const request = latest.current;
    const settle = (next: Session) => {
      if (request === latest.current) setSession(next);
    };

    authClient.getSession().then(
      ({ data, error }) =>
        settle(
          error
            ? { status: "failed" }
            : data
              ? { status: "signed-in", email: data.user.email }
              : { status: "signed-out" },
        ),
      () => settle({ status: "failed" }),
    );
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  if (session.status === "checking")
    return (
      <Screen>
        <p className="text-center text-sm">Checking your session.</p>
      </Screen>
    );

  if (session.status === "signed-in")
    return (
      <Screen>
        <SignedIn email={session.email} onSignedOut={refresh} />
__SIGNED_IN__      </Screen>
    );

  return (
    <Screen>
      <h1 className="text-center text-xl font-bold">Sign in</h1>
      {session.status === "failed" && (
        <p className="text-center text-sm" role="alert">
          We couldn't check your session.
        </p>
      )}
__METHODS__    </Screen>
  );
}

function Screen({ children }: { readonly children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-20">
      <div className="flex w-full max-w-sm flex-col gap-6">{children}</div>
    </main>
  );
}
