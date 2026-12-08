// src/bin/workerd.rs

use std::net::SocketAddr;
use tonic::transport::Server;
use tracing::{Level, info};
use tracing_subscriber::FmtSubscriber;

use runtime_worker::worker::grpc_server::{
    GrpcWorkerServer, pb::execution_service_server::ExecutionServiceServer,
};
use runtime_worker::worker::worker::Worker;

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install SIGTERM handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }

    info!("shutdown signal received; draining in-flight executions");
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Setup logging - write to stderr so child process stdout is clean for user output
    let subscriber = FmtSubscriber::builder()
        .with_max_level(Level::INFO)
        .with_writer(std::io::stderr)
        .finish();
    tracing::subscriber::set_global_default(subscriber).expect("setting default subscriber failed");

    // Configure the gRPC address (0.0.0.0 allows external connections for scaling)
    let addr: SocketAddr = "0.0.0.0:50051".parse()?;

    // Read max concurrent executions from env (default: number of CPUs)
    let max_concurrent = std::env::var("WORKER_MAX_CONCURRENT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or_else(num_cpus::get);

    info!(
        "Starting Worker gRPC Server on {} (max_concurrent={})",
        addr, max_concurrent
    );

    let worker = Worker::new(); // Ensure your Worker struct implements Clone
    let grpc_server = GrpcWorkerServer::new(worker, max_concurrent);

    // Standard gRPC health checking (grpc.health.v1).
    let (mut health_reporter, health_service) = tonic_health::server::health_reporter();
    health_reporter
        .set_serving::<ExecutionServiceServer<GrpcWorkerServer>>()
        .await;

    Server::builder()
        .add_service(health_service)
        .add_service(ExecutionServiceServer::new(grpc_server))
        .serve_with_shutdown(addr, shutdown_signal())
        .await?;

    Ok(())
}
