package api

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/test/bufconn"

	pb "runtime-platform/api/gen/execution/v1"
)

func TestHealthz(t *testing.T) {
	h := NewHealthHandler()
	rec := httptest.NewRecorder()
	h.Healthz(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("healthz status = %d, want 200", rec.Code)
	}
}

func TestHealthzRejectsNonGet(t *testing.T) {
	h := NewHealthHandler()
	rec := httptest.NewRecorder()
	h.Healthz(rec, httptest.NewRequest(http.MethodPost, "/healthz", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("healthz status = %d, want 405", rec.Code)
	}
}

func TestReadyzNoChecks(t *testing.T) {
	h := NewHealthHandler()
	rec := httptest.NewRecorder()
	h.Readyz(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("readyz status = %d, want 200", rec.Code)
	}
}

func TestReadyzFailingCheck(t *testing.T) {
	h := NewHealthHandler(func(context.Context) error { return errors.New("db down") })
	rec := httptest.NewRecorder()
	h.Readyz(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("readyz status = %d, want 503", rec.Code)
	}
}

func TestWorkerHealthCheck(t *testing.T) {
	conn := startHealthServer(t, pb.ExecutionService_ServiceDesc.ServiceName, healthpb.HealthCheckResponse_SERVING)
	check := WorkerHealthCheck(conn)
	if err := check(context.Background()); err != nil {
		t.Fatalf("expected worker to be ready: %v", err)
	}
}

func TestWorkerHealthCheckNotServing(t *testing.T) {
	conn := startHealthServer(t, pb.ExecutionService_ServiceDesc.ServiceName, healthpb.HealthCheckResponse_NOT_SERVING)
	check := WorkerHealthCheck(conn)
	if err := check(context.Background()); err == nil {
		t.Fatal("expected error when worker is not serving")
	}
}

func startHealthServer(t *testing.T, service string, status healthpb.HealthCheckResponse_ServingStatus) *grpc.ClientConn {
	t.Helper()

	lis := bufconn.Listen(1024 * 1024)
	srv := grpc.NewServer()
	hs := health.NewServer()
	hs.SetServingStatus(service, status)
	healthpb.RegisterHealthServer(srv, hs)
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(srv.Stop)

	conn, err := grpc.NewClient(
		"passthrough:///bufnet",
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn
}
