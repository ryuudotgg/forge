export { Button } from "@__SLUG__/ui/button";
export { Input } from "@__SLUG__/ui/input";
export { Label } from "@__SLUG__/ui/label";

export function Separator() {
  return (
    <div className="flex items-center gap-3 text-sm text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      or
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
