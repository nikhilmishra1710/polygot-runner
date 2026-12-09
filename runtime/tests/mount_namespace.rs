mod common;
use runtime_worker::model::TerminationReason;

use crate::common::{execute_python, open_file_limit};

#[test]
fn check_mount_created() {
    let source = r#"
import os

print(os.readlink("/proc/self/ns/mnt"))
"#;

    let result = execute_python(source, open_file_limit(8));

    assert_eq!(result.termination, TerminationReason::ExitCode(0));
    let host_ns = std::fs::read_link("/proc/self/ns/mnt").unwrap();
    let stdout = String::from_utf8_lossy(&result.output.stdout);

    assert_ne!(stdout.trim(), host_ns.to_string_lossy().trim());
}

#[test]
fn child_cannot_create_a_mount() {
    let source = r#"
import ctypes
libc = ctypes.CDLL(None, use_errno=True)
libc.mount.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_ulong, ctypes.c_void_p]
libc.mount.restype = ctypes.c_int
libc.mount(None, b"/tmp", b"tmpfs", 0, None)
"#;

    let result = execute_python(source, open_file_limit(8));

    assert_eq!(result.termination, TerminationReason::SeccompViolation);
}

#[test]
fn child_mount_sees_all_mounts() {
    let source = r#"
with open("/proc/self/mounts") as f:
    print(len(f.readlines()))
"#;

    let result = execute_python(source, open_file_limit(8));

    assert_eq!(result.termination, TerminationReason::ExitCode(0));

    let stdout = String::from_utf8_lossy(&result.output.stdout);
    let count: usize = stdout.trim().parse().unwrap();

    assert!(count > 0);
}
