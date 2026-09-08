import { Card, CardContent } from "@/components/ui/card";
import { Construction } from "lucide-react";

/** Phase 4 stub — real Drive linking / form-response sync lands in Phase 5. */
export function DrivePanel() {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
        <Construction className="h-6 w-6 text-muted-foreground" />
        <p className="text-sm font-bold">Google Drive integration</p>
        <p className="text-xs text-muted-foreground">Available in Phase 5</p>
      </CardContent>
    </Card>
  );
}

export default DrivePanel;
