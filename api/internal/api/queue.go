package api

import (
	"context"
	"errors"
	"time"
)

var (
	ErrQueueEmpty           = errors.New("queue is empty")
	ErrQueueLeaseLost       = errors.New("queue lease is no longer held")
	errMalformedQueueResult = errors.New("queue returned a malformed result")
)

type QueueItem struct {
	ID          string
	UserID      string
	CreatedAt   time.Time
	Attempts    int
	MaxAttempts int
	StartedAt   *time.Time
}

type ExpiredJob struct {
	ID          string
	UserID      string
	Owner       string
	Attempts    int
	MaxAttempts int
	StartedAt   *time.Time
}

// ExecutionQueue owns ordering, leases, retries, and wakeups. Execution
// records, events, and results remain in ExecutionStore.
type ExecutionQueue interface {
	Enqueue(ctx context.Context, item QueueItem) error
	Claim(ctx context.Context, owner string, lease time.Duration) (*QueueItem, error)
	MarkStarted(ctx context.Context, id string) error
	Renew(ctx context.Context, id, owner string, lease time.Duration) error
	Complete(ctx context.Context, id string) error
	Requeue(ctx context.Context, id, owner, reason string, backoff time.Duration) error
	Cancel(ctx context.Context, id string) error
	ReapExpired(ctx context.Context, now time.Time) ([]ExpiredJob, error)
	IsProcessing(ctx context.Context, id string) (bool, error)
	Wait(ctx context.Context) error
	Close() error
}
