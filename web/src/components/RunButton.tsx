import type { ExecutionState } from "../types/execution";
import { Button } from "./ui/Button";

interface RunButtonProps {
  status: ExecutionState;
  onRun: () => void;
  onCancel: () => void;
}

export default function RunButton({ status, onRun, onCancel }: RunButtonProps) {
  const isRunning = status === "RUNNING";

  return (
    <div className="flex gap-2">
      <Button onClick={onRun} disabled={isRunning} variant="default">
        Run
      </Button>
      <Button
        onClick={onCancel}
        disabled={!isRunning}
        variant="destructive"
      >
        Cancel
      </Button>
    </div>
  );
}
