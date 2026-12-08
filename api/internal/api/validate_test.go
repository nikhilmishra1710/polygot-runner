package api

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	pb "runtime-platform/api/gen/execution/v1"
)

var testLimitPolicy = LimitPolicy{
	WallTimeMinMs:  100,
	WallTimeMaxMs:  60_000,
	CPUMinMs:       100,
	CPUMaxMs:       60_000,
	MemoryMinBytes: 16 << 20,
	MemoryMaxBytes: 512 << 20,
	PidsMin:        1,
	PidsMax:        512,
	FileSizeMax:    100 << 20,
	OpenFilesMin:   16,
	OpenFilesMax:   1024,
}

func u64ptr(v uint64) *uint64 { return &v }
func u32ptr(v uint32) *uint32 { return &v }

func baseRequest() *pb.ExecuteRequest {
	return &pb.ExecuteRequest{
		Language: "python",
		Files:    []*pb.SourceFile{{Path: "main.py", Contents: []byte("print(1)")}},
	}
}

func TestValidateRequiresEntryFile(t *testing.T) {
	cases := []struct {
		name     string
		language string
		paths    []string
		want     string
	}{
		{
			name:     "python missing main",
			language: "python",
			paths:    []string{"helper.py"},
			want:     "main.py",
		},
		{
			name:     "cpp missing main",
			language: "cpp",
			paths:    []string{"helper.cpp", "helper.h"},
			want:     "main.cpp",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := &pb.ExecuteRequest{Language: tc.language}
			for _, path := range tc.paths {
				req.Files = append(req.Files, &pb.SourceFile{Path: path, Contents: []byte("x")})
			}
			err := ValidateExecutionRequestWithPolicy(req, testLimitPolicy)
			if err == nil || !strings.Contains(err.Error(), "required entry file") || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected missing entry error for %s, got %v", tc.want, err)
			}
		})
	}
}

func TestValidateRejectsDuplicatePaths(t *testing.T) {
	req := &pb.ExecuteRequest{
		Language: "python",
		Files: []*pb.SourceFile{
			{Path: "main.py", Contents: []byte("print(1)")},
			{Path: "main.py", Contents: []byte("print(2)")},
		},
	}
	err := ValidateExecutionRequestWithPolicy(req, testLimitPolicy)
	if err == nil || !strings.Contains(err.Error(), "duplicate file path") {
		t.Fatalf("expected duplicate path error, got %v", err)
	}
}

func TestValidateMultiFileRequest(t *testing.T) {
	req := &pb.ExecuteRequest{
		Language: "cpp",
		Files: []*pb.SourceFile{
			{Path: "main.cpp", Contents: []byte("int main() { return 0; }")},
			{Path: "helper.cpp", Contents: []byte("int helper() { return 1; }")},
			{Path: "helper.h", Contents: []byte("int helper();")},
		},
	}
	if err := ValidateExecutionRequestWithPolicy(req, testLimitPolicy); err != nil {
		t.Fatalf("valid multi-file request rejected: %v", err)
	}
}

func TestValidateStdinSize(t *testing.T) {
	cases := []struct {
		name    string
		size    int
		wantErr bool
	}{
		{name: "empty", size: 0},
		{name: "at limit", size: maxStdinSize},
		{name: "over limit", size: maxStdinSize + 1, wantErr: true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := baseRequest()
			req.Stdin = make([]byte, tc.size)
			err := ValidateExecutionRequestWithPolicy(req, testLimitPolicy)
			if tc.wantErr {
				if err == nil || !strings.Contains(err.Error(), "stdin too large") {
					t.Fatalf("expected stdin size error, got %v", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("valid stdin size rejected: %v", err)
			}
		})
	}
}

func TestExecuteRequestJSONDecodesStdin(t *testing.T) {
	contents := "print(1)"
	stdin := "héllo 世界\n"
	payload := fmt.Sprintf(
		`{"language":"python","files":[{"path":"main.py","contents":%q}],"stdin":%q}`,
		base64.StdEncoding.EncodeToString([]byte(contents)),
		base64.StdEncoding.EncodeToString([]byte(stdin)),
	)

	var req pb.ExecuteRequest
	if err := json.Unmarshal([]byte(payload), &req); err != nil {
		t.Fatalf("decode request: %v", err)
	}
	if got := string(req.GetFiles()[0].GetContents()); got != contents {
		t.Fatalf("contents = %q, want %q", got, contents)
	}
	if got := string(req.GetStdin()); got != stdin {
		t.Fatalf("stdin = %q, want %q", got, stdin)
	}
}

func TestValidateLimitsNilIsValid(t *testing.T) {
	req := baseRequest()
	if err := ValidateExecutionRequestWithPolicy(req, testLimitPolicy); err != nil {
		t.Fatalf("nil limits should be valid: %v", err)
	}
}

func TestValidateLimitsValid(t *testing.T) {
	req := baseRequest()
	req.Limits = &pb.ResourceLimits{
		WallTimeMs:         u64ptr(5_000),
		CpuLimitMs:         u64ptr(2_000),
		MemoryLimitBytes:   u64ptr(128 << 20),
		PidsLimit:          u32ptr(64),
		FileSizeLimitBytes: u64ptr(10 << 20),
		MaxOpenFiles:       u64ptr(256),
	}
	if err := ValidateExecutionRequestWithPolicy(req, testLimitPolicy); err != nil {
		t.Fatalf("valid limits rejected: %v", err)
	}
}

func TestValidateLimitsOutOfRange(t *testing.T) {
	cases := []struct {
		name string
		set  func(*pb.ResourceLimits)
		want string
	}{
		{"wall too low", func(l *pb.ResourceLimits) { l.WallTimeMs = u64ptr(1) }, "wall_time_ms"},
		{"wall too high", func(l *pb.ResourceLimits) { l.WallTimeMs = u64ptr(60_001) }, "wall_time_ms"},
		{"cpu too high", func(l *pb.ResourceLimits) { l.CpuLimitMs = u64ptr(60_001) }, "cpu_limit_ms"},
		{"memory too small", func(l *pb.ResourceLimits) { l.MemoryLimitBytes = u64ptr(1024) }, "memory_limit_bytes"},
		{"memory too large", func(l *pb.ResourceLimits) { l.MemoryLimitBytes = u64ptr(513 << 20) }, "memory_limit_bytes"},
		{"pids zero", func(l *pb.ResourceLimits) { l.PidsLimit = u32ptr(0) }, "pids_limit"},
		{"pids too large", func(l *pb.ResourceLimits) { l.PidsLimit = u32ptr(513) }, "pids_limit"},
		{"file size zero", func(l *pb.ResourceLimits) { l.FileSizeLimitBytes = u64ptr(0) }, "file_size_limit_bytes"},
		{"file size too large", func(l *pb.ResourceLimits) { l.FileSizeLimitBytes = u64ptr(101 << 20) }, "file_size_limit_bytes"},
		{"open files too low", func(l *pb.ResourceLimits) { l.MaxOpenFiles = u64ptr(1) }, "max_open_files"},
		{"open files too high", func(l *pb.ResourceLimits) { l.MaxOpenFiles = u64ptr(1025) }, "max_open_files"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := baseRequest()
			req.Limits = &pb.ResourceLimits{}
			tc.set(req.Limits)
			err := ValidateExecutionRequestWithPolicy(req, testLimitPolicy)
			if err == nil {
				t.Fatalf("expected error containing %q, got nil", tc.want)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected error containing %q, got %q", tc.want, err.Error())
			}
		})
	}
}

func TestDefaultLimitPolicyEnvOverride(t *testing.T) {
	t.Setenv("LIMITS_MAX_MEMORY_BYTES", "1073741824")
	policy := DefaultLimitPolicy()
	if policy.MemoryMaxBytes != 1<<30 {
		t.Fatalf("MemoryMaxBytes = %d, want %d", policy.MemoryMaxBytes, uint64(1<<30))
	}
}
