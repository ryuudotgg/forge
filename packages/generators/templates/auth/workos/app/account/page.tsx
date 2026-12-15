import { signOut, withAuth } from "@workos-inc/authkit-nextjs";

export default async function AccountPage() {
  const { user } = await withAuth({ ensureSignedIn: true });

  async function logOut() {
    "use server";
    await signOut();
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 py-20">
      <h1 className="text-4xl font-bold tracking-tight">Account</h1>
      <p className="max-w-full break-all">Signed in as {user.email}</p>
      <form action={logOut}>
        <button
          className="cursor-pointer underline underline-offset-4"
          type="submit"
        >
          Sign out
        </button>
      </form>
    </main>
  );
}
