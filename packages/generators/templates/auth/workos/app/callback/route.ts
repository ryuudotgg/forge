import { getWorkOS, handleAuth } from "@workos-inc/authkit-nextjs";
import { env } from "@/env";

// AuthKit logs exchange errors before onError, including pending authentication tokens.
const { userManagement } = getWorkOS();
const exchange = userManagement.authenticateWithCode.bind(userManagement);
userManagement.authenticateWithCode = async (payload) => {
  try {
    return await exchange(payload);
  } catch {
    throw new Error("WorkOS code exchange failed");
  }
};

export const GET = handleAuth({
  baseURL: new URL(env.NEXT_PUBLIC_WORKOS_REDIRECT_URI).origin,
  returnPathname: "/account",
});
