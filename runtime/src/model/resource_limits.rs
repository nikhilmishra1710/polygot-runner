use std::time::Duration;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourceLimits {
    pub wall_time: Duration,
    pub cpu_time: Duration,
    pub max_open_files: u64,
    pub max_file_size: u64,
    pub memory_bytes: u64,
    pub pids_max: u32,
}

impl ResourceLimits {
    /// Clamps every field to a safe server-side range. This is defense-in-depth:
    /// the API validates limits, but direct gRPC callers must not be able to
    /// request unbounded resources.
    pub fn clamped(mut self) -> Self {
        self.wall_time = self
            .wall_time
            .clamp(Duration::from_millis(100), Duration::from_secs(300));
        self.cpu_time = self
            .cpu_time
            .clamp(Duration::from_millis(100), Duration::from_secs(300));
        self.memory_bytes = self
            .memory_bytes
            .clamp(16 * 1024 * 1024, 2 * 1024 * 1024 * 1024);
        self.pids_max = self.pids_max.clamp(1, 1024);
        self.max_file_size = self.max_file_size.clamp(1024, 256 * 1024 * 1024);
        self.max_open_files = self.max_open_files.clamp(16, 4096);
        self
    }
}

impl Default for ResourceLimits {
    fn default() -> Self {
        Self {
            wall_time: Duration::from_secs(5),
            cpu_time: Duration::from_secs(5),
            max_open_files: 64,
            max_file_size: 10 * 1024 * 1024,
            memory_bytes: 96 * 1024 * 1024,
            pids_max: 32,
        }
    }
}
