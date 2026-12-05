# Language Runtime Guide

This document explains how to add a new programming language to the execution platform.

---

## Overview

The execution engine is language-agnostic. Each language implements the `LanguageRuntime` trait, which prepares an `ExecutionPlan` (optional compilation step + required execution step). Both steps run inside the same sandbox.

---

## 1. Implement `LanguageRuntime`

**File:** `runtime/src/language/runtime.rs`

```rust
pub trait LanguageRuntime: Send + Sync {
    fn new(tool: &Executable) -> Self
    where
        Self: Sized;
    fn prepare(
        &self,
        request: &ExecutionRequest,
        workspace: &Workspace,
    ) -> Result<ExecutionPlan, WorkerError>;
}
```

- `new(tool)` — receives the compiler/interpreter path from `ToolchainRegistry`
- `prepare(...)` — returns an `ExecutionPlan` describing how to compile and/or execute

---

## 2. Define `ExecutionPlan`

**File:** `runtime/src/model/execution_plan.rs`

```rust
pub struct ExecutionPlan {
    pub compile: Option<RuntimeCommand>,  // None for interpreted languages
    pub execute: RuntimeCommand,          // Always required
}
```

**`RuntimeCommand`** (`runtime/src/model/execution_plan.rs`):

```rust
pub struct RuntimeCommand {
    pub executable: Executable,           // Path to binary
    pub args: Vec<String>,                // Command-line arguments
    pub working_directory: PathBuf,       // Workspace root
    pub stdin: Vec<u8>,                   // Stdin bytes
    pub limits: ResourceLimits,           // Resource limits (per-request)
}
```

---

## 3. Register the Runtime

**File:** `runtime/src/language/registry.rs`

```rust
impl RuntimeRegistry {
    pub fn new() -> Self {
        let tools = ToolchainRegistry::from_environment().unwrap();

        let python = PythonRuntime::new(tools.tool(Tool::Python));
        let cpp = CppRuntime::new(tools.tool(Tool::CppCompiler));
        // ADD YOUR RUNTIME HERE:
        let rust = RustRuntime::new(tools.tool(Tool::RustCompiler));

        Self { python, cpp, rust }
    }

    pub fn get(&self, language: Language) -> &dyn LanguageRuntime {
        match language {
            Language::Python => &self.python,
            Language::Cpp => &self.cpp,
            // ADD MATCH ARM:
            Language::Rust => &self.rust,
        }
    }
}
```

---

## 4. Add to `Language` Enum

**File:** `runtime/src/model/language.rs`

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Language {
    Python,
    Cpp,
    // ADD VARIANT:
    Rust,
}
```

---

## 5. Add Toolchain Support

**File:** `runtime/src/toolchain/tool.rs`

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Tool {
    Python,
    CppCompiler,
    // ADD:
    RustCompiler,
}
```

**File:** `runtime/src/toolchain/registry.rs`

```rust
impl ToolchainRegistry {
    pub fn from_environment() -> Result<Self, WorkerError> {
        Ok(Self {
            python: which::which("python3")?,
            cpp_compiler: which::which("g++")?,
            // ADD DISCOVERY:
            rust_compiler: which::which("rustc")?,
        })
    }

    pub fn tool(&self, tool: Tool) -> &Executable {
        match tool {
            Tool::Python => &self.python,
            Tool::CppCompiler => &self.cpp_compiler,
            // ADD:
            Tool::RustCompiler => &self.rust_compiler,
        }
    }
}
```

---

## 6. Map Proto Language String

**File:** `runtime/src/worker/grpc_server.rs`

```rust
fn map_proto_to_internal(req: ExecuteRequest) -> Result<ExecutionRequest, String> {
    let language = match req.language.as_str() {
        "python" => Language::Python,
        "cpp" => Language::Cpp,
        // ADD:
        "rust" => Language::Rust,
        _ => return Err("Unsupported language".to_string()),
    };
    // ...
}
```

---

## 7. Write the Runtime Implementation

### Example: Interpreted Language (like Python)

**File:** `runtime/src/language/rust.rs`

```rust
use crate::{
    error::WorkerError,
    model::{ExecutionPlan, ExecutionRequest},
    runtime::RuntimeCommand,
    toolchain::Executable,
    workspace::Workspace,
};
use super::LanguageRuntime;

pub struct RustRuntime {
    compiler: Executable,
}

impl LanguageRuntime for RustRuntime {
    fn new(compiler: &Executable) -> Self {
        RustRuntime { compiler: compiler.clone() }
    }

    fn prepare(
        &self,
        request: &ExecutionRequest,
        workspace: &Workspace,
    ) -> Result<ExecutionPlan, WorkerError> {
        // For interpreted languages: no compile step
        Ok(ExecutionPlan {
            compile: None,
            execute: RuntimeCommand {
                executable: self.compiler.clone(),
                args: vec!["main.rs".to_string()], // or however your interpreter works
                working_directory: workspace.path().to_path_buf(),
                stdin: request.stdin.clone(),
                limits: request.limits.clone(),
            },
        })
    }
}
```

### Example: Compiled Language (like C++)

```rust
impl LanguageRuntime for RustRuntime {
    fn new(compiler: &Executable) -> Self {
        RustRuntime { compiler: compiler.clone() }
    }

    fn prepare(
        &self,
        request: &ExecutionRequest,
        workspace: &Workspace,
    ) -> Result<ExecutionPlan, WorkerError> {
        Ok(ExecutionPlan {
            // Compilation step runs in sandbox first
            compile: Some(RuntimeCommand {
                executable: self.compiler.clone(),
                args: vec!["main.rs".to_string(), "-o".to_string(), "main".to_string()],
                working_directory: workspace.path().to_path_buf(),
                stdin: Vec::new(),
                limits: request.limits.clone(),
            }),
            // Execution step runs compiled binary
            execute: RuntimeCommand {
                executable: Executable {
                    path: PathBuf::from("./main"),
                },
                args: vec![],
                working_directory: workspace.path().to_path_buf(),
                stdin: request.stdin.clone(),
                limits: request.limits.clone(),
            },
        })
    }
}
```

---

## 8. Add Tests

### Unit Test (no root)

**File:** `runtime/tests/rust_runtime.rs`

```rust
use runtime_worker::language::{RustRuntime, LanguageRuntime};
use runtime_worker::toolchain::Executable;
use runtime_worker::workspace::Workspace;
use runtime_worker::model::ExecutionRequest;
use std::path::PathBuf;

#[test]
fn rust_runtime_prepares_plan() {
    let runtime = RustRuntime::new(&Executable { path: PathBuf::from("rustc") });
    let ws = Workspace::new().unwrap();
    let req = ExecutionRequest { /* ... */ };
    let plan = runtime.prepare(&req, &ws).unwrap();
    assert!(plan.compile.is_some());
    assert_eq!(plan.execute.executable.path, PathBuf::from("./main"));
}
```

### Integration Test (needs root)

**File:** `api/tests/integration_test.go` — add a test case calling `/v1/executions` with `"language": "rust"`.

---

## 9. Regenerate gRPC Code

```bash
./scripts/gen-proto.sh
```

---

## Checklist for New Language

- [ ] Add `Tool` variant in `toolchain/tool.rs`
- [ ] Add discovery in `toolchain/registry.rs`
- [ ] Add `Language` variant in `model/language.rs`
- [ ] Implement `LanguageRuntime` in `language/<lang>.rs`
- [ ] Register in `language/registry.rs`
- [ ] Map proto string in `worker/grpc_server.rs`
- [ ] Add unit test in `runtime/tests/`
- [ ] Add integration test in `api/tests/`
- [ ] Run `./scripts/gen-proto.sh`
- [ ] Verify: `cargo build && cargo test` + `go build ./... && go test ./...`
