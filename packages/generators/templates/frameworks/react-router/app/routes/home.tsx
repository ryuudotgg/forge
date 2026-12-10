import { Home } from "../components/home";
import type { Route } from "./+types/home";

export function meta(_: Route.MetaArgs) {
  return [
    { title: "__PROJECT_NAME__" },
    { name: "description", content: "Welcome to __PROJECT_NAME__." },
  ];
}

export default function Page() {
  return <Home />;
}
