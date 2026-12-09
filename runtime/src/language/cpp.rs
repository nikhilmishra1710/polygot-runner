use tracing::{debug, info};

use std::path::PathBuf;

use crate::{
    error::WorkerError,
    model::{ExecutionPlan, ExecutionRequest},
    runtime::RuntimeCommand,
    seccomp::SeccompProfile,
    toolchain::Executable,
    workspace::Workspace,
};

use super::LanguageRuntime;

pub struct CppRuntime {
    compiler: Executable,
}

impl LanguageRuntime for CppRuntime {
    fn new(compiler: &Executable) -> Self {
        Self {
            compiler: compiler.clone(),
        }
    }

    fn prepare(
        &self,
        request: &ExecutionRequest,
        workspace: &Workspace,
    ) -> Result<ExecutionPlan, WorkerError> {
        debug!(compiler = ?self.compiler.path, "cpp:prepare (compile + execute)");
        let sources: Vec<String> = request
            .files
            .iter()
            .filter(|file| {
                file.path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("cpp"))
            })
            .map(|file| file.path.to_string_lossy().into_owned())
            .collect();
        info!(count = request.files.len(), ?request.files, "Original C++ sources");
        info!(count = sources.len(), ?sources, "filtered C++ sources");
        Ok(ExecutionPlan {
            compile: Some(RuntimeCommand {
                executable: self.compiler.clone(),
                args: sources,
                working_directory: workspace.path().to_path_buf(),
                stdin: Vec::new(),
                limits: request.limits.clone(),
                seccomp_profile: SeccompProfile::Compile,
            }),
            execute: RuntimeCommand {
                executable: Executable {
                    path: PathBuf::from("./a.out"),
                },
                args: vec![],
                working_directory: workspace.path().to_path_buf(),
                stdin: request.stdin.clone(),
                limits: request.limits.clone(),
                seccomp_profile: SeccompProfile::Execute,
            },
        })
    }
}
