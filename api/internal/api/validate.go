package api

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	pb "runtime-platform/api/gen/execution/v1"
)

// Validation limits (not security boundaries; worker enforces real limits)
const (
	maxFiles         = 32
	maxSourcePerFile = 256 * 1024  // 256 KiB
	maxTotalSource   = 1024 * 1024 // 1 MiB
	maxStdinSize     = 1024 * 1024 // 1 MiB
)

// LimitPolicy defines the accepted per-request resource-limit range.
// Ceilings are env-configurable so operators can tune capacity without a rebuild.
type LimitPolicy struct {
	WallTimeMinMs  uint64
	WallTimeMaxMs  uint64
	CPUMinMs       uint64
	CPUMaxMs       uint64
	MemoryMinBytes uint64
	MemoryMaxBytes uint64
	PidsMin        uint32
	PidsMax        uint32
	FileSizeMax    uint64
	OpenFilesMin   uint64
	OpenFilesMax   uint64
}

func envUint64(name string, def uint64) uint64 {
	if v := os.Getenv(name); v != "" {
		if parsed, err := strconv.ParseUint(v, 10, 64); err == nil {
			return parsed
		}
	}
	return def
}

// DefaultLimitPolicy reads ceilings from the environment with safe defaults.
func DefaultLimitPolicy() LimitPolicy {
	p := LimitPolicy{
		WallTimeMinMs:  100,
		WallTimeMaxMs:  envUint64("LIMITS_MAX_WALL_TIME_MS", 60_000),
		CPUMinMs:       100,
		CPUMaxMs:       envUint64("LIMITS_MAX_CPU_MS", 60_000),
		MemoryMinBytes: 16 * 1024 * 1024,
		MemoryMaxBytes: envUint64("LIMITS_MAX_MEMORY_BYTES", 512*1024*1024),
		PidsMin:        1,
		PidsMax:        uint32(envUint64("LIMITS_MAX_PIDS", 512)),
		FileSizeMax:    envUint64("LIMITS_MAX_FILE_SIZE_BYTES", 100*1024*1024),
		OpenFilesMin:   16,
		OpenFilesMax:   envUint64("LIMITS_MAX_OPEN_FILES", 1024),
	}
	// Guard against misconfiguration where a max is set below its min.
	if p.WallTimeMaxMs < p.WallTimeMinMs {
		p.WallTimeMaxMs = p.WallTimeMinMs
	}
	if p.CPUMaxMs < p.CPUMinMs {
		p.CPUMaxMs = p.CPUMinMs
	}
	if p.MemoryMaxBytes < p.MemoryMinBytes {
		p.MemoryMaxBytes = p.MemoryMinBytes
	}
	if p.PidsMax < p.PidsMin {
		p.PidsMax = p.PidsMin
	}
	if p.OpenFilesMax < p.OpenFilesMin {
		p.OpenFilesMax = p.OpenFilesMin
	}
	return p
}

// ValidateExecutionRequest validates the proto ExecuteRequest.
// Returns nil if valid, otherwise an error that will be mapped to InvalidArgument.
func ValidateExecutionRequest(req *pb.ExecuteRequest) error {
	return ValidateExecutionRequestWithPolicy(req, DefaultLimitPolicy())
}

func ValidateExecutionRequestWithPolicy(req *pb.ExecuteRequest, policy LimitPolicy) error {
	if req.GetLanguage() == "" {
		return errors.New("language is required")
	}
	switch req.GetLanguage() {
	case "python", "cpp":
	default:
		return fmt.Errorf("unsupported language: %s", req.GetLanguage())
	}
	files := req.GetFiles()
	if len(files) == 0 {
		return errors.New("at least one file is required")
	}
	if len(files) > maxFiles {
		return fmt.Errorf("too many files: %d (max %d)", len(files), maxFiles)
	}
	entryFile := ""
	switch req.GetLanguage() {
	case "python":
		entryFile = "main.py"
	case "cpp":
		entryFile = "main.cpp"
	}
	seenPaths := make(map[string]struct{}, len(files))
	hasEntry := false
	var totalSource int64
	for _, f := range files {
		if err := validateFile(f); err != nil {
			return err
		}
		if _, exists := seenPaths[f.GetPath()]; exists {
			return fmt.Errorf("duplicate file path: %q", f.GetPath())
		}
		seenPaths[f.GetPath()] = struct{}{}
		if f.GetPath() == entryFile {
			hasEntry = true
		}
		totalSource += int64(len(f.GetContents()))
		if int64(len(f.GetContents())) > maxSourcePerFile {
			return fmt.Errorf("file %q too large: %d bytes (max %d)", f.GetPath(), len(f.GetContents()), maxSourcePerFile)
		}
	}
	if !hasEntry {
		return fmt.Errorf("required entry file is missing: %s", entryFile)
	}
	if totalSource > maxTotalSource {
		return fmt.Errorf("total source too large: %d bytes (max %d)", totalSource, maxTotalSource)
	}
	if int64(len(req.GetStdin())) > maxStdinSize {
		return fmt.Errorf("stdin too large: %d bytes (max %d)", len(req.GetStdin()), maxStdinSize)
	}
	if err := validateLimits(req.GetLimits(), policy); err != nil {
		return err
	}
	return nil
}

func validateLimits(l *pb.ResourceLimits, policy LimitPolicy) error {
	if l == nil {
		return nil
	}
	if l.WallTimeMs != nil {
		if v := *l.WallTimeMs; v < policy.WallTimeMinMs || v > policy.WallTimeMaxMs {
			return fmt.Errorf("wall_time_ms out of range: %d (min %d, max %d)", v, policy.WallTimeMinMs, policy.WallTimeMaxMs)
		}
	}
	if l.CpuLimitMs != nil {
		if v := *l.CpuLimitMs; v < policy.CPUMinMs || v > policy.CPUMaxMs {
			return fmt.Errorf("cpu_limit_ms out of range: %d (min %d, max %d)", v, policy.CPUMinMs, policy.CPUMaxMs)
		}
	}
	if l.MemoryLimitBytes != nil {
		if v := *l.MemoryLimitBytes; v < policy.MemoryMinBytes || v > policy.MemoryMaxBytes {
			return fmt.Errorf("memory_limit_bytes out of range: %d (min %d, max %d)", v, policy.MemoryMinBytes, policy.MemoryMaxBytes)
		}
	}
	if l.PidsLimit != nil {
		if v := *l.PidsLimit; v < policy.PidsMin || v > policy.PidsMax {
			return fmt.Errorf("pids_limit out of range: %d (min %d, max %d)", v, policy.PidsMin, policy.PidsMax)
		}
	}
	if l.FileSizeLimitBytes != nil {
		if v := *l.FileSizeLimitBytes; v == 0 || v > policy.FileSizeMax {
			return fmt.Errorf("file_size_limit_bytes out of range: %d (max %d)", v, policy.FileSizeMax)
		}
	}
	if l.MaxOpenFiles != nil {
		if v := *l.MaxOpenFiles; v < policy.OpenFilesMin || v > policy.OpenFilesMax {
			return fmt.Errorf("max_open_files out of range: %d (min %d, max %d)", v, policy.OpenFilesMin, policy.OpenFilesMax)
		}
	}
	return nil
}

func validateFile(f *pb.SourceFile) error {
	path := f.GetPath()
	if path == "" {
		return errors.New("file path is required")
	}
	// Must be relative (not absolute)
	if filepath.IsAbs(path) {
		return fmt.Errorf("file path must be relative, got absolute path: %q", path)
	}
	// No .. components
	if strings.Contains(path, "..") {
		return fmt.Errorf("file path must not contain '..': %q", path)
	}
	// Ensure the cleaned path equals the original (no . or extra slashes)
	if cleaned := filepath.Clean(path); cleaned != path {
		// Allow turning "./foo" into "foo"? We'll be strict: require already cleaned.
		return fmt.Errorf("file path must be cleaned: got %q, cleaned %q", path, cleaned)
	}
	// Disallow empty component after splitting (e.g., "foo//bar")
	parts := strings.Split(path, "/")
	for _, p := range parts {
		if p == "" {
			return fmt.Errorf("file path contains empty component: %q", path)
		}
	}
	// Disallow NUL bytes (though Go strings won't have them unless from raw bytes)
	if strings.ContainsRune(path, 0x00) {
		return errors.New("file path must not contain NUL bytes")
	}
	// Contents can be empty? Allow empty file.
	return nil
}
