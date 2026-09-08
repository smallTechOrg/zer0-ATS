import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Construction } from "lucide-react";

/** Phase 4 stub — Drive links + "Create submission doc" land in Phase 5. */
export function DriveLinks() {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
        <Construction className="h-6 w-6 text-muted-foreground" />
        <p className="text-sm font-bold">Google Drive links</p>
        <p className="text-xs text-muted-foreground">Available in Phase 5</p>
        <Button size="sm" variant="outline" disabled title="Available in Phase 5" className="mt-2">
          Create submission doc
        </Button>
      </CardContent>
    </Card>
  );
}

export default DriveLinks;
