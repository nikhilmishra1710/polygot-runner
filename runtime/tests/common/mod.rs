#![allow(dead_code)]

use runtime_worker::{
    engine::ExecutionEngine,
    job::{ExecutionJob, JobId},
    model::{ExecutionReport, ExecutionRequest, Language, ResourceLimits, SourceFile},
};
use std::time::Duration;

pub fn execute_python(source: &str, limits: ResourceLimits) -> ExecutionReport {
    execute(Language::Python, "main.py", source, limits)
}

pub fn execute_cpp(source: &str, limits: ResourceLimits) -> ExecutionReport {
    execute(Language::Cpp, "main.cpp", source, limits)
}

pub fn execute(
    language: Language,
    filename: &str,
    source: &str,
    limits: ResourceLimits,
) -> ExecutionReport {
    let engine = ExecutionEngine::new();

    let request = ExecutionRequest {
        language,
        files: vec![SourceFile {
            path: filename.into(),
            contents: source.as_bytes().to_vec(),
        }],
        stdin: Vec::new(),
        limits,
    };

    engine.execute(&request).unwrap()
}

pub fn python_job(id: &str, source: &str) -> ExecutionJob {
    ExecutionJob {
        id: JobId(id.to_string()),
        request: ExecutionRequest {
            language: Language::Python,
            files: vec![SourceFile {
                path: "main.py".into(),
                contents: source.as_bytes().to_vec(),
            }],
            stdin: Vec::new(),
            limits: default_limits(),
        },
    }
}

pub fn default_limits() -> ResourceLimits {
    let mut limits = ResourceLimits::default();
    limits.wall_time = Duration::from_secs(30);
    limits
}

pub fn cpu_limit(seconds: u64) -> ResourceLimits {
    let mut limits = default_limits();
    limits.cpu_time = Duration::from_secs(seconds);
    limits.wall_time = Duration::from_secs(seconds + 5);
    limits
}

pub fn open_file_limit(max: u64) -> ResourceLimits {
    let mut limits = default_limits();
    limits.max_open_files = max;
    limits
}

pub fn file_size_limit(bytes: u64) -> ResourceLimits {
    let mut limits = default_limits();
    limits.max_file_size = bytes;
    limits
}

pub fn wall_time_limit(seconds: Duration) -> ResourceLimits {
    let mut limits = default_limits();
    limits.wall_time = seconds;
    limits
}

pub fn memory_limit(bytes: u64) -> ResourceLimits {
    let mut limits = default_limits();
    limits.memory_bytes = bytes;
    limits
}
