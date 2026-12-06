package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"google.golang.org/grpc"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"

	pb "runtime-platform/api/gen/execution/v1"
)

// CheckFunc reports whether a dependency is ready. Returning nil means ready.
type CheckFunc func(ctx context.Context) error

// HealthHandler serves liveness and readiness probes.
type HealthHandler struct {
	checks []CheckFunc
}

func NewHealthHandler(checks ...CheckFunc) *HealthHandler {
	return &HealthHandler{checks: checks}
}

// Healthz is a liveness probe: the process is up and serving HTTP.
func (h *HealthHandler) Healthz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte("ok\n"))
}

// Readyz is a readiness probe: every dependency check must pass.
func (h *HealthHandler) Readyz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()

	failures := make([]string, 0)
	for _, check := range h.checks {
		if err := check(ctx); err != nil {
			failures = append(failures, err.Error())
		}
	}

	w.Header().Set("Content-Type", "application/json")
	if len(failures) > 0 {
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "not ready",
			"errors": failures,
		})
		return
	}
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]any{"status": "ready"})
}

// WorkerHealthCheck probes the worker via the standard gRPC health protocol
// (grpc.health.v1), checking the ExecutionService specifically.
func WorkerHealthCheck(conn *grpc.ClientConn) CheckFunc {
	client := healthpb.NewHealthClient(conn)
	service := pb.ExecutionService_ServiceDesc.ServiceName
	return func(ctx context.Context) error {
		resp, err := client.Check(ctx, &healthpb.HealthCheckRequest{Service: service})
		if err != nil {
			return fmt.Errorf("worker health check failed: %w", err)
		}
		if resp.GetStatus() != healthpb.HealthCheckResponse_SERVING {
			return fmt.Errorf("worker not serving: %s", resp.GetStatus().String())
		}
		return nil
	}
}
