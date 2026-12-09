package api

import (
	"context"
	"encoding/json"
	"log"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/encoding/protojson"
	pb "runtime-platform/api/gen/execution/v1"
)

// marshalJobResult serializes a JobResult with protojson so oneof fields
// (TerminationReason) and nested metrics survive a storage round-trip.
// encoding/json cannot unmarshal a protobuf oneof and would silently drop
// termination + metrics, yielding zeroed exit codes/durations when read back.
func marshalJobResult(result *pb.JobResult) []byte {
	if result == nil {
		return nil
	}
	data, err := protojson.Marshal(result)
	if err != nil {
		return nil
	}
	return data
}

// unmarshalJobResult prefers protojson and falls back to legacy encoding/json
// output written before this change, so previously stored rows still load.
func unmarshalJobResult(data []byte) *pb.JobResult {
	if len(data) == 0 {
		return nil
	}
	result := &pb.JobResult{}
	if err := protojson.Unmarshal(data, result); err == nil {
		return result
	}
	legacy := &pb.JobResult{}
	_ = json.Unmarshal(data, legacy)
	return legacy
}

// ---------------------------------------------------------
// UserStore Implementation
// ---------------------------------------------------------

type PostgresUserStore struct {
	db *pgxpool.Pool
}

func NewPostgresUserStore(db *pgxpool.Pool) *PostgresUserStore {
	return &PostgresUserStore{db: db}
}

func (s *PostgresUserStore) Create(ctx context.Context, user *User) error {
	query := `INSERT INTO users (id, username, hashed_password, created_at, modified_at) 
	          VALUES ($1, $2, $3, $4, $5)`
	_, err := s.db.Exec(ctx, query, user.ID, user.UserName, user.HashedPassword, user.CreatedAt, user.ModifiedAt)
	if err != nil {
		log.Printf("store:postgres:user-create:failed user=%s err=%v", user.ID, err)
	}
	return err
}

func (s *PostgresUserStore) GetById(ctx context.Context, id string) (*User, error) {
	var user User
	query := `SELECT id, username, hashed_password, created_at, modified_at FROM users WHERE id = $1`
	err := s.db.QueryRow(ctx, query, id).Scan(&user.ID, &user.UserName, &user.HashedPassword, &user.CreatedAt, &user.ModifiedAt)
	if err == pgx.ErrNoRows {
		return nil, ErrUserNotFound
	}
	return &user, err
}

func (s *PostgresUserStore) GetByUserName(ctx context.Context, userName string) (*User, error) {
	var user User
	query := `SELECT id, username, hashed_password, created_at, modified_at FROM users WHERE username = $1`
	err := s.db.QueryRow(ctx, query, userName).Scan(&user.ID, &user.UserName, &user.HashedPassword, &user.CreatedAt, &user.ModifiedAt)
	if err == pgx.ErrNoRows {
		return nil, ErrUserNotFound
	}
	return &user, err
}

// ---------------------------------------------------------
// SessionStore Implementation
// ---------------------------------------------------------

type PostgresSessionStore struct {
	db *pgxpool.Pool
}

func NewPostgresSessionStore(db *pgxpool.Pool) *PostgresSessionStore {
	return &PostgresSessionStore{db: db}
}

func (s *PostgresSessionStore) Create(ctx context.Context, session *Session) error {
	query := `INSERT INTO sessions (hashed_session_token, id, user_id, created_at, expires_at) 
	          VALUES ($1, $2, $3, $4, $5)`
	_, err := s.db.Exec(ctx, query, session.HashedSessionToken, session.ID, session.UserID, session.CreatedAt, session.ExpiresAt)
	return err
}

func (s *PostgresSessionStore) Get(ctx context.Context, hashedSessionToken string) (*Session, error) {
	var session Session
	query := `SELECT hashed_session_token, id, user_id, created_at, expires_at FROM sessions WHERE hashed_session_token = $1`
	err := s.db.QueryRow(ctx, query, hashedSessionToken).Scan(&session.HashedSessionToken, &session.ID, &session.UserID, &session.CreatedAt, &session.ExpiresAt)
	if err == pgx.ErrNoRows {
		return nil, ErrSessionNotFound
	}
	return &session, err
}

func (s *PostgresSessionStore) Delete(ctx context.Context, hashedSessionToken string) error {
	_, err := s.db.Exec(ctx, `DELETE FROM sessions WHERE hashed_session_token = $1`, hashedSessionToken)
	return err
}

// ---------------------------------------------------------
// ExecutionStore Implementation
// ---------------------------------------------------------

type PostgresExecutionStore struct {
	db *pgxpool.Pool
}

func NewPostgresExecutionStore(db *pgxpool.Pool) *PostgresExecutionStore {
	return &PostgresExecutionStore{db: db}
}

func (s *PostgresExecutionStore) Create(ctx context.Context, exec *Execution) error {
	reqBytes, _ := json.Marshal(exec.Request)
	query := `INSERT INTO executions (id, user_id, state, request, created_at) VALUES ($1, $2, $3, $4, $5)`
	_, err := s.db.Exec(ctx, query, exec.ID, exec.UserID, string(exec.State), reqBytes, exec.CreatedAt)
	if err != nil {
		log.Printf("store:postgres:exec-create:failed job_id=%s err=%v", exec.ID, err)
	}
	return err
}

func (s *PostgresExecutionStore) Get(ctx context.Context, userID string, id string) (*Execution, error) {
	var exec Execution
	var state string
	var reqBytes, resBytes []byte

	query := `SELECT id, user_id, state, request, result, created_at FROM executions WHERE id = $1 AND user_id = $2`
	err := s.db.QueryRow(ctx, query, id, userID).Scan(&exec.ID, &exec.UserID, &state, &reqBytes, &resBytes, &exec.CreatedAt)
	if err == pgx.ErrNoRows {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}

	exec.State = JobState(state)
	if len(reqBytes) > 0 {
		json.Unmarshal(reqBytes, &exec.Request)
	}
	exec.Result = unmarshalJobResult(resBytes)
	return &exec, nil
}

func (s *PostgresExecutionStore) GetByID(ctx context.Context, id string) (*Execution, error) {
	var exec Execution
	var state string
	var reqBytes, resBytes []byte

	query := `SELECT id, user_id, state, request, result, created_at FROM executions WHERE id = $1`
	err := s.db.QueryRow(ctx, query, id).Scan(&exec.ID, &exec.UserID, &state, &reqBytes, &resBytes, &exec.CreatedAt)
	if err == pgx.ErrNoRows {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}

	exec.State = JobState(state)
	if len(reqBytes) > 0 {
		json.Unmarshal(reqBytes, &exec.Request)
	}
	exec.Result = unmarshalJobResult(resBytes)
	return &exec, nil
}

func (s *PostgresExecutionStore) UpdateState(ctx context.Context, id string, state JobState, result *pb.JobResult) error {
	resBytes := marshalJobResult(result)

	query := `
		UPDATE executions 
		SET state = $1, result = COALESCE($2, result)
		WHERE id = $3 
		AND state NOT IN ('COMPLETED', 'FAILED', 'CANCELLED')`

	res, err := s.db.Exec(ctx, query, string(state), resBytes, id)
	if err != nil {
		log.Printf("store:postgres:update-state:error job_id=%s state=%s err=%v", id, state, err)
		return err
	}
	if res.RowsAffected() == 0 {
		// No rows updated - either not found or already terminal
		var curState string
		s.db.QueryRow(ctx, `SELECT state FROM executions WHERE id = $1`, id).Scan(&curState)
		if curState != "" {
			log.Printf("store:postgres:update-state:blocked job_id=%s current=%s requested=%s", id, curState, state)
		}
	}
	return nil
}

func (s *PostgresExecutionStore) AppendEvent(ctx context.Context, id string, event *pb.ExecutionEvent) error {
	finalResBytes := marshalJobResult(event.FinalResult)

	query := `INSERT INTO execution_events (execution_id, event_type, data, final_result) VALUES ($1, $2, $3, $4)`
	_, err := s.db.Exec(ctx, query, id, int32(event.Type), event.Data, finalResBytes)
	return err
}

func (s *PostgresExecutionStore) GetEvents(ctx context.Context, id string) ([]*pb.ExecutionEvent, error) {
	query := `SELECT event_type, data, final_result FROM execution_events WHERE execution_id = $1 ORDER BY id ASC`
	rows, err := s.db.Query(ctx, query, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var events []*pb.ExecutionEvent
	for rows.Next() {
		var evType int32
		var data, finalResBytes []byte
		if err := rows.Scan(&evType, &data, &finalResBytes); err != nil {
			return nil, err
		}

		event := &pb.ExecutionEvent{
			Type: pb.ExecutionEvent_EventType(evType),
			Data: data,
		}
		event.FinalResult = unmarshalJobResult(finalResBytes)
		events = append(events, event)
	}
	return events, nil
}

func (s *PostgresExecutionStore) ListByState(ctx context.Context, state JobState, limit int) ([]*Execution, error) {
	query := `SELECT id, user_id, state, request, result, created_at
	          FROM executions
	          WHERE state = $1
	          ORDER BY created_at ASC`
	args := []interface{}{string(state)}
	if limit > 0 {
		query += ` LIMIT $2`
		args = append(args, limit)
	}
	rows, err := s.db.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var executions []*Execution
	for rows.Next() {
		var exec Execution
		var currentState string
		var reqBytes, resBytes []byte
		if err := rows.Scan(&exec.ID, &exec.UserID, &currentState, &reqBytes, &resBytes, &exec.CreatedAt); err != nil {
			return nil, err
		}
		exec.State = JobState(currentState)
		if len(reqBytes) > 0 {
			json.Unmarshal(reqBytes, &exec.Request)
		}
		exec.Result = unmarshalJobResult(resBytes)
		executions = append(executions, &exec)
	}
	return executions, rows.Err()
}

func (s *PostgresExecutionStore) List(ctx context.Context, userID string) ([]*Execution, error) {
	query := `SELECT id, user_id, state, request, result, created_at FROM executions WHERE user_id = $1 ORDER BY created_at DESC`
	rows, err := s.db.Query(ctx, query, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var executions []*Execution
	for rows.Next() {
		var exec Execution
		var state string
		var reqBytes, resBytes []byte
		if err := rows.Scan(&exec.ID, &exec.UserID, &state, &reqBytes, &resBytes, &exec.CreatedAt); err != nil {
			return nil, err
		}
		exec.State = JobState(state)
		if len(reqBytes) > 0 {
			json.Unmarshal(reqBytes, &exec.Request)
		}
		exec.Result = unmarshalJobResult(resBytes)
		executions = append(executions, &exec)
	}
	return executions, nil
}
