use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use uuid::Uuid;

use tracing::{debug, info};

pub struct ExecutionCgroup {
    path: PathBuf,
}

impl ExecutionCgroup {
    pub fn create() -> io::Result<Self> {
        info!("cgroup:create");
        let id = Uuid::new_v4().to_string();

        // Prefer unified cgroup2 mount when available, otherwise fall back to /sys/fs/cgroup/<id>
        let base = if Path::new("/sys/fs/cgroup/unified")
            .join("cgroup.controllers")
            .exists()
        {
            PathBuf::from("/sys/fs/cgroup/unified")
        } else {
            PathBuf::from("/sys/fs/cgroup")
        };

        let path = base.join(&id);
        match fs::create_dir_all(&path) {
            Ok(()) => Ok(Self { path }),
            Err(err)
                if cfg!(test)
                    && matches!(
                        err.kind(),
                        io::ErrorKind::ReadOnlyFilesystem | io::ErrorKind::PermissionDenied
                    ) =>
            {
                let fallback = std::env::temp_dir().join(format!("ide-runtime-cgroup-{}", id));
                fs::create_dir_all(&fallback)?;
                Ok(Self { path: fallback })
            }
            Err(err) => Err(err),
        }
    }

    // Reconstructs the wrapper from a path so the child can use it
    pub fn from_path(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn attach(&self, pid: i32) -> io::Result<()> {
        std::fs::write(self.procs_file(), pid.to_string())
    }

    pub fn set_memory_limit(&self, bytes: u64) -> io::Result<()> {
        debug!(bytes, "cgroup:memory-limit");
        // memory.max sets the hard limit for memory usage in bytes.
        // If the process exceeds this, the kernel's OOM killer will terminate it.
        std::fs::write(self.path.join("memory.max"), bytes.to_string())
    }

    pub fn set_pid_limit(&self, limit: u32) -> io::Result<()> {
        debug!(limit, "cgroup:pid-limit");
        // pids.max prevents fork bombs by limiting the total number of
        // processes/threads allowed inside this cgroup.
        std::fs::write(self.path.join("pids.max"), limit.to_string())
    }

    pub fn set_cpu_limit(&self, quota_us: u64, period_us: u64) -> io::Result<()> {
        // cpu.max takes two space-separated values: "$MAX $PERIOD"
        // For example, "100000 100000" means 100% of 1 CPU core.
        // "50000 100000" means 50% of 1 CPU core.
        std::fs::write(
            self.path.join("cpu.max"),
            format!("{} {}", quota_us, period_us),
        )
    }

    fn procs_file(&self) -> PathBuf {
        self.path.join("cgroup.procs")
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for ExecutionCgroup {
    fn drop(&mut self) {
        info!(path = ?self.path, "cgroup:drop");
        // 1. Kill any remaining processes in the cgroup
        let procs_path = self.path.join("cgroup.procs");
        if let Ok(content) = std::fs::read_to_string(&procs_path) {
            for line in content.lines() {
                if let Ok(pid) = line.trim().parse::<i32>() {
                    unsafe {
                        libc::kill(pid, libc::SIGKILL);
                    }
                }
            }
        }

        // 2. Retry rmdir with backoff to give kernel time to release resources
        let mut retries = 5;
        while retries > 0 {
            match std::fs::remove_dir(&self.path) {
                Ok(()) => return,
                Err(e) if e.raw_os_error() == Some(libc::EBUSY) => {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                    retries -= 1;
                }
                Err(_) => return,
            }
        }
    }
}
