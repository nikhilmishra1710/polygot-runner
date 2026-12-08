// src/worker/grpc_server.rs

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use tokio::sync::Semaphore;
use tokio::sync::mpsc as tokio_mpsc;
use tokio_stream::wrappers::ReceiverStream;
use tonic::{Request, Response, Status};

// 1. Include the generated gRPC code
pub mod pb {
    tonic::include_proto!("execution.v1");
}

use pb::execution_service_server::ExecutionService;
use pb::{ExecuteRequest, ExecutionEvent, execution_event::EventType};
use tracing::{debug, info, warn};

use crate::model::TerminationReason as InternalTermination;
use pb::termination_reason::Reason as ProtoReason;
use std::time::Duration;

use crate::job::{ExecutionJob, JobId};
use crate::model::ExecutionEvent as InternalEvent;
use crate::model::{ExecutionRequest, Language, ResourceLimits, SourceFile};
use crate::worker::worker::Worker;

// 2. Define the Server Struct
pub struct GrpcWorkerServer {
    worker: Arc<Worker>,
    semaphore: Arc<Semaphore>,
}

impl GrpcWorkerServer {
    pub fn new(worker: Worker, max_concurrent: usize) -> Self {
        Self {
            worker: Arc::new(worker),
            semaphore: Arc::new(Semaphore::new(max_concurrent)),
        }
    }

    /// Returns the number of available permits (for testing/monitoring)
    pub fn available_permits(&self) -> usize {
        self.semaphore.available_permits()
    }
}

// 3. Implement the gRPC Service Trait
#[tonic::async_trait]
impl ExecutionService for GrpcWorkerServer {
    type ExecuteStream = ReceiverStream<Result<ExecutionEvent, Status>>;

    async fn execute(
        &self,
        request: Request<ExecuteRequest>,
    ) -> Result<Response<Self::ExecuteStream>, Status> {
        // Acquire semaphore permit before starting work
        // This provides backpressure when max_concurrent is reached
        let permit = self
            .semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| Status::resource_exhausted("worker at capacity"))?;

        let req = request.into_inner();

        // Convert Proto Request -> Internal Request
        let internal_req = map_proto_to_internal(req).map_err(Status::invalid_argument)?;
        let job_id = uuid::Uuid::new_v4().to_string();
        let job_id_for_log = job_id.clone();

        info!(%job_id, language = ?internal_req.language, files = internal_req.files.len(), "grpc:execute-request");

        let job = ExecutionJob {
            id: JobId(job_id.clone()),
            request: internal_req,
        };

        // Create channels for bridging Sync Rust to Async gRPC
        let (grpc_tx, grpc_rx) = tokio_mpsc::channel(128);
        let (sync_tx, sync_rx) = mpsc::sync_channel::<InternalEvent>(128);

        // We clone the worker so we can move it into the blocking thread
        let worker = Arc::clone(&self.worker);

        let cancel_flag = Arc::new(AtomicBool::new(false));
        let cancel_clone = Arc::clone(&cancel_flag);

        // 1. Asynchronously monitor the gRPC client connection
        let monitor_cancel = Arc::clone(&cancel_flag);
        let monitor_tx = grpc_tx.clone();

        // CAPTURE THE HANDLE
        let monitor_handle = tokio::spawn(async move {
            monitor_tx.closed().await;
            warn!(%job_id, "grpc:client-disconnected-cancel");
            monitor_cancel.store(true, Ordering::Relaxed);
        });

        // 2. Spawn a blocking thread to run the execution engine
        // The permit is moved into the blocking task and dropped when done,
        // releasing the semaphore slot.
        tokio::task::spawn_blocking(move || {
            let _permit = permit; // Hold permit for duration of execution
            let _ = worker.execute_with_events(job, sync_tx, cancel_clone);
            // When this function finishes, sync_tx is dropped,
            // which cleanly ends the bridging loop below.
        });

        let grpc_tx_fwd = grpc_tx.clone();
        let cancel_fwd = Arc::clone(&cancel_flag);

        // 3. Spawn an async task to forward events to the gRPC stream
        tokio::task::spawn_blocking(move || {
            // Read from the sync engine
            for event in sync_rx {
                let proto_event = match event {
                    InternalEvent::Started => ExecutionEvent {
                        r#type: EventType::Started.into(),
                        data: vec![],
                        final_result: None,
                    },
                    InternalEvent::Stdout(data) => ExecutionEvent {
                        r#type: EventType::Stdout.into(),
                        data,
                        final_result: None,
                    },
                    InternalEvent::Stderr(data) => ExecutionEvent {
                        r#type: EventType::Stderr.into(),
                        data,
                        final_result: None,
                    },
                    InternalEvent::Finished { result } => ExecutionEvent {
                        r#type: EventType::Finished.into(),
                        data: vec![],
                        final_result: Some(map_job_result_to_proto(result)),
                    },
                };

                // Send to the gRPC stream
                if grpc_tx_fwd.blocking_send(Ok(proto_event)).is_err() {
                    cancel_fwd.store(true, Ordering::SeqCst);
                    break;
                }
            }

            // THE FIX: The job is finished! Abort the monitor task so it drops its channel clone.
            // This allows the gRPC stream to gracefully close and send EOF to the Go client.
            monitor_handle.abort();
        });

        // CRITICAL: Explicitly drop the original grpc_tx so ONLY the forwarding loop
        // and monitor hold senders.
        drop(grpc_tx);

        debug!(%job_id_for_log, "grpc:streamer-returned");

        Ok(Response::new(ReceiverStream::new(grpc_rx)))
    }
}

// Helper mappings (Implement these based on your specific struct fields)
fn map_proto_to_internal(req: ExecuteRequest) -> Result<ExecutionRequest, String> {
    let language = match req.language.as_str() {
        "python" => Language::Python,
        "cpp" => Language::Cpp,
        _ => return Err("Unsupported language".to_string()),
    };

    let files = req
        .files
        .into_iter()
        .map(|f| SourceFile {
            path: f.path.into(),
            contents: f.contents,
        })
        .collect();

    Ok(ExecutionRequest {
        language,
        files,
        stdin: req.stdin,
        limits: map_limits(req.limits),
    })
}

/// Maps optional proto limits onto the internal defaults, then clamps to the
/// server-side safe range. Unset fields keep their defaults.
fn map_limits(proto: Option<pb::ResourceLimits>) -> ResourceLimits {
    let mut limits = ResourceLimits::default();
    if let Some(l) = proto {
        if let Some(v) = l.wall_time_ms {
            limits.wall_time = Duration::from_millis(v);
        }
        if let Some(v) = l.cpu_limit_ms {
            limits.cpu_time = Duration::from_millis(v);
        }
        if let Some(v) = l.memory_limit_bytes {
            limits.memory_bytes = v;
        }
        if let Some(v) = l.pids_limit {
            limits.pids_max = v;
        }
        if let Some(v) = l.file_size_limit_bytes {
            limits.max_file_size = v;
        }
        if let Some(v) = l.max_open_files {
            limits.max_open_files = v;
        }
    }
    limits.clamped()
}

// Helper to convert std::time::Duration to prost-types Duration
fn to_proto_duration(d: Duration) -> prost_types::Duration {
    prost_types::Duration {
        seconds: d.as_secs() as i64,
        nanos: d.subsec_nanos() as i32,
    }
}

fn map_job_result_to_proto(result: crate::job::JobResult) -> pb::JobResult {
    let termination_reason = match result.report.termination {
        InternalTermination::ExitCode(c) => ProtoReason::ExitCode(c),
        InternalTermination::Signal(s) => ProtoReason::Signal(s),
        InternalTermination::WallTimeout => ProtoReason::WallTimeout(true),
        InternalTermination::CpuLimit => ProtoReason::CpuLimit(true),
        InternalTermination::MemoryLimit => ProtoReason::MemoryLimit(true),
        InternalTermination::OomKilled => ProtoReason::OomKilled(true),
        InternalTermination::SeccompViolation => ProtoReason::SeccompViolation(true),
    };

    pb::JobResult {
        id: result.id.0,
        report: Some(pb::ExecutionReport {
            output: Some(pb::Output {
                stdout: result.report.output.stdout,
                stderr: result.report.output.stderr,
            }),
            termination: Some(pb::TerminationReason {
                reason: Some(termination_reason),
            }),
            metrics: Some(pb::ExecutionMetrics {
                wall_time: Some(to_proto_duration(result.report.metrics.wall_time)),
                cpu_time: Some(to_proto_duration(result.report.metrics.cpu_time)),
                max_rss_bytes: result.report.metrics.max_rss_bytes,
                peak_pids: result.report.metrics.peak_pids,
            }),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_limits_defaults_when_unset() {
        let limits = map_limits(None);
        assert_eq!(limits.wall_time, Duration::from_secs(5));
        assert_eq!(limits.cpu_time, Duration::from_secs(5));
        assert_eq!(limits.memory_bytes, 96 * 1024 * 1024);
        assert_eq!(limits.pids_max, 32);
        assert_eq!(limits.max_file_size, 10 * 1024 * 1024);
        assert_eq!(limits.max_open_files, 64);
    }

    #[test]
    fn map_limits_maps_provided_values() {
        let limits = map_limits(Some(pb::ResourceLimits {
            wall_time_ms: Some(5_000),
            cpu_limit_ms: Some(2_000),
            memory_limit_bytes: Some(128 * 1024 * 1024),
            pids_limit: Some(32),
            file_size_limit_bytes: Some(4 * 1024 * 1024),
            max_open_files: Some(256),
        }));
        assert_eq!(limits.wall_time, Duration::from_millis(5_000));
        assert_eq!(limits.cpu_time, Duration::from_millis(2_000));
        assert_eq!(limits.memory_bytes, 128 * 1024 * 1024);
        assert_eq!(limits.pids_max, 32);
        assert_eq!(limits.max_file_size, 4 * 1024 * 1024);
        assert_eq!(limits.max_open_files, 256);
    }

    #[test]
    fn map_limits_clamps_out_of_range_values() {
        let limits = map_limits(Some(pb::ResourceLimits {
            wall_time_ms: Some(0),
            cpu_limit_ms: Some(u64::MAX),
            memory_limit_bytes: Some(u64::MAX),
            pids_limit: Some(0),
            file_size_limit_bytes: Some(0),
            max_open_files: Some(0),
        }));
        assert_eq!(limits.wall_time, Duration::from_millis(100));
        assert_eq!(limits.cpu_time, Duration::from_secs(300));
        assert_eq!(limits.memory_bytes, 2 * 1024 * 1024 * 1024);
        assert_eq!(limits.pids_max, 1);
        assert_eq!(limits.max_file_size, 1024);
        assert_eq!(limits.max_open_files, 16);
    }

    #[test]
    fn map_proto_to_internal_carries_limits() {
        let req = ExecuteRequest {
            language: "python".to_string(),
            files: vec![pb::SourceFile {
                path: "main.py".to_string(),
                contents: b"print(1)".to_vec(),
            }],
            stdin: Vec::new(),
            limits: Some(pb::ResourceLimits {
                wall_time_ms: Some(1_500),
                ..Default::default()
            }),
        };
        let internal = map_proto_to_internal(req).expect("valid request");
        assert_eq!(internal.limits.wall_time, Duration::from_millis(1_500));
    }
}
