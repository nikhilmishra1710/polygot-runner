package api

import (
	"encoding/base64"
	"time"

	pb "runtime-platform/api/gen/execution/v1"
)

// executionSummaryView is the JSON contract consumed by the web history list.
// It intentionally mirrors web/src/types/execution.ts#ExecutionHistoryItem.
type executionSummaryView struct {
	ID          string    `json:"id"`
	State       JobState  `json:"state"`
	CreatedAt   time.Time `json:"createdAt"`
	Language    string    `json:"language"`
	DurationMs  *int64    `json:"durationMs,omitempty"`
	MemoryBytes *uint64   `json:"memoryBytes,omitempty"`
}

func newExecutionSummaryView(exec *Execution) executionSummaryView {
	view := executionSummaryView{
		ID:        exec.ID,
		State:     exec.State,
		CreatedAt: exec.CreatedAt,
		Language:  exec.Request.GetLanguage(),
	}
	if result := newExecutionResultView(exec.Result); result != nil {
		duration := result.DurationMs
		memory := result.MemoryBytes
		view.DurationMs = &duration
		view.MemoryBytes = &memory
	}
	return view
}

// executionResultView flattens the nested proto JobResult
// (report.output / report.termination / report.metrics) into the flat shape
// consumed by web/src/types/execution.ts#JobResult.
type executionResultView struct {
	ExitCode    int32  `json:"exit_code"`
	Stdout      string `json:"stdout"`
	Stderr      string `json:"stderr"`
	DurationMs  int64  `json:"duration_ms"`
	MemoryBytes uint64 `json:"memory_bytes"`
	TimedOut    bool   `json:"timed_out"`
}

func newExecutionResultView(result *pb.JobResult) *executionResultView {
	if result == nil {
		return nil
	}

	view := &executionResultView{}
	report := result.GetReport()
	if report == nil {
		return view
	}

	if output := report.GetOutput(); output != nil {
		view.Stdout = base64.StdEncoding.EncodeToString(output.GetStdout())
		view.Stderr = base64.StdEncoding.EncodeToString(output.GetStderr())
	}

	if metrics := report.GetMetrics(); metrics != nil {
		if wall := metrics.GetWallTime(); wall != nil {
			view.DurationMs = wall.AsDuration().Milliseconds()
		}
		view.MemoryBytes = metrics.GetMaxRssBytes()
	}

	if termination := report.GetTermination(); termination != nil {
		switch reason := termination.GetReason().(type) {
		case *pb.TerminationReason_ExitCode:
			view.ExitCode = reason.ExitCode
		case *pb.TerminationReason_Signal:
			view.ExitCode = 128 + reason.Signal
		case *pb.TerminationReason_WallTimeout:
			view.TimedOut = reason.WallTimeout
			view.ExitCode = -1
		default:
			view.ExitCode = -1
		}
	}

	return view
}
