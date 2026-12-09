package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	pb "runtime-platform/api/gen/execution/v1"
)

type SchedulerConfig struct {
	Workers         int
	Lease           time.Duration
	RetryBackoff    time.Duration
	MaxAttempts     int
	ReaperInterval  time.Duration
	SweeperInterval time.Duration
}

func DefaultSchedulerConfig() SchedulerConfig {
	return SchedulerConfig{
		Workers:         1,
		Lease:           30 * time.Second,
		RetryBackoff:    2 * time.Second,
		MaxAttempts:     3,
		ReaperInterval:  10 * time.Second,
		SweeperInterval: 30 * time.Second,
	}
}

type Scheduler struct {
	store   ExecutionStore
	queue   ExecutionQueue
	client  pb.ExecutionServiceClient
	manager *ExecutionManager
	config  SchedulerConfig

	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

func NewScheduler(store ExecutionStore, queue ExecutionQueue, client pb.ExecutionServiceClient, manager *ExecutionManager, config SchedulerConfig) *Scheduler {
	if config.Workers <= 0 {
		config.Workers = 1
	}
	if config.MaxAttempts <= 0 {
		config.MaxAttempts = 1
	}
	if config.Lease <= 0 {
		config.Lease = 30 * time.Second
	}
	if config.RetryBackoff < 0 {
		config.RetryBackoff = 0
	}
	if config.ReaperInterval <= 0 {
		config.ReaperInterval = 10 * time.Second
	}
	if config.SweeperInterval <= 0 {
		config.SweeperInterval = 30 * time.Second
	}
	return &Scheduler{
		store:   store,
		queue:   queue,
		client:  client,
		manager: manager,
		config:  config,
	}
}

func (s *Scheduler) Start(ctx context.Context) {
	s.ctx, s.cancel = context.WithCancel(ctx)
	ownerPrefix := "scheduler-" + uuid.New().String()

	s.recover(s.ctx)

	for i := 0; i < s.config.Workers; i++ {
		owner := fmt.Sprintf("%s-%d", ownerPrefix, i)
		s.wg.Add(1)
		go s.worker(owner)
	}

	s.wg.Add(1)
	go s.reaperLoop()
	s.wg.Add(1)
	go s.sweeperLoop()

	log.Printf("scheduler:started workers=%d lease=%s max_attempts=%d", s.config.Workers, s.config.Lease, s.config.MaxAttempts)
}

func (s *Scheduler) Stop() {
	if s.cancel == nil {
		return
	}
	s.cancel()
	s.wg.Wait()
	log.Println("scheduler:stopped")
}

func (s *Scheduler) Submit(ctx context.Context, exec *Execution) error {
	return s.queue.Enqueue(ctx, QueueItem{
		ID:          exec.ID,
		UserID:      exec.UserID,
		CreatedAt:   exec.CreatedAt,
		MaxAttempts: s.config.MaxAttempts,
	})
}

func (s *Scheduler) Cancel(ctx context.Context, id string) {
	s.manager.Cancel(id)
	if err := s.queue.Cancel(ctx, id); err != nil {
		log.Printf("scheduler:cancel-queue-failed job_id=%s err=%v", id, err)
	}
	s.manager.Notify(id)
}

func (s *Scheduler) worker(owner string) {
	defer s.wg.Done()

	for {
		if s.ctx.Err() != nil {
			return
		}

		item, err := s.queue.Claim(s.ctx, owner, s.config.Lease)
		if errors.Is(err, ErrQueueEmpty) {
			if err := s.queue.Wait(s.ctx); err != nil {
				return
			}
			continue
		}
		if err != nil {
			if s.ctx.Err() != nil {
				return
			}
			log.Printf("scheduler:claim-error owner=%s err=%v", owner, err)
			select {
			case <-s.ctx.Done():
				return
			case <-time.After(time.Second):
			}
			continue
		}

		s.execute(s.ctx, item, owner)
	}
}

func (s *Scheduler) execute(parent context.Context, item *QueueItem, owner string) {
	execCtx, cancel := s.manager.Begin(parent, item.ID)
	defer cancel()
	defer s.manager.End(item.ID)

	stopRenew := make(chan struct{})
	var leaseLost atomic.Bool
	var renewWG sync.WaitGroup
	renewWG.Add(1)
	go func() {
		defer renewWG.Done()
		interval := s.config.Lease / 3
		if interval <= 0 {
			interval = time.Second
		}
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-stopRenew:
				return
			case <-execCtx.Done():
				return
			case <-ticker.C:
				if err := s.queue.Renew(execCtx, item.ID, owner, s.config.Lease); err != nil {
					log.Printf("scheduler:lease-lost job_id=%s owner=%s err=%v", item.ID, owner, err)
					leaseLost.Store(true)
					cancel()
					return
				}
			}
		}
	}()
	defer func() {
		close(stopRenew)
		renewWG.Wait()
	}()

	exec, err := s.store.GetByID(execCtx, item.ID)
	if err != nil {
		log.Printf("scheduler:get-failed job_id=%s err=%v", item.ID, err)
		if errors.Is(err, ErrNotFound) {
			finalCtx, finalCancel := s.finalContext()
			s.complete(finalCtx, item.ID)
			finalCancel()
		}
		return
	}
	if IsTerminalState(exec.State) {
		finalCtx, finalCancel := s.finalContext()
		s.complete(finalCtx, item.ID)
		finalCancel()
		s.manager.Finish(item.ID)
		return
	}

	if err := s.queue.MarkStarted(execCtx, item.ID); err != nil {
		log.Printf("scheduler:mark-started-failed job_id=%s err=%v", item.ID, err)
	}
	if err := s.store.UpdateState(execCtx, item.ID, StateRunning, nil); err != nil {
		log.Printf("scheduler:update-running-failed job_id=%s err=%v", item.ID, err)
	}

	current, fetchErr := s.store.GetByID(execCtx, item.ID)
	if fetchErr == nil && current.State == StateCancelled {
		finalCtx, finalCancel := s.finalContext()
		s.complete(finalCtx, item.ID)
		finalCancel()
		s.manager.Finish(item.ID)
		return
	}

	stream, err := s.client.Execute(execCtx, exec.Request)
	if err != nil {
		log.Printf("scheduler:grpc-start-failed job_id=%s err=%v", item.ID, err)
		s.finishFailure(item, owner, false, leaseLost.Load())
		return
	}

	started := false
	finished := false
	for {
		event, err := stream.Recv()
		if err != nil {
			if errors.Is(err, io.EOF) {
				log.Printf("scheduler:stream-eof job_id=%s", item.ID)
			} else {
				log.Printf("scheduler:stream-end job_id=%s err=%v", item.ID, err)
			}
			break
		}

		if event.Type == pb.ExecutionEvent_STARTED {
			started = true
		}
		if event.Type == pb.ExecutionEvent_FINISHED {
			finished = true
			finalCtx, finalCancel := s.finalContext()
			if err := s.store.UpdateState(finalCtx, item.ID, StateCompleted, event.FinalResult); err != nil {
				log.Printf("scheduler:update-completed-failed job_id=%s err=%v", item.ID, err)
			}
			finalCancel()
		}
		s.manager.RouteEvent(item.ID, event)
		if finished {
			break
		}
	}

	finalCtx, finalCancel := s.finalContext()
	defer finalCancel()
	if finished {
		s.complete(finalCtx, item.ID)
		s.manager.Finish(item.ID)
		return
	}

	s.finishFailureWithContext(finalCtx, item, owner, started, leaseLost.Load())
}

func (s *Scheduler) finalContext() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 10*time.Second)
}

func (s *Scheduler) finishFailure(item *QueueItem, owner string, started, leaseLost bool) {
	finalCtx, finalCancel := s.finalContext()
	defer finalCancel()
	s.finishFailureWithContext(finalCtx, item, owner, started, leaseLost)
}

func (s *Scheduler) finishFailureWithContext(finalCtx context.Context, item *QueueItem, owner string, started, leaseLost bool) {
	exec, err := s.store.GetByID(finalCtx, item.ID)
	if err != nil {
		log.Printf("scheduler:finalize-get-failed job_id=%s err=%v", item.ID, err)
		return
	}
	if IsTerminalState(exec.State) {
		s.complete(finalCtx, item.ID)
		s.manager.Finish(item.ID)
		return
	}

	if leaseLost {
		// The reaper owns this job now. Do not complete or overwrite its state.
		s.manager.Notify(item.ID)
		return
	}

	if !started && item.Attempts < item.MaxAttempts {
		if err := s.store.UpdateState(finalCtx, item.ID, StateQueued, nil); err != nil {
			log.Printf("scheduler:retry-state-failed job_id=%s err=%v", item.ID, err)
		}
		if err := s.queue.Requeue(finalCtx, item.ID, owner, "worker stream failed before STARTED", s.config.RetryBackoff); err != nil {
			log.Printf("scheduler:retry-enqueue-failed job_id=%s err=%v", item.ID, err)
			if errors.Is(err, ErrQueueLeaseLost) {
				s.manager.Notify(item.ID)
				return
			}
			s.fail(finalCtx, item.ID)
			return
		}
		log.Printf("scheduler:retry job_id=%s attempt=%d/%d", item.ID, item.Attempts, item.MaxAttempts)
		s.manager.Notify(item.ID)
		return
	}

	s.fail(finalCtx, item.ID)
}

func (s *Scheduler) fail(ctx context.Context, id string) {
	if err := s.store.UpdateState(ctx, id, StateFailed, nil); err != nil {
		log.Printf("scheduler:update-failed job_id=%s err=%v", id, err)
	}
	s.complete(ctx, id)
	s.manager.Finish(id)
}

func (s *Scheduler) complete(ctx context.Context, id string) {
	if err := s.queue.Complete(ctx, id); err != nil {
		log.Printf("scheduler:complete-failed job_id=%s err=%v", id, err)
	}
}

func (s *Scheduler) reaperLoop() {
	defer s.wg.Done()
	ticker := time.NewTicker(s.config.ReaperInterval)
	defer ticker.Stop()

	for {
		select {
		case <-s.ctx.Done():
			return
		case now := <-ticker.C:
			s.reap(s.ctx, now)
		}
	}
}

func (s *Scheduler) reap(ctx context.Context, now time.Time) {
	expired, err := s.queue.ReapExpired(ctx, now)
	if err != nil {
		log.Printf("scheduler:reap-error err=%v", err)
		return
	}

	for _, job := range expired {
		exec, err := s.store.GetByID(ctx, job.ID)
		if err != nil {
			log.Printf("scheduler:reap-get-failed job_id=%s err=%v", job.ID, err)
			s.complete(ctx, job.ID)
			continue
		}
		if IsTerminalState(exec.State) {
			s.complete(ctx, job.ID)
			s.manager.Finish(job.ID)
			continue
		}

		if exec.State == StateQueued && job.StartedAt == nil && job.Attempts < job.MaxAttempts {
			if err := s.store.UpdateState(ctx, job.ID, StateQueued, nil); err != nil {
				log.Printf("scheduler:reap-requeue-state-failed job_id=%s err=%v", job.ID, err)
			}
			if err := s.queue.Requeue(ctx, job.ID, job.Owner, "lease expired before start", 0); err != nil {
				log.Printf("scheduler:reap-requeue-failed job_id=%s err=%v", job.ID, err)
				s.fail(ctx, job.ID)
				continue
			}
			log.Printf("scheduler:reap-requeued job_id=%s attempt=%d/%d", job.ID, job.Attempts, job.MaxAttempts)
			s.manager.Notify(job.ID)
			continue
		}

		log.Printf("scheduler:reap-failed job_id=%s state=%s started=%v", job.ID, exec.State, job.StartedAt != nil)
		s.fail(ctx, job.ID)
	}
}

func (s *Scheduler) sweeperLoop() {
	defer s.wg.Done()
	ticker := time.NewTicker(s.config.SweeperInterval)
	defer ticker.Stop()

	for {
		select {
		case <-s.ctx.Done():
			return
		case <-ticker.C:
			s.sweep(s.ctx)
		}
	}
}

func (s *Scheduler) recover(ctx context.Context) {
	s.recoverQueued(ctx)
	s.recoverRunning(ctx)
}

func (s *Scheduler) recoverQueued(ctx context.Context) {
	execs, err := s.store.ListByState(ctx, StateQueued, 0)
	if err != nil {
		log.Printf("scheduler:recover-queued-list-failed err=%v", err)
		return
	}
	for _, exec := range execs {
		if err := s.Submit(ctx, exec); err != nil {
			log.Printf("scheduler:recover-enqueue-failed job_id=%s err=%v", exec.ID, err)
		}
	}
	if len(execs) > 0 {
		log.Printf("scheduler:recovered-queued count=%d", len(execs))
	}
}

func (s *Scheduler) recoverRunning(ctx context.Context) {
	execs, err := s.store.ListByState(ctx, StateRunning, 0)
	if err != nil {
		log.Printf("scheduler:recover-running-list-failed err=%v", err)
		return
	}
	for _, exec := range execs {
		processing, err := s.queue.IsProcessing(ctx, exec.ID)
		if err != nil {
			log.Printf("scheduler:recover-processing-check-failed job_id=%s err=%v", exec.ID, err)
			continue
		}
		if processing {
			continue
		}
		if err := s.store.UpdateState(ctx, exec.ID, StateFailed, nil); err != nil {
			log.Printf("scheduler:recover-running-fail-state job_id=%s err=%v", exec.ID, err)
		}
		s.manager.Finish(exec.ID)
	}
	if len(execs) > 0 {
		log.Printf("scheduler:recovered-running count=%d", len(execs))
	}
}

func (s *Scheduler) sweep(ctx context.Context) {
	s.recoverQueued(ctx)
	s.recoverRunning(ctx)
}
