package api

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestMemoryQueueClaimsFIFO(t *testing.T) {
	q := NewMemoryQueue()
	ctx := context.Background()
	base := time.Now()

	for _, id := range []string{"second", "first", "third"} {
		created := base
		switch id {
		case "first":
			created = base.Add(-2 * time.Second)
		case "second":
			created = base.Add(-time.Second)
		}
		if err := q.Enqueue(ctx, QueueItem{ID: id, UserID: "u", CreatedAt: created, MaxAttempts: 3}); err != nil {
			t.Fatalf("enqueue %s: %v", id, err)
		}
	}

	for _, want := range []string{"first", "second", "third"} {
		item, err := q.Claim(ctx, "owner", time.Minute)
		if err != nil {
			t.Fatalf("claim: %v", err)
		}
		if item.ID != want {
			t.Fatalf("claim order = %s, want %s", item.ID, want)
		}
		if item.Attempts != 1 {
			t.Fatalf("attempts = %d, want 1", item.Attempts)
		}
		if err := q.Complete(ctx, item.ID); err != nil {
			t.Fatalf("complete: %v", err)
		}
	}

	if _, err := q.Claim(ctx, "owner", time.Minute); !errors.Is(err, ErrQueueEmpty) {
		t.Fatalf("claim empty = %v, want ErrQueueEmpty", err)
	}
}

func TestMemoryQueueEnqueueIsIdempotent(t *testing.T) {
	q := NewMemoryQueue()
	ctx := context.Background()
	item := QueueItem{ID: "job", UserID: "u", CreatedAt: time.Now(), MaxAttempts: 3}

	if err := q.Enqueue(ctx, item); err != nil {
		t.Fatalf("first enqueue: %v", err)
	}
	if err := q.Enqueue(ctx, item); err != nil {
		t.Fatalf("second enqueue: %v", err)
	}

	if _, err := q.Claim(ctx, "owner", time.Minute); err != nil {
		t.Fatalf("claim: %v", err)
	}
	if _, err := q.Claim(ctx, "owner", time.Minute); !errors.Is(err, ErrQueueEmpty) {
		t.Fatalf("duplicate claim = %v, want ErrQueueEmpty", err)
	}
}

func TestMemoryQueueReapsExpiredLease(t *testing.T) {
	q := NewMemoryQueue()
	ctx := context.Background()
	if err := q.Enqueue(ctx, QueueItem{ID: "job", UserID: "u", CreatedAt: time.Now(), MaxAttempts: 3}); err != nil {
		t.Fatalf("enqueue: %v", err)
	}

	item, err := q.Claim(ctx, "owner-a", time.Millisecond)
	if err != nil {
		t.Fatalf("claim: %v", err)
	}
	if item.ID != "job" {
		t.Fatalf("claimed %s", item.ID)
	}
	if err := q.MarkStarted(ctx, item.ID); err != nil {
		t.Fatalf("mark started: %v", err)
	}

	time.Sleep(5 * time.Millisecond)
	expired, err := q.ReapExpired(ctx, time.Now())
	if err != nil {
		t.Fatalf("reap: %v", err)
	}
	if len(expired) != 1 || expired[0].ID != "job" || expired[0].Owner != "owner-a" {
		t.Fatalf("expired = %+v", expired)
	}

	if err := q.Requeue(ctx, item.ID, "owner-a", "lease expired", 0); err != nil {
		t.Fatalf("requeue: %v", err)
	}
	if err := q.Renew(ctx, item.ID, "owner-a", time.Minute); !errors.Is(err, ErrQueueLeaseLost) {
		t.Fatalf("renew old lease = %v, want ErrQueueLeaseLost", err)
	}

	reclaimed, err := q.Claim(ctx, "owner-b", time.Minute)
	if err != nil {
		t.Fatalf("reclaim: %v", err)
	}
	if reclaimed.ID != "job" || reclaimed.Attempts != 2 {
		t.Fatalf("reclaimed = %+v", reclaimed)
	}
}

func TestMemoryQueueCancelRemovesQueuedJob(t *testing.T) {
	q := NewMemoryQueue()
	ctx := context.Background()
	if err := q.Enqueue(ctx, QueueItem{ID: "job", UserID: "u", CreatedAt: time.Now(), MaxAttempts: 3}); err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	if err := q.Cancel(ctx, "job"); err != nil {
		t.Fatalf("cancel: %v", err)
	}
	if _, err := q.Claim(ctx, "owner", time.Minute); !errors.Is(err, ErrQueueEmpty) {
		t.Fatalf("claim after cancel = %v, want ErrQueueEmpty", err)
	}
}
