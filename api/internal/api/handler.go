package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	pb "runtime-platform/api/gen/execution/v1"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"golang.org/x/crypto/bcrypt"
)

type streamEventView struct {
	Type        int32         `json:"type"`
	Data        []byte        `json:"data,omitempty"`
	FinalResult *pb.JobResult `json:"final_result,omitempty"`
}

func newStreamEventView(event *pb.ExecutionEvent) streamEventView {
	return streamEventView{
		Type:        int32(event.Type),
		Data:        event.Data,
		FinalResult: event.FinalResult,
	}
}

type Handler struct {
	workerClient pb.ExecutionServiceClient
	manager      *ExecutionManager
	scheduler    *Scheduler
	userStore    UserStore
	sessionStore SessionStore
	cookieSecure bool
	cookieMaxAge int
	upgrader     websocket.Upgrader
}

func NewHandler(wc pb.ExecutionServiceClient, manager *ExecutionManager, us UserStore, ss SessionStore) *Handler {
	return NewHandlerWithScheduler(wc, manager, nil, us, ss)
}

func NewHandlerWithScheduler(wc pb.ExecutionServiceClient, manager *ExecutionManager, scheduler *Scheduler, us UserStore, ss SessionStore) *Handler {
	cookieSecure := false
	if v := os.Getenv("COOKIE_SECURE"); v == "true" || v == "1" {
		cookieSecure = true
	}
	cookieMaxAge := 86400
	if v := os.Getenv("COOKIE_MAX_AGE"); v != "" {
		if parsed, err := strconv.Atoi(v); err == nil {
			cookieMaxAge = parsed
		}
	}
	allowedOrigin := os.Getenv("CORS_ORIGIN")
	if allowedOrigin == "" {
		allowedOrigin = "http://localhost:5173"
	}
	return &Handler{
		workerClient: wc,
		manager:      manager,
		scheduler:    scheduler,
		userStore:    us,
		sessionStore: ss,
		cookieSecure: cookieSecure,
		cookieMaxAge: cookieMaxAge,
		upgrader: websocket.Upgrader{
			CheckOrigin: func(r *http.Request) bool {
				return originAllowed(r, allowedOrigin)
			},
		},
	}
}

func originAllowed(r *http.Request, allowedOrigin string) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}

	return origin == allowedOrigin
}

// POST /v1/executions
func (h *Handler) CreateExecution(w http.ResponseWriter, r *http.Request) {
	user, ok := r.Context().Value(UserContextKey).(*User)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	var req pb.ExecuteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		log.Printf("execution:create:bad-request user=%s err=%v", user.ID, err)
		http.Error(w, "Invalid request JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	if err := ValidateExecutionRequest(&req); err != nil {
		log.Printf("execution:create:invalid user=%s err=%v", user.ID, err)
		http.Error(w, "Invalid request: "+err.Error(), http.StatusBadRequest)
		return
	}

	if h.scheduler != nil {
		exec, err := h.manager.CreateExecution(context.Background(), user.ID, &req)
		if err != nil {
			log.Printf("execution:create:store-error user=%s err=%v", user.ID, err)
			http.Error(w, "Failed to create execution", http.StatusInternalServerError)
			return
		}

		if err := h.scheduler.Submit(context.Background(), exec); err != nil {
			log.Printf("execution:create:enqueue-error job_id=%s user=%s err=%v", exec.ID, user.ID, err)
			h.manager.Store.UpdateState(context.Background(), exec.ID, StateFailed, nil)
			h.manager.Finish(exec.ID)
			http.Error(w, "Failed to enqueue execution", http.StatusInternalServerError)
			return
		}

		log.Printf("execution:create:queued job_id=%s user=%s language=%s files=%d", exec.ID, user.ID, req.Language, len(req.Files))
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		json.NewEncoder(w).Encode(map[string]string{"id": exec.ID})
		return
	}

	jobID, execCtx := h.manager.Start(context.Background(), user.ID, &req)
	log.Printf("execution:create:started job_id=%s user=%s language=%s files=%d", jobID, user.ID, req.Language, len(req.Files))

	go h.executeDirect(jobID, execCtx, &req)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	json.NewEncoder(w).Encode(map[string]string{"id": jobID})
}

func (h *Handler) executeDirect(jobID string, execCtx context.Context, req *pb.ExecuteRequest) {
	defer func() {
		h.manager.Finish(jobID)
		log.Printf("execution:cleanup job_id=%s", jobID)
	}()

	// The Store safely ignores this if the job was already CANCELLED.
	h.manager.Store.UpdateState(context.Background(), jobID, StateRunning, nil)

	stream, err := h.workerClient.Execute(execCtx, req)
	if err != nil {
		log.Printf("execution:grpc-error job_id=%s err=%v", jobID, err)
		h.manager.Store.UpdateState(context.Background(), jobID, StateFailed, nil)
		return
	}

	for {
		event, err := stream.Recv()
		if err != nil {
			// Context canceled or stream broken.
			log.Printf("execution:stream-end job_id=%s err=%v", jobID, err)
			h.manager.Store.UpdateState(context.Background(), jobID, StateFailed, nil)
			break
		}

		if event.Type == pb.ExecutionEvent_FINISHED {
			log.Printf("execution:finished job_id=%s", jobID)
			h.manager.Store.UpdateState(context.Background(), jobID, StateCompleted, event.FinalResult)
		}

		finished := event.Type == pb.ExecutionEvent_FINISHED
		h.manager.RouteEvent(jobID, event)
		if finished {
			break
		}
	}
}

// GET /v1/executions
func (h *Handler) ListExecutions(w http.ResponseWriter, r *http.Request) {
	user, ok := r.Context().Value(UserContextKey).(*User)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	execs, err := h.manager.Store.List(r.Context(), user.ID)
	if err != nil {
		log.Printf("execution:list:error user=%s err=%v", user.ID, err)
		http.Error(w, "Execution not found", http.StatusNotFound)
		return
	}

	views := make([]executionSummaryView, 0, len(execs))
	for _, exec := range execs {
		views = append(views, newExecutionSummaryView(exec))
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"exec": views,
	})
}

// GET /v1/executions/{id}
func (h *Handler) GetExecution(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := r.Context().Value(UserContextKey).(*User)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	exec, err := h.manager.Store.Get(r.Context(), user.ID, id)
	if err != nil {
		log.Printf("execution:get:not-found job_id=%s user=%s err=%v", id, user.ID, err)
		http.Error(w, "Execution not found", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"id":        exec.ID,
		"state":     exec.State,
		"createdAt": exec.CreatedAt,
		"language":  exec.Request.GetLanguage(),
		"request":   exec.Request,
		"result":    newExecutionResultView(exec.Result),
	})
}

// GET /v1/executions/{id}/stream (Upgrades to WebSocket)
func (h *Handler) StreamExecution(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := r.Context().Value(UserContextKey).(*User)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	exec, err := h.manager.Store.Get(r.Context(), user.ID, id)
	if err != nil || exec == nil {
		log.Printf("execution:stream:not-found job_id=%s user=%s err=%v", id, user.ID, err)
		http.Error(w, "Not found", http.StatusNotFound)
		return
	}

	conn, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("execution:stream:upgrade-failed job_id=%s err=%v", id, err)
		return
	}
	defer conn.Close()

	log.Printf("execution:stream:connected job_id=%s user=%s", id, user.ID)

	// Register this specific client connection for wakeups
	wakeup := h.manager.Subscribe(id)
	defer h.manager.Unsubscribe(id, wakeup)

	cursor := 0

	for {
		// 1. Fetch the unified timeline from the store
		events, err := h.manager.Store.GetEvents(r.Context(), id)
		if err != nil {
			conn.WriteJSON(map[string]string{"error": "Execution not found"})
			return
		}

		// 2. Play back any events we haven't sent to this client yet
		for i := cursor; i < len(events); i++ {
			if err := conn.WriteJSON(newStreamEventView(events[i])); err != nil {
				log.Printf("execution:stream:write-error job_id=%s err=%v", id, err)
				return // Client disconnected
			}
			cursor++
		}

		// 3. Check if the job is finished
		exec, err := h.manager.Store.Get(r.Context(), user.ID, id)
		if err != nil || exec == nil {
			conn.WriteJSON(map[string]string{"error": "Execution not found"})
			return
		}
		if IsTerminalState(exec.State) {
			break // Exit the loop gracefully
		}

		// 4. Block until the manager signals new data, or the client disconnects.
		// A closed channel means broker cleanup already ran; re-checking above
		// would only spin if the persisted state is not terminal yet.
		if _, ok := <-wakeup; !ok {
			log.Printf("execution:stream:broker-closed job_id=%s", id)
			break
		}
	}

	log.Printf("execution:stream:disconnected job_id=%s", id)
	conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
}

// POST /v1/executions/{id}/cancel
func (h *Handler) CancelExecution(w http.ResponseWriter, r *http.Request, id string) {
	// 1. Explicitly lock the state as CANCELLED first!
	// Our strict Store rules will now prevent the dying goroutine from changing this to FAILED.
	user := r.Context().Value(UserContextKey).(*User)

	// Fetch the execution metadata first
	exec, err := h.manager.Store.Get(r.Context(), user.ID, id)
	if err != nil || exec == nil {
		http.Error(w, "Not found", http.StatusNotFound)
		return
	}

	if exec.UserID != user.ID {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}

	if IsTerminalState(exec.State) {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	log.Printf("execution:cancel job_id=%s user=%s", id, user.ID)
	h.manager.Store.UpdateState(context.Background(), id, StateCancelled, nil)

	if h.scheduler != nil {
		h.scheduler.Cancel(context.Background(), id)
	} else {
		// Kill the Rust gRPC process.
		h.manager.Cancel(id)
		h.manager.Notify(id)
	}

	w.WriteHeader(http.StatusNoContent)
}

// POST /v1/executions/{id}/cancel
func (h *Handler) VerifyCookie(w http.ResponseWriter, r *http.Request) {
	user, ok := r.Context().Value(UserContextKey).(*User)
	if !ok {
		log.Println("No user context object")
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	w.WriteHeader(http.StatusOK)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"id": user.ID, "username": user.UserName})
}

func (h *Handler) HandleLogin(w http.ResponseWriter, r *http.Request) {

	var req struct {
		UserID   string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		log.Printf("auth:login:bad-request err=%v", err)
		http.Error(w, "Bad Request", http.StatusBadRequest)
		return
	}
	userID := req.UserID

	user, err := h.userStore.GetByUserName(r.Context(), userID)

	if err != nil {
		log.Printf("auth:login:user-not-found username=%s", userID)
		http.Error(w, "user not found", http.StatusNotFound)
		return
	}

	err = bcrypt.CompareHashAndPassword([]byte(user.HashedPassword), []byte(req.Password))
	if err != nil {
		log.Printf("auth:login:invalid-password username=%s", userID)
		http.Error(w, "invalid username or password", http.StatusUnauthorized)
		return
	}

	bytes := make([]byte, 32)
	_, err = rand.Read(bytes)
	if err != nil {
		log.Printf("auth:login:token-gen-failed err=%v", err)
		http.Error(w, "Internal Server Error", http.StatusInternalServerError)
		return
	}

	token := base64.URLEncoding.EncodeToString(bytes)
	sum := sha256.Sum256([]byte(token))
	hash := hex.EncodeToString(sum[:])

	session := Session{
		ID:                 token,
		UserID:             user.ID,
		HashedSessionToken: hash,
		CreatedAt:          time.Now().UTC(),
		ExpiresAt:          time.Now().UTC().AddDate(0, 0, 1),
	}

	if err := h.sessionStore.Create(r.Context(), &session); err != nil {
		log.Printf("auth:login:session-create-failed user=%s err=%v", user.ID, err)
		http.Error(w, "Failed to create session", http.StatusInternalServerError)
		return
	}

	cookie := http.Cookie{
		Name:     "session_token",
		Value:    token,
		Path:     "/",
		MaxAge:   h.cookieMaxAge,
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	}

	http.SetCookie(w, &cookie)

	log.Printf("auth:login:success user=%s", user.ID)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "success"})
}

func (h *Handler) HandleSignup(w http.ResponseWriter, r *http.Request) {

	var req struct {
		UserName string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		log.Printf("auth:signup:bad-request err=%v", err)
		http.Error(w, "Bad Request", http.StatusBadRequest)
		return
	}

	user, _ := h.userStore.GetByUserName(r.Context(), req.UserName)

	if user != nil {
		log.Printf("auth:signup:conflict username=%s", req.UserName)
		http.Error(w, "user already Exists", http.StatusConflict)
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		log.Printf("auth:signup:hash-failed err=%v", err)
		http.Error(w, "Internal Server Error", http.StatusInternalServerError)
		return
	}
	hashStr := string(hash)
	userStruct := User{
		ID:             uuid.New().String(),
		UserName:       req.UserName,
		HashedPassword: hashStr,
		CreatedAt:      time.Now().UTC(),
		ModifiedAt:     time.Now().UTC(),
	}

	err = h.userStore.Create(r.Context(), &userStruct)

	if err != nil {
		log.Printf("auth:signup:store-failed username=%s err=%v", req.UserName, err)
		http.Error(w, "Internal Server Error", http.StatusInternalServerError)
		return
	}

	log.Printf("auth:signup:success user=%s", userStruct.ID)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "success"})
}
