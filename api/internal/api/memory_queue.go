package api

import (
	"context"
	"sync"
	"time"
)

type memoryQueueJob struct {
	item        QueueItem
	availableAt time.Time
	owner       string
	leaseUntil  time.Time
	processing  bool
	lastError   string
}

type MemoryQueue struct {
	mu   sync.Mutex
	jobs map[string]*memoryQueueJob
	wake chan struct{}
}

func NewMemoryQueue() *MemoryQueue {
	return &MemoryQueue{
		jobs: make(map[string]*memoryQueueJob),
		wake: make(chan struct{}, 1),
	}
}

func (q *MemoryQueue) signal() {
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

func (q *MemoryQueue) Enqueue(_ context.Context, item QueueItem) error {
	q.mu.Lock()
	defer q.mu.Unlock()

	if _, exists := q.jobs[item.ID]; exists {
		return nil
	}
	if item.CreatedAt.IsZero() {
		item.CreatedAt = time.Now()
	}
	if item.MaxAttempts <= 0 {
		item.MaxAttempts = 1
	}
	q.jobs[item.ID] = &memoryQueueJob{
		item:        item,
		availableAt: time.Now(),
	}
	q.signal()
	return nil
}

func (q *MemoryQueue) Claim(_ context.Context, owner string, lease time.Duration) (*QueueItem, error) {
	q.mu.Lock()
	defer q.mu.Unlock()

	now := time.Now()
	var next *memoryQueueJob
	for _, job := range q.jobs {
		if job.processing || job.availableAt.After(now) {
			continue
		}
		if next == nil ||
			job.item.CreatedAt.Before(next.item.CreatedAt) ||
			(job.item.CreatedAt.Equal(next.item.CreatedAt) && job.item.ID < next.item.ID) {
			next = job
		}
	}
	if next == nil {
		return nil, ErrQueueEmpty
	}

	next.processing = true
	next.owner = owner
	next.leaseUntil = now.Add(lease)
	next.item.Attempts++

	claimed := next.item
	return &claimed, nil
}

func (q *MemoryQueue) MarkStarted(_ context.Context, id string) error {
	q.mu.Lock()
	defer q.mu.Unlock()

	job, exists := q.jobs[id]
	if !exists {
		return ErrQueueEmpty
	}
	now := time.Now()
	job.item.StartedAt = &now
	return nil
}

func (q *MemoryQueue) Renew(_ context.Context, id, owner string, lease time.Duration) error {
	q.mu.Lock()
	defer q.mu.Unlock()

	job, exists := q.jobs[id]
	if !exists || !job.processing || job.owner != owner {
		return ErrQueueLeaseLost
	}
	job.leaseUntil = time.Now().Add(lease)
	return nil
}

func (q *MemoryQueue) Complete(_ context.Context, id string) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	delete(q.jobs, id)
	return nil
}

func (q *MemoryQueue) Requeue(_ context.Context, id, owner, reason string, backoff time.Duration) error {
	q.mu.Lock()
	defer q.mu.Unlock()

	job, exists := q.jobs[id]
	if !exists {
		return ErrQueueEmpty
	}
	if job.processing && job.owner != owner {
		return ErrQueueLeaseLost
	}
	job.processing = false
	job.owner = ""
	job.leaseUntil = time.Time{}
	job.availableAt = time.Now().Add(backoff)
	job.lastError = reason
	q.signal()
	return nil
}

func (q *MemoryQueue) Cancel(_ context.Context, id string) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	delete(q.jobs, id)
	return nil
}

func (q *MemoryQueue) ReapExpired(_ context.Context, now time.Time) ([]ExpiredJob, error) {
	q.mu.Lock()
	defer q.mu.Unlock()

	var expired []ExpiredJob
	for _, job := range q.jobs {
		if !job.processing || job.leaseUntil.After(now) {
			continue
		}
		expired = append(expired, ExpiredJob{
			ID:          job.item.ID,
			UserID:      job.item.UserID,
			Owner:       job.owner,
			Attempts:    job.item.Attempts,
			MaxAttempts: job.item.MaxAttempts,
			StartedAt:   job.item.StartedAt,
		})
		// Keep the job ineligible until the scheduler requeues it, avoiding a
		// claim/reap race in the in-memory implementation.
		job.processing = false
		job.owner = ""
		job.leaseUntil = time.Time{}
		job.availableAt = now.Add(time.Second)
	}
	return expired, nil
}

func (q *MemoryQueue) IsProcessing(_ context.Context, id string) (bool, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	job, exists := q.jobs[id]
	return exists && job.processing, nil
}

func (q *MemoryQueue) Wait(ctx context.Context) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-q.wake:
		return nil
	case <-time.After(time.Second):
		return nil
	}
}

func (q *MemoryQueue) Close() error {
	return nil
}
