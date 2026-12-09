package api

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
)

const redisEnqueueScript = `
if redis.call('ZSCORE', KEYS[1], ARGV[1]) or
   redis.call('ZSCORE', KEYS[2], ARGV[1]) or
   redis.call('ZSCORE', KEYS[3], ARGV[1]) then
  return 0
end
if redis.call('EXISTS', KEYS[4]) == 0 then
  redis.call('HSET', KEYS[4], 'attempts', 0)
end
redis.call('HSET', KEYS[4],
  'user_id', ARGV[2],
  'created_at', ARGV[3],
  'max_attempts', ARGV[4],
  'score', ARGV[5],
  'owner', '',
  'last_error', '')
redis.call('HDEL', KEYS[4], 'started_at')
redis.call('ZADD', KEYS[1], ARGV[5], ARGV[1])
redis.call('LPUSH', KEYS[5], '1')
redis.call('LTRIM', KEYS[5], 0, 0)
return 1
`

const redisClaimScript = `
local prefix = ARGV[1]
local now = ARGV[2]
local deadline = ARGV[3]
local owner = ARGV[4]
local due = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', now, 'LIMIT', 0, 100)
for _, id in ipairs(due) do
  local jobKey = prefix .. ':job:' .. id
  local score = redis.call('HGET', jobKey, 'score')
  if score then
    redis.call('ZADD', KEYS[1], score, id)
  end
  redis.call('ZREM', KEYS[2], id)
end
local ids = redis.call('ZRANGE', KEYS[1], 0, 0)
if #ids == 0 then
  return {}
end
local id = ids[1]
redis.call('ZREM', KEYS[1], id)
redis.call('ZADD', KEYS[3], deadline, id)
local jobKey = prefix .. ':job:' .. id
redis.call('HINCRBY', jobKey, 'attempts', 1)
redis.call('HSET', jobKey, 'owner', owner)
local userID = redis.call('HGET', jobKey, 'user_id') or ''
local attempts = redis.call('HGET', jobKey, 'attempts') or '0'
local maxAttempts = redis.call('HGET', jobKey, 'max_attempts') or '1'
local startedAt = redis.call('HGET', jobKey, 'started_at') or ''
local createdAt = redis.call('HGET', jobKey, 'created_at') or '0'
return {id, userID, attempts, maxAttempts, startedAt, createdAt}
`

const redisMarkStartedScript = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return 0
end
redis.call('HSET', KEYS[1], 'started_at', ARGV[2])
return 1
`

const redisRenewScript = `
if redis.call('HGET', KEYS[2], 'owner') ~= ARGV[2] then
  return 0
end
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[1])
return 1
`

const redisRequeueScript = `
local owner = redis.call('HGET', KEYS[3], 'owner') or ''
if owner ~= '' and owner ~= ARGV[2] then
  return 0
end
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[1])
redis.call('HSET', KEYS[3],
  'owner', '',
  'last_error', ARGV[4],
  'available_at', ARGV[3])
return 1
`

const redisRemoveScript = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[2], ARGV[1])
redis.call('ZREM', KEYS[3], ARGV[1])
redis.call('DEL', KEYS[4])
return 1
`

const redisReapScript = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, 100)
local out = {}
local prefix = ARGV[2]
for _, id in ipairs(ids) do
  if redis.call('ZREM', KEYS[1], id) == 1 then
    local jobKey = prefix .. ':job:' .. id
    out[#out+1] = id
    out[#out+1] = redis.call('HGET', jobKey, 'user_id') or ''
    out[#out+1] = redis.call('HGET', jobKey, 'owner') or ''
    out[#out+1] = redis.call('HGET', jobKey, 'attempts') or '0'
    out[#out+1] = redis.call('HGET', jobKey, 'max_attempts') or '1'
    out[#out+1] = redis.call('HGET', jobKey, 'started_at') or ''
  end
end
return out
`

var (
	enqueueScript     = redis.NewScript(redisEnqueueScript)
	claimScript       = redis.NewScript(redisClaimScript)
	markStartedScript = redis.NewScript(redisMarkStartedScript)
	renewScript       = redis.NewScript(redisRenewScript)
	requeueScript     = redis.NewScript(redisRequeueScript)
	removeScript      = redis.NewScript(redisRemoveScript)
	reapScript        = redis.NewScript(redisReapScript)
)

type RedisQueue struct {
	client      redis.UniversalClient
	prefix      string
	maxAttempts int
}

func NewRedisQueue(client redis.UniversalClient, prefix string, maxAttempts int) *RedisQueue {
	prefix = strings.TrimSuffix(prefix, ":")
	if prefix == "" {
		prefix = "execution"
	}
	if maxAttempts <= 0 {
		maxAttempts = 3
	}
	return &RedisQueue{
		client:      client,
		prefix:      prefix,
		maxAttempts: maxAttempts,
	}
}

func (q *RedisQueue) readyKey() string      { return q.prefix + ":ready" }
func (q *RedisQueue) delayedKey() string    { return q.prefix + ":delayed" }
func (q *RedisQueue) processingKey() string { return q.prefix + ":processing" }
func (q *RedisQueue) wakeKey() string       { return q.prefix + ":wake" }
func (q *RedisQueue) jobKey(id string) string {
	return q.prefix + ":job:" + id
}

func (q *RedisQueue) Enqueue(ctx context.Context, item QueueItem) error {
	if item.CreatedAt.IsZero() {
		item.CreatedAt = time.Now()
	}
	if item.MaxAttempts <= 0 {
		item.MaxAttempts = q.maxAttempts
	}
	score := item.CreatedAt.UnixMilli()

	return enqueueScript.Run(ctx, q.client,
		[]string{q.readyKey(), q.delayedKey(), q.processingKey(), q.jobKey(item.ID), q.wakeKey()},
		item.ID,
		item.UserID,
		item.CreatedAt.UnixMilli(),
		item.MaxAttempts,
		score,
	).Err()
}

func (q *RedisQueue) Claim(ctx context.Context, owner string, lease time.Duration) (*QueueItem, error) {
	now := time.Now()
	result, err := claimScript.Run(ctx, q.client,
		[]string{q.readyKey(), q.delayedKey(), q.processingKey()},
		q.prefix,
		now.UnixMilli(),
		now.Add(lease).UnixMilli(),
		owner,
	).StringSlice()
	if err == redis.Nil {
		return nil, ErrQueueEmpty
	}
	if err != nil {
		return nil, err
	}
	if len(result) == 0 {
		return nil, ErrQueueEmpty
	}
	if len(result) != 6 {
		return nil, errMalformedQueueResult
	}

	attempts, _ := strconv.Atoi(result[2])
	maxAttempts, _ := strconv.Atoi(result[3])
	createdAtMs, _ := strconv.ParseInt(result[5], 10, 64)

	item := &QueueItem{
		ID:          result[0],
		UserID:      result[1],
		Attempts:    attempts,
		MaxAttempts: maxAttempts,
		CreatedAt:   time.UnixMilli(createdAtMs),
	}
	if result[4] != "" {
		if startedAtMs, parseErr := strconv.ParseInt(result[4], 10, 64); parseErr == nil {
			startedAt := time.UnixMilli(startedAtMs)
			item.StartedAt = &startedAt
		}
	}
	return item, nil
}

func (q *RedisQueue) MarkStarted(ctx context.Context, id string) error {
	return markStartedScript.Run(ctx, q.client,
		[]string{q.jobKey(id)},
		id,
		time.Now().UnixMilli(),
	).Err()
}

func (q *RedisQueue) Renew(ctx context.Context, id, owner string, lease time.Duration) error {
	ok, err := renewScript.Run(ctx, q.client,
		[]string{q.processingKey(), q.jobKey(id)},
		id,
		owner,
		time.Now().Add(lease).UnixMilli(),
	).Int()
	if err != nil {
		return err
	}
	if ok == 0 {
		return ErrQueueLeaseLost
	}
	return nil
}

func (q *RedisQueue) Complete(ctx context.Context, id string) error {
	return removeScript.Run(ctx, q.client,
		[]string{q.readyKey(), q.delayedKey(), q.processingKey(), q.jobKey(id)},
		id,
	).Err()
}

func (q *RedisQueue) Requeue(ctx context.Context, id, owner, reason string, backoff time.Duration) error {
	ok, err := requeueScript.Run(ctx, q.client,
		[]string{q.processingKey(), q.delayedKey(), q.jobKey(id)},
		id,
		owner,
		time.Now().Add(backoff).UnixMilli(),
		reason,
	).Int()
	if err != nil {
		return err
	}
	if ok == 0 {
		return ErrQueueLeaseLost
	}
	return nil
}

func (q *RedisQueue) Cancel(ctx context.Context, id string) error {
	return q.Complete(ctx, id)
}

func (q *RedisQueue) ReapExpired(ctx context.Context, now time.Time) ([]ExpiredJob, error) {
	values, err := reapScript.Run(ctx, q.client,
		[]string{q.processingKey()},
		now.UnixMilli(),
		q.prefix,
	).StringSlice()
	if err == redis.Nil {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if len(values)%6 != 0 {
		return nil, errMalformedQueueResult
	}

	expired := make([]ExpiredJob, 0, len(values)/6)
	for i := 0; i < len(values); i += 6 {
		attempts, _ := strconv.Atoi(values[i+3])
		maxAttempts, _ := strconv.Atoi(values[i+4])
		job := ExpiredJob{
			ID:          values[i],
			UserID:      values[i+1],
			Owner:       values[i+2],
			Attempts:    attempts,
			MaxAttempts: maxAttempts,
		}
		if values[i+5] != "" {
			if startedAtMs, parseErr := strconv.ParseInt(values[i+5], 10, 64); parseErr == nil {
				startedAt := time.UnixMilli(startedAtMs)
				job.StartedAt = &startedAt
			}
		}
		expired = append(expired, job)
	}
	return expired, nil
}

func (q *RedisQueue) IsProcessing(ctx context.Context, id string) (bool, error) {
	_, err := q.client.ZScore(ctx, q.processingKey(), id).Result()
	if err == redis.Nil {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func (q *RedisQueue) Wait(ctx context.Context) error {
	_, err := q.client.BRPop(ctx, time.Second, q.wakeKey()).Result()
	if err == redis.Nil {
		return nil
	}
	return err
}

func (q *RedisQueue) Close() error {
	return q.client.Close()
}
