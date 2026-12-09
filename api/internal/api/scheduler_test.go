package api

import (
	"context"
	"errors"
	"io"
	"sync"
	"testing"
	"time"

	pb "runtime-platform/api/gen/execution/v1"

	"google.golang.org/grpc"
)

type fakeEventStream struct {
	grpc.ClientStream
	events  []*pb.ExecutionEvent
	index   int
	recvErr error
}

func (s *fakeEventStream) Recv() (*pb.ExecutionEvent, error) {
	if s.index < len(s.events) {
		event := s.events[s.index]
		s.index++
		return event, nil
	}
	if s.recvErr != nil {
		return nil, s.recvErr
	}
	return nil, io.EOF
}

type fakeExecutionClient struct {
	mu    sync.Mutex
	calls int
	fn    func(call int) ([]*pb.ExecutionEvent, error)
}

func (c *fakeExecutionClient) Execute(_ context.Context, _ *pb.ExecuteRequest, _ ...grpc.CallOption) (grpc.ServerStreamingClient[pb.ExecutionEvent], error) {
	c.mu.Lock()
	c.calls++
	call := c.calls
	c.mu.Unlock()

	events, err := c.fn(call)
	if err != nil {
		return nil, err
	}
	return &fakeEventStream{events: events}, nil
}

func (c *fakeExecutionClient) callCount() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.calls
}

func waitForState(t *testing.T, store ExecutionStore, id string, want JobState) *Execution {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		exec, err := store.GetByID(context.Background(), id)
		if err == nil && exec.State == want {
			return exec
		}
		time.Sleep(10 * time.Millisecond)
	}
	exec, _ := store.GetByID(context.Background(), id)
	state := JobState("<missing>")
	if exec != nil {
		state = exec.State
	}
	t.Fatalf("execution %s state = %v, want %s", id, state, want)
	return nil
}

func testSchedulerConfig() SchedulerConfig {
	cfg := DefaultSchedulerConfig()
	cfg.Workers = 1
	cfg.Lease = 200 * time.Millisecond
	cfg.RetryBackoff = 5 * time.Millisecond
	cfg.MaxAttempts = 3
	cfg.ReaperInterval = 50 * time.Millisecond
	cfg.SweeperInterval = 50 * time.Millisecond
	return cfg
}

func TestSchedulerCompletesExecution(t *testing.T) {
	store := NewInMemoryStore()
	manager := NewExecutionManager(store)
	queue := NewMemoryQueue()
	client := &fakeExecutionClient{fn: func(_ int) ([]*pb.ExecutionEvent, error) {
		return []*pb.ExecutionEvent{
			{Type: pb.ExecutionEvent_STARTED},
			{Type: pb.ExecutionEvent_STDOUT, Data: []byte("hello\n")},
			{Type: pb.ExecutionEvent_FINISHED, FinalResult: &pb.JobResult{Id: "result"}},
		}, nil
	}}
	scheduler := NewScheduler(store, queue, client, manager, testSchedulerConfig())

	exec, err := manager.CreateExecution(context.Background(), "user-a", &pb.ExecuteRequest{Language: "python"})
	if err != nil {
		t.Fatalf("create execution: %v", err)
	}
	if exec.State != StateQueued {
		t.Fatalf("created state = %s, want QUEUED", exec.State)
	}
	if err := scheduler.Submit(context.Background(), exec); err != nil {
		t.Fatalf("submit: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	scheduler.Start(ctx)
	defer scheduler.Stop()

	waitForState(t, store, exec.ID, StateCompleted)
	events, err := store.GetEvents(context.Background(), exec.ID)
	if err != nil {
		t.Fatalf("get events: %v", err)
	}
	if len(events) != 3 {
		t.Fatalf("events = %d, want 3", len(events))
	}
}

func TestSchedulerRetriesBeforeStarted(t *testing.T) {
	store := NewInMemoryStore()
	manager := NewExecutionManager(store)
	queue := NewMemoryQueue()
	client := &fakeExecutionClient{fn: func(call int) ([]*pb.ExecutionEvent, error) {
		if call == 1 {
			return nil, io.ErrUnexpectedEOF
		}
		return []*pb.ExecutionEvent{
			{Type: pb.ExecutionEvent_STARTED},
			{Type: pb.ExecutionEvent_FINISHED, FinalResult: &pb.JobResult{Id: "result"}},
		}, nil
	}}
	scheduler := NewScheduler(store, queue, client, manager, testSchedulerConfig())

	exec, err := manager.CreateExecution(context.Background(), "user-a", &pb.ExecuteRequest{Language: "python"})
	if err != nil {
		t.Fatalf("create execution: %v", err)
	}
	if err := scheduler.Submit(context.Background(), exec); err != nil {
		t.Fatalf("submit: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	scheduler.Start(ctx)
	defer scheduler.Stop()

	waitForState(t, store, exec.ID, StateCompleted)
	if got := client.callCount(); got != 2 {
		t.Fatalf("worker calls = %d, want 2", got)
	}
}

func TestSchedulerStartedFailureIsTerminal(t *testing.T) {
	store := NewInMemoryStore()
	manager := NewExecutionManager(store)
	queue := NewMemoryQueue()
	client := &fakeExecutionClient{fn: func(call int) ([]*pb.ExecutionEvent, error) {
		if call == 1 {
			return []*pb.ExecutionEvent{{Type: pb.ExecutionEvent_STARTED}}, nil
		}
		return []*pb.ExecutionEvent{
			{Type: pb.ExecutionEvent_STARTED},
			{Type: pb.ExecutionEvent_FINISHED, FinalResult: &pb.JobResult{Id: "result"}},
		}, nil
	}}
	scheduler := NewScheduler(store, queue, client, manager, testSchedulerConfig())

	exec, err := manager.CreateExecution(context.Background(), "user-a", &pb.ExecuteRequest{Language: "python"})
	if err != nil {
		t.Fatalf("create execution: %v", err)
	}
	if err := scheduler.Submit(context.Background(), exec); err != nil {
		t.Fatalf("submit: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	scheduler.Start(ctx)
	defer scheduler.Stop()

	waitForState(t, store, exec.ID, StateFailed)
	if got := client.callCount(); got != 1 {
		t.Fatalf("worker calls = %d, want 1 (no retry after STARTED)", got)
	}
}

func TestSchedulerRetriesUntilExhausted(t *testing.T) {
	store := NewInMemoryStore()
	manager := NewExecutionManager(store)
	queue := NewMemoryQueue()

	client := &fakeExecutionClient{fn: func(_ int) ([]*pb.ExecutionEvent, error) {
		return nil, errors.New("worker unavailable")
	}}
	scheduler := NewScheduler(store, queue, client, manager, testSchedulerConfig())

	exec, err := manager.CreateExecution(context.Background(), "user-a", &pb.ExecuteRequest{Language: "python"})
	if err != nil {
		t.Fatalf("create execution: %v", err)
	}
	if err := scheduler.Submit(context.Background(), exec); err != nil {
		t.Fatalf("submit: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	scheduler.Start(ctx)
	defer scheduler.Stop()

	waitForState(t, store, exec.ID, StateFailed)
	if got := client.callCount(); got != 3 {
		t.Fatalf("worker calls = %d, want 3", got)
	}
}
