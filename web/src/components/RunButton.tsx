import type { ExecutionState } from "../types/execution";
import { Button } from "./ui/Button";

interface RunButtonProps {
  status: ExecutionState;
  onRun: () => void;
  onCancel: () => void;
}

export default function RunButton({ status, onRun, onCancel }: RunButtonProps) {
  const isActive = status === "RUNNING" || status === "QUEUED";

  return (
    <div className="flex gap-2">
      <Button onClick={onRun} disabled={isActive} variant="default">
        Run
      </Button>
      <Button
        onClick={onCancel}
        disabled={!isActive}
        variant="destructive"
      >
        Cancel
      </Button>
    </div>
  );
}
