package api

import (
	"context"
	"log"
	"sync"
	"time"

	"github.com/google/uuid"
	pb "runtime-platform/api/gen/execution/v1"
)

// ExecutionManager is the WebSocket broker for executions. It also owns the
// live cancellation handles for jobs currently being executed by a worker.
type ExecutionManager struct {
	Store ExecutionStore

	mu      sync.Mutex
	cancels map[string]context.CancelFunc

	// Fan-out wakeup signals for multiple browser tabs.
	listeners map[string][]chan struct{}
}

func NewExecutionManager(store ExecutionStore) *ExecutionManager {
	return &ExecutionManager{
		Store:     store,
		cancels:   make(map[string]context.CancelFunc),
		listeners: make(map[string][]chan struct{}),
	}
}

// CreateExecution persists a queued execution and initializes its listener set.
// The caller is responsible for enqueueing it.
func (m *ExecutionManager) CreateExecution(ctx context.Context, userID string, req *pb.ExecuteRequest) (*Execution, error) {
	exec := &Execution{
		ID:        uuid.New().String(),
		UserID:    userID,
		State:     StateQueued,
		Request:   req,
		CreatedAt: time.Now(),
	}

	m.mu.Lock()
	m.listeners[exec.ID] = make([]chan struct{}, 0)
	m.mu.Unlock()

	if err := m.Store.Create(ctx, exec); err != nil {
		m.mu.Lock()
		delete(m.listeners, exec.ID)
		m.mu.Unlock()
		return nil, err
	}

	log.Printf("manager:create job_id=%s user=%s language=%s", exec.ID, userID, req.Language)
	return exec, nil
}

// Start is the legacy direct-execution path used by tests and non-queued
// deployments. New code should use CreateExecution + ExecutionQueue.
func (m *ExecutionManager) Start(ctx context.Context, userID string, req *pb.ExecuteRequest) (string, context.Context) {
	id := uuid.New().String()
	execCtx, cancel := context.WithCancel(ctx)

	m.mu.Lock()
	m.cancels[id] = cancel
	m.listeners[id] = make([]chan struct{}, 0)
	m.mu.Unlock()

	exec := &Execution{
		ID:        id,
		UserID:    userID,
		State:     StateCreated,
		Request:   req,
		CreatedAt: time.Now(),
	}
	if err := m.Store.Create(ctx, exec); err != nil {
		log.Printf("manager:start:create-failed job_id=%s err=%v", id, err)
	}

	log.Printf("manager:start job_id=%s user=%s language=%s", id, userID, req.Language)
	return id, execCtx
}

// Begin registers a cancellation handle for a claimed job.
func (m *ExecutionManager) Begin(ctx context.Context, id string) (context.Context, context.CancelFunc) {
	execCtx, cancel := context.WithCancel(ctx)
	m.mu.Lock()
	m.cancels[id] = cancel
	m.mu.Unlock()
	return execCtx, cancel
}

// End releases the cancellation handle without closing WebSocket listeners.
func (m *ExecutionManager) End(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.cancels, id)
}

// RouteEvent saves to the store, then wakes up all active WebSockets.
func (m *ExecutionManager) RouteEvent(id string, event *pb.ExecutionEvent) {
	if err := m.Store.AppendEvent(context.Background(), id, event); err != nil {
		log.Printf("manager:route-event:append-failed job_id=%s err=%v", id, err)
	}
	m.Notify(id)
	log.Printf("manager:route-event job_id=%s type=%s", id, event.Type.String())
}

// Notify wakes every WebSocket currently subscribed to a job.
func (m *ExecutionManager) Notify(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()

	for _, ch := range m.listeners[id] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

// Subscribe returns a personal wakeup channel for a single WebSocket.
func (m *ExecutionManager) Subscribe(id string) chan struct{} {
	m.mu.Lock()
	defer m.mu.Unlock()
	ch := make(chan struct{}, 1)
	m.listeners[id] = append(m.listeners[id], ch)
	log.Printf("manager:subscribe job_id=%s listeners=%d", id, len(m.listeners[id]))
	return ch
}

// Unsubscribe cleans up the personal channel when the user closes the tab.
func (m *ExecutionManager) Unsubscribe(id string, ch chan struct{}) {
	m.mu.Lock()
	defer m.mu.Unlock()

	listeners := m.listeners[id]
	for i, listener := range listeners {
		if listener == ch {
			m.listeners[id] = append(listeners[:i], listeners[i+1:]...)
			close(ch)
			break
		}
	}
	log.Printf("manager:unsubscribe job_id=%s listeners=%d", id, len(m.listeners[id]))
}

// Cleanup releases cancellation state and wakes/closes all listeners.
func (m *ExecutionManager) Cleanup(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.cancels, id)

	if listeners, exists := m.listeners[id]; exists {
		for _, ch := range listeners {
			close(ch)
		}
		delete(m.listeners, id)
	}
	log.Printf("manager:cleanup job_id=%s", id)
}

// Finish wakes listeners and then cleans up broker state after a terminal
// state has already been persisted.
func (m *ExecutionManager) Finish(id string) {
	m.Notify(id)
	m.Cleanup(id)
}

// CancelAll triggers cancellation for every in-flight execution.
// Used during graceful shutdown so sandboxes are torn down before exit.
func (m *ExecutionManager) CancelAll() {
	m.mu.Lock()
	defer m.mu.Unlock()

	for id, cancel := range m.cancels {
		log.Printf("manager:cancel-all job_id=%s", id)
		cancel()
	}
}

// Cancel triggers the worker context cancellation for a specific job.
func (m *ExecutionManager) Cancel(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if cancel, exists := m.cancels[id]; exists {
		log.Printf("manager:cancel job_id=%s", id)
		cancel()
	}
}
