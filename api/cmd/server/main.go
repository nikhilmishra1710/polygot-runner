package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"

	"github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/postgres"
	_ "github.com/golang-migrate/migrate/v4/source/file"

	pb "runtime-platform/api/gen/execution/v1"
	"runtime-platform/api/internal/api"
)

func runDBMigration(migrationURL string, dbSource string) {
	migration, err := migrate.New(migrationURL, dbSource)
	if err != nil {
		log.Fatalf("Cannot create new migrate instance: %v", err)
	}

	if err = migration.Up(); err != nil && err != migrate.ErrNoChange {
		log.Fatalf("Failed to run migrate up: %v", err)
	}
	log.Println("Database migrated successfully")
}

func envInt(name string, def int) int {
	if v := os.Getenv(name); v != "" {
		if parsed, err := strconv.Atoi(v); err == nil {
			return parsed
		}
	}
	return def
}

func envDuration(name string, def time.Duration) time.Duration {
	if v := os.Getenv(name); v != "" {
		if parsed, err := time.ParseDuration(v); err == nil {
			return parsed
		}
	}
	return def
}

func main() {
	workerAddr := os.Getenv("WORKER_ADDR")
	if workerAddr == "" {
		workerAddr = "127.0.0.1:50051"
	}

	apiAddr := os.Getenv("API_ADDR")
	if apiAddr == "" {
		apiAddr = "0.0.0.0:8080"
	}

	log.Printf("Connecting to worker at %s...", workerAddr)

	conn, err := grpc.NewClient(workerAddr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		log.Fatalf("Failed to connect to worker: %v", err)
	}
	defer conn.Close()

	workerClient := pb.NewExecutionServiceClient(conn)
	var store api.ExecutionStore
	var userStore api.UserStore
	var sessionStore api.SessionStore
	var pool *pgxpool.Pool

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL != "" {
		log.Println("Connecting to PostgreSQL...")
		runDBMigration("file://migrations", dbURL)

		poolCfg, err := pgxpool.ParseConfig(dbURL)
		if err != nil {
			log.Fatalf("Invalid DATABASE_URL: %v", err)
		}
		poolCfg.MaxConns = int32(envInt("DB_MAX_CONNS", 10))
		poolCfg.MinConns = int32(envInt("DB_MIN_CONNS", 0))
		poolCfg.MaxConnLifetime = envDuration("DB_MAX_CONN_LIFETIME", time.Hour)
		poolCfg.MaxConnIdleTime = envDuration("DB_MAX_CONN_IDLE_TIME", 30*time.Minute)
		poolCfg.HealthCheckPeriod = envDuration("DB_HEALTH_CHECK_PERIOD", time.Minute)

		pool, err = pgxpool.NewWithConfig(context.Background(), poolCfg)
		if err != nil {
			log.Fatalf("Unable to connect to database: %v", err)
		}

		store = api.NewPostgresExecutionStore(pool)
		userStore = api.NewPostgresUserStore(pool)
		sessionStore = api.NewPostgresSessionStore(pool)
	} else {
		log.Println("Using InMemoryStore (No DATABASE_URL provided)")
		store = api.NewInMemoryStore()
		userStore = api.NewInMemoryUserStore()
		sessionStore = api.NewInMemorySessionStore()
	}

	queueWorkers := envInt("QUEUE_WORKERS", 1)
	if maxRaw := os.Getenv("WORKER_MAX_CONCURRENT"); maxRaw != "" {
		if maxConcurrent, err := strconv.Atoi(maxRaw); err == nil && maxConcurrent > 0 && queueWorkers > maxConcurrent {
			log.Fatalf("QUEUE_WORKERS (%d) must not exceed WORKER_MAX_CONCURRENT (%d)", queueWorkers, maxConcurrent)
		}
	}

	var queue api.ExecutionQueue
	var redisClient *redis.Client
	redisAddr := os.Getenv("REDIS_ADDR")
	if redisAddr != "" {
		log.Printf("Connecting to Redis queue at %s...", redisAddr)
		redisDB := envInt("REDIS_DB", 0)
		redisClient = redis.NewClient(&redis.Options{
			Addr:     redisAddr,
			Password: os.Getenv("REDIS_PASSWORD"),
			DB:       redisDB,
		})
		pingCtx, pingCancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := redisClient.Ping(pingCtx).Err(); err != nil {
			pingCancel()
			log.Fatalf("Failed to connect to Redis: %v", err)
		}
		pingCancel()
		queue = api.NewRedisQueue(redisClient, os.Getenv("REDIS_QUEUE_PREFIX"), envInt("QUEUE_MAX_ATTEMPTS", 3))
	} else {
		log.Println("Using in-memory execution queue (No REDIS_ADDR provided)")
		queue = api.NewMemoryQueue()
	}

	manager := api.NewExecutionManager(store)
	schedulerConfig := api.DefaultSchedulerConfig()
	schedulerConfig.Workers = queueWorkers
	schedulerConfig.Lease = envDuration("QUEUE_LEASE", schedulerConfig.Lease)
	schedulerConfig.RetryBackoff = envDuration("QUEUE_RETRY_BACKOFF", schedulerConfig.RetryBackoff)
	schedulerConfig.MaxAttempts = envInt("QUEUE_MAX_ATTEMPTS", schedulerConfig.MaxAttempts)
	schedulerConfig.ReaperInterval = envDuration("QUEUE_REAPER_INTERVAL", schedulerConfig.ReaperInterval)
	schedulerConfig.SweeperInterval = envDuration("QUEUE_SWEEP_INTERVAL", schedulerConfig.SweeperInterval)
	scheduler := api.NewScheduler(store, queue, workerClient, manager, schedulerConfig)

	handler := api.NewHandlerWithScheduler(workerClient, manager, scheduler, userStore, sessionStore)
	authMiddleware := api.RequireAuth(sessionStore, userStore)

	// Health/readiness probes. Readiness reflects DB (if Postgres), Redis (if
	// configured), and worker reachability.
	checks := []api.CheckFunc{api.WorkerHealthCheck(conn)}
	if pool != nil {
		checks = append(checks, func(ctx context.Context) error { return pool.Ping(ctx) })
	}
	if redisClient != nil {
		checks = append(checks, func(ctx context.Context) error {
			return redisClient.Ping(ctx).Err()
		})
	}
	health := api.NewHealthHandler(checks...)

	mux := http.NewServeMux()

	mux.HandleFunc("/healthz", health.Healthz)
	mux.HandleFunc("/readyz", health.Readyz)

	mux.Handle("/v1/verify", authMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			handler.VerifyCookie(w, r)
		} else {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		}
	})))

	mux.HandleFunc("/v1/login", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			handler.HandleLogin(w, r)
		} else {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		}
	})

	mux.HandleFunc("/v1/signup", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			handler.HandleSignup(w, r)
		} else {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		}
	})

	mux.Handle("/v1/executions", authMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			handler.CreateExecution(w, r)
		} else if r.Method == http.MethodGet {
			handler.ListExecutions(w, r)
		} else {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		}
	})))

	mux.Handle("/v1/executions/", authMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimPrefix(r.URL.Path, "/v1/executions/")
		parts := strings.Split(path, "/")
		id := parts[0]

		if id == "" {
			http.Error(w, "Not found", http.StatusNotFound)
			return
		}

		// GET /v1/executions/{id}
		if len(parts) == 1 && r.Method == http.MethodGet {
			handler.GetExecution(w, r, id)
			return
		}

		// GET (WS) /v1/executions/{id}/stream
		if len(parts) == 2 && parts[1] == "stream" && r.Method == http.MethodGet {
			handler.StreamExecution(w, r, id)
			return
		}

		// POST /v1/executions/{id}/cancel
		if len(parts) == 2 && parts[1] == "cancel" && r.Method == http.MethodPost {
			handler.CancelExecution(w, r, id)
			return
		}

		http.Error(w, "Not found", http.StatusNotFound)
	})))

	srv := &http.Server{
		Addr:              apiAddr,
		Handler:           corsMiddleware(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	scheduler.Start(ctx)

	go func() {
		log.Printf("Starting Go API Gateway on %s...", apiAddr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Server failed: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("shutdown signal received; draining...")

	shutdownTimeout := envDuration("SHUTDOWN_TIMEOUT", 10*time.Second)
	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()

	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("http shutdown error: %v", err)
	}

	scheduler.Stop()
	manager.CancelAll()
	if err := queue.Close(); err != nil {
		log.Printf("queue close error: %v", err)
	}
	conn.Close()
	if pool != nil {
		pool.Close()
	}
	log.Println("shutdown complete")
}

func corsMiddleware(next http.Handler) http.Handler {
	corsOrigin := os.Getenv("CORS_ORIGIN")
	if corsOrigin == "" {
		corsOrigin = "http://localhost:5173"
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", corsOrigin)
		w.Header().Set("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.Header().Set("Access-Control-Allow-Credentials", "true")

		if r.Method == "OPTIONS" {
			w.WriteHeader(http.StatusOK)
			return
		}
		next.ServeHTTP(w, r)
	})
}
