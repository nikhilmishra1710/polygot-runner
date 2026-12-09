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
    ResourceLimits {
        wall_time: Duration::from_secs(30),
        ..ResourceLimits::default()
    }
}

pub fn cpu_limit(seconds: u64) -> ResourceLimits {
    ResourceLimits {
        cpu_time: Duration::from_secs(seconds),
        wall_time: Duration::from_secs(seconds + 5),
        ..default_limits()
    }
}

pub fn open_file_limit(max: u64) -> ResourceLimits {
    ResourceLimits {
        max_open_files: max,
        ..default_limits()
    }
}

pub fn file_size_limit(bytes: u64) -> ResourceLimits {
    ResourceLimits {
        max_file_size: bytes,
        ..default_limits()
    }
}

pub fn wall_time_limit(seconds: Duration) -> ResourceLimits {
    ResourceLimits {
        wall_time: seconds,
        ..default_limits()
    }
}

pub fn memory_limit(bytes: u64) -> ResourceLimits {
    ResourceLimits {
        memory_bytes: bytes,
        ..default_limits()
    }
}
