import { useAuth } from "@workos-inc/authkit-react";

export function NotAMember() {
  const { user, signOut } = useAuth();
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-6">
      <h1 className="text-2xl font-semibold">You're not a Member of this Family</h1>
      <p className="text-stone-600">
        {user?.email ? `You signed in as ${user.email}. ` : ""}Ask a Parent to add you with this email address, then
        sign in again.
      </p>
      <button
        type="button"
        onClick={() => signOut()}
        className="min-h-12 rounded-lg border border-stone-300 px-4 text-base font-medium"
      >
        Sign out
      </button>
    </main>
  );
}
