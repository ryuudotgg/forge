import { auth } from "@__SLUG__/auth";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
// __CORS_IMPORT__

export function loader({ request }: LoaderFunctionArgs) {
  // __CORS_PREFLIGHT__
  return __CORS_OPEN__auth.handler(request)__CORS_CLOSE__;
}

export function action({ request }: ActionFunctionArgs) {
  // __CORS_PREFLIGHT__
  return __CORS_OPEN__auth.handler(request)__CORS_CLOSE__;
}
