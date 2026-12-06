package api

import (
	"encoding/base64"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/durationpb"
	pb "runtime-platform/api/gen/execution/v1"
)

func TestMarshalJobResultRoundTripPreservesOneofAndMetrics(t *testing.T) {
	original := &pb.JobResult{
		Id: "job-1",
		Report: &pb.ExecutionReport{
			Output: &pb.Output{
				Stdout: []byte("hello"),
				Stderr: []byte("oops"),
			},
			Termination: &pb.TerminationReason{
				Reason: &pb.TerminationReason_ExitCode{ExitCode: 7},
			},
			Metrics: &pb.ExecutionMetrics{
				WallTime:    durationpb.New(1500 * time.Millisecond),
				MaxRssBytes: 4096,
			},
		},
	}

	restored := unmarshalJobResult(marshalJobResult(original))
	if restored == nil {
		t.Fatal("expected non-nil JobResult after round-trip")
	}

	view := newExecutionResultView(restored)
	if view == nil {
		t.Fatal("expected non-nil result view")
	}
	if view.ExitCode != 7 {
		t.Errorf("exit_code = %d, want 7", view.ExitCode)
	}
	if view.DurationMs != 1500 {
		t.Errorf("duration_ms = %d, want 1500", view.DurationMs)
	}
	if view.MemoryBytes != 4096 {
		t.Errorf("memory_bytes = %d, want 4096", view.MemoryBytes)
	}
	if view.Stdout != base64.StdEncoding.EncodeToString([]byte("hello")) {
		t.Errorf("stdout = %q, want base64(hello)", view.Stdout)
	}
}

func TestExecutionSummaryViewIncludesLanguageAndDuration(t *testing.T) {
	exec := &Execution{
		ID:        "job-2",
		State:     StateCompleted,
		CreatedAt: time.Now(),
		Request:   &pb.ExecuteRequest{Language: "python"},
		Result: &pb.JobResult{
			Report: &pb.ExecutionReport{
				Termination: &pb.TerminationReason{
					Reason: &pb.TerminationReason_ExitCode{ExitCode: 0},
				},
				Metrics: &pb.ExecutionMetrics{
					WallTime:    durationpb.New(250 * time.Millisecond),
					MaxRssBytes: 1024,
				},
			},
		},
	}

	view := newExecutionSummaryView(exec)
	if view.Language != "python" {
		t.Errorf("language = %q, want python", view.Language)
	}
	if view.DurationMs == nil || *view.DurationMs != 250 {
		t.Errorf("durationMs = %v, want 250", view.DurationMs)
	}
	if view.MemoryBytes == nil || *view.MemoryBytes != 1024 {
		t.Errorf("memoryBytes = %v, want 1024", view.MemoryBytes)
	}
}
