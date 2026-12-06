package api

import (
	"context"
	"log"
	"sync"
	"time"

	"github.com/google/uuid"
	pb "runtime-platform/api/gen/execution/v1"
)

type ExecutionManager struct {
	Store ExecutionStore

	mu      sync.Mutex
	cancels map[string]context.CancelFunc

	// Fan-out wakeup signals for multiple browser tabs
	listeners map[string][]chan struct{}
}

func NewExecutionManager(store ExecutionStore) *ExecutionManager {
	return &ExecutionManager{
		Store:     store,
		cancels:   make(map[string]context.CancelFunc),
		listeners: make(map[string][]chan struct{}),
	}
}

// ... Start() remains exactly the same, but remove the m.streams initialization ...

func (m *ExecutionManager) Start(ctx context.Context, userID string, req *pb.ExecuteRequest) (string, context.Context) {
	id := uuid.New().String()
	execCtx, cancel := context.WithCancel(ctx)

	m.mu.Lock()
	m.cancels[id] = cancel
	// Initialize the listener array
	m.listeners[id] = make([]chan struct{}, 0)
	m.mu.Unlock()

	exec := &Execution{
		ID:        id,
		UserID:    userID,
		State:     StateCreated,
		Request:   req,
		CreatedAt: time.Now(),
	}
	m.Store.Create(ctx, exec)

	log.Printf("manager:start job_id=%s user=%s language=%s", id, userID, req.Language)

	return id, execCtx
}

// RouteEvent saves to DB, then wakes up all active WebSockets
func (m *ExecutionManager) RouteEvent(id string, event *pb.ExecutionEvent) {
	m.Store.AppendEvent(context.Background(), id, event)

	m.mu.Lock()
	defer m.mu.Unlock()

	// Broadcast a simple "new data available" signal to all listeners
	for _, ch := range m.listeners[id] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
	log.Printf("manager:route-event job_id=%s listeners=%d type=%s", id, len(m.listeners[id]), event.Type.String())
}

// Subscribe returns a personal wakeup channel for a single WebSocket
func (m *ExecutionManager) Subscribe(id string) chan struct{} {
	m.mu.Lock()
	defer m.mu.Unlock()
	ch := make(chan struct{}, 1)
	m.listeners[id] = append(m.listeners[id], ch)
	log.Printf("manager:subscribe job_id=%s listeners=%d", id, len(m.listeners[id]))
	return ch
}

// Unsubscribe cleans up the personal channel when the user closes the tab
func (m *ExecutionManager) Unsubscribe(id string, ch chan struct{}) {
	m.mu.Lock()
	defer m.mu.Unlock()

	listeners := m.listeners[id]
	for i, listener := range listeners {
		if listener == ch {
			// Remove the channel from the slice
			m.listeners[id] = append(listeners[:i], listeners[i+1:]...)
			close(ch)
			break
		}
	}
	log.Printf("manager:unsubscribe job_id=%s listeners=%d", id, len(m.listeners[id]))
}

// ... Cancel() and Cleanup() remain the same, just clean up listeners instead of streams ...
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

// Cancel safely looks up and triggers the gRPC context cancellation for a specific job
func (m *ExecutionManager) Cancel(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if cancel, exists := m.cancels[id]; exists {
		log.Printf("manager:cancel job_id=%s", id)
		cancel()
	}
}
