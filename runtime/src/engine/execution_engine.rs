use std::sync::{
    Arc,
    atomic::AtomicBool,
    mpsc::SyncSender,
};

use tracing::{debug, info, warn};

use crate::{
    error::WorkerError,
    language::RuntimeRegistry,
    model::{ExecutionEvent, ExecutionReport, ExecutionRequest},
    runtime::NativeProcessRunner,
    workspace::WorkspaceManager,
};

pub struct ExecutionEngine {
    workspace_manager: WorkspaceManager,
    process_runner: NativeProcessRunner,
    runtime_registry: RuntimeRegistry,
}

impl Default for ExecutionEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl ExecutionEngine {
    pub fn new() -> Self {
        Self {
            workspace_manager: WorkspaceManager::new(),
            process_runner: NativeProcessRunner::new(),
            runtime_registry: RuntimeRegistry::new(),
        }
    }

    pub fn execute(&self, request: &ExecutionRequest) -> Result<ExecutionReport, WorkerError> {
        info!(language = ?request.language, files = request.files.len(), "execution:start");
        let workspace = self.workspace_manager.create(request)?;
        debug!(path = ?workspace.path(), "workspace:ready");

        let runtime = self.runtime_registry.get(request.language);
        debug!(language = ?request.language, "runtime:selected");

        let plan = runtime.prepare(request, &workspace)?;

        if let Some(complie) = plan.compile {
            info!("compilation:start");
            let result = self.process_runner.run(complie)?;
            if !result.termination.is_success() {
                warn!(reason = ?result.termination, "compilation:failed");
                return Ok(result);
            }
            info!("compilation:completed");
        }
        info!("execution:run");
        let result = self.process_runner.run(plan.execute)?;

        Ok(result)
    }

    pub fn execute_with_events(
        &self,
        request: &ExecutionRequest,
        events: SyncSender<ExecutionEvent>,
        cancel_flag: Arc<AtomicBool>,
    ) -> Result<ExecutionReport, WorkerError> {
        info!(language = ?request.language, files = request.files.len(), "execution:start (streaming)");
        let workspace = self.workspace_manager.create(request)?;
        debug!(path = ?workspace.path(), "workspace:ready");

        let runtime = self.runtime_registry.get(request.language);
        debug!(language = ?request.language, "runtime:selected");

        let plan = runtime.prepare(request, &workspace)?;

        if let Some(complie) = plan.compile {
            info!("compilation:start");
            let result = self.process_runner.run_with_events(
                complie,
                events.clone(),
                Arc::clone(&cancel_flag),
            )?;
            if !result.termination.is_success() {
                warn!(reason = ?result.termination, "compilation:failed");
                return Ok(result);
            }
            info!("compilation:completed");
        }
        info!("execution:run");
        let result = self
            .process_runner
            .run_with_events(plan.execute, events, cancel_flag)?;
        info!("execution:completed");
        Ok(result)
    }
}
