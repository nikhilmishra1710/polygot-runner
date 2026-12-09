use libseccomp::{ScmpAction, ScmpArgCompare, ScmpCompareOp, ScmpFilterContext, ScmpSyscall};
use std::io;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SeccompProfile {
    Compile,
    Execute,
}

pub struct SeccompFilter;

const COMMON_SYSCALLS: &[&str] = &[
    // Process and thread management
    "fork",
    "vfork",
    "execve",
    "execveat",
    "exit",
    "exit_group",
    "wait4",
    "waitid",
    "getpid",
    "getppid",
    "gettid",
    "getuid",
    "getgid",
    "geteuid",
    "getegid",
    "getresuid",
    "getresgid",
    "set_tid_address",
    "set_robust_list",
    "get_robust_list",
    "prctl",
    "arch_prctl",
    "rseq",
    "sched_yield",
    "sched_getaffinity",
    "sched_getscheduler",
    "futex",
    // Memory management
    "mmap",
    "mprotect",
    "munmap",
    "brk",
    "mremap",
    "madvise",
    "mlock",
    "munlock",
    "msync",
    "mincore",
    "pkey_mprotect",
    "pkey_alloc",
    "pkey_free",
    "umask",
    // Filesystem and metadata
    "open",
    "openat",
    "openat2",
    "read",
    "write",
    "close",
    "close_range",
    "stat",
    "lstat",
    "fstat",
    "newfstatat",
    "fstatat64",
    "statx",
    "statfs",
    "fstatfs",
    "lseek",
    "pread64",
    "pwrite64",
    "readv",
    "writev",
    "preadv",
    "pwritev",
    "preadv2",
    "pwritev2",
    "access",
    "faccessat",
    "faccessat2",
    "dup",
    "dup2",
    "dup3",
    "fcntl",
    "ioctl",
    "fsync",
    "fdatasync",
    "sync",
    "getcwd",
    "chdir",
    "fchdir",
    "rename",
    "renameat",
    "renameat2",
    "mkdir",
    "mkdirat",
    "rmdir",
    "unlink",
    "unlinkat",
    "readlink",
    "readlinkat",
    "chmod",
    "fchmod",
    "fchmodat",
    "chown",
    "fchown",
    "fchownat",
    "getdents",
    "getdents64",
    "symlink",
    "symlinkat",
    "link",
    "linkat",
    "copy_file_range",
    "utimensat",
    "futimesat",
    // Signals, timers, and profiling
    "rt_sigaction",
    "rt_sigprocmask",
    "rt_sigreturn",
    "rt_sigpending",
    "rt_sigtimedwait",
    "sigaltstack",
    "nanosleep",
    "gettimeofday",
    "clock_gettime",
    "clock_getres",
    "clock_nanosleep",
    "alarm",
    "timer_create",
    "timer_settime",
    "timer_delete",
    // Polling and IPC
    "pipe",
    "pipe2",
    "select",
    "pselect6",
    "poll",
    "ppoll",
    "epoll_create",
    "epoll_create1",
    "epoll_ctl",
    "epoll_wait",
    "epoll_pwait",
    "epoll_pwait2",
    "eventfd",
    "eventfd2",
    // System information, limits, and entropy
    "uname",
    "getrlimit",
    "setrlimit",
    "prlimit64",
    "getrusage",
    "sysinfo",
    "getrandom",
    // Local networking
    "socket",
    "connect",
    "bind",
    "listen",
    "accept",
    "accept4",
    "sendto",
    "recvfrom",
    "sendmsg",
    "recvmsg",
    "getsockopt",
    "setsockopt",
    "getsockname",
    "getpeername",
    "socketpair",
    "shutdown",
];

const COMPILER_ONLY_SYSCALLS: &[&str] =
    &["memfd_create", "sched_setaffinity", "sched_setscheduler"];

impl SeccompFilter {
    pub fn install(profile: SeccompProfile) -> io::Result<()> {
        let mut ctx = ScmpFilterContext::new_filter(ScmpAction::KillProcess)
            .map_err(|e| io::Error::other(e.to_string()))?;

        for syscall_name in COMMON_SYSCALLS {
            allow_syscall(&mut ctx, syscall_name)?;
        }

        if profile == SeccompProfile::Compile {
            for syscall_name in COMPILER_ONLY_SYSCALLS {
                allow_syscall(&mut ctx, syscall_name)?;
            }
        }

        allow_clone_without_namespaces(&mut ctx)?;
        deny_clone3_with_enosys(&mut ctx)?;

        ctx.load().map_err(|e| io::Error::other(e.to_string()))?;

        Ok(())
    }
}

fn allow_syscall(ctx: &mut ScmpFilterContext, syscall_name: &str) -> io::Result<()> {
    if let Ok(syscall) = ScmpSyscall::from_name(syscall_name) {
        ctx.add_rule(ScmpAction::Allow, syscall)
            .map_err(|e| io::Error::other(format!("Failed to allow {}: {}", syscall_name, e)))?;
    }

    Ok(())
}

fn allow_clone_without_namespaces(ctx: &mut ScmpFilterContext) -> io::Result<()> {
    let namespace_flags = (libc::CLONE_NEWNS
        | libc::CLONE_NEWCGROUP
        | libc::CLONE_NEWUTS
        | libc::CLONE_NEWIPC
        | libc::CLONE_NEWUSER
        | libc::CLONE_NEWPID
        | libc::CLONE_NEWNET
        | libc::CLONE_NEWTIME) as u64;
    let clone = ScmpSyscall::from_name("clone").map_err(|e| io::Error::other(e.to_string()))?;
    let allow_without_namespace_flags =
        ScmpArgCompare::new(0, ScmpCompareOp::MaskedEqual(namespace_flags), 0);

    ctx.add_rule_conditional(ScmpAction::Allow, clone, &[allow_without_namespace_flags])
        .map_err(|e| io::Error::other(format!("Failed to filter clone namespaces: {}", e)))?;

    Ok(())
}

fn deny_clone3_with_enosys(ctx: &mut ScmpFilterContext) -> io::Result<()> {
    let clone3 = ScmpSyscall::from_name("clone3").map_err(|e| io::Error::other(e.to_string()))?;

    ctx.add_rule(ScmpAction::Errno(libc::ENOSYS), clone3)
        .map_err(|e| io::Error::other(format!("Failed to filter clone3: {}", e)))?;

    Ok(())
}
