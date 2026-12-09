mod common;

use crate::common::{default_limits, execute_python};
use runtime_worker::model::TerminationReason;

#[test]
fn test_seccomp_is_active() {
    let source = r#"
import os
with open("/proc/self/status") as f:
    for line in f:
        if line.startswith("Seccomp:"):
            print(line.strip())
"#;

    let result = execute_python(source, default_limits());
    assert_eq!(result.termination, TerminationReason::ExitCode(0));

    let stdout = String::from_utf8_lossy(&result.output.stdout);
    assert_eq!(stdout.trim(), "Seccomp:\t2");
}

#[test]
fn test_allowed_syscalls() {
    let source = r#"
with open("test.txt", "w") as f:
    f.write("hello")
print("success")
"#;

    let result = execute_python(source, default_limits());
    assert_eq!(result.termination, TerminationReason::ExitCode(0));

    let stdout = String::from_utf8_lossy(&result.output.stdout);
    assert_eq!(stdout.trim(), "success");
}

#[test]
fn test_seccomp_violation() {
    let source = r#"
import ctypes

# Attempt to call the reboot(2) syscall directly
libc = ctypes.CDLL(None)

# 0x01234567 is the LINUX_REBOOT_MAGIC1 constant. 
# It doesn't matter if it fails gracefully in a normal environment, 
# seccomp will intercept it and kill the process instantly.
libc.reboot(0x01234567)
"#;

    let result = execute_python(source, default_limits());

    // The kernel should catch reboot(2) and instantly SIGSYS the process
    assert_eq!(result.termination, TerminationReason::SeccompViolation);
}

#[test]
fn test_payload_cannot_unshare_namespaces() {
    let source = r#"
import ctypes
libc = ctypes.CDLL(None, use_errno=True)
libc.unshare.argtypes = [ctypes.c_int]
libc.unshare.restype = ctypes.c_int
# CLONE_NEWUSER = 0x10000000
libc.unshare(0x10000000)
"#;

    let result = execute_python(source, default_limits());
    assert_eq!(result.termination, TerminationReason::SeccompViolation);
}

#[test]
fn test_capabilities_are_dropped() {
    let source = r#"
import re
with open('/proc/self/status') as f:
    data = f.read()
for key in ('CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb'):
    for line in data.splitlines():
        if line.startswith(key + ':'):
            value = line.split()[1]
            print(f'{key} {int(value, 16)}')
            break
"#;

    let result = execute_python(source, default_limits());
    assert_eq!(result.termination, TerminationReason::ExitCode(0));
    let stdout = String::from_utf8_lossy(&result.output.stdout);
    for line in stdout.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[1], "0");
    }
}

#[test]
fn test_clone3_is_enosys() {
    let source = r#"
import ctypes, os
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
machine = os.uname().machine
sysno = {'x86_64': 435, 'aarch64': 435, 'riscv64': 435}.get(machine)
if sysno is None:
    print('skip')
else:
    res = libc.syscall(sysno, 0, 0)
    err = ctypes.get_errno()
    print(f'{res} {err}')
"#;

    let result = execute_python(source, default_limits());
    assert_eq!(result.termination, TerminationReason::ExitCode(0));
    let stdout = String::from_utf8_lossy(&result.output.stdout)
        .trim()
        .to_string();
    if stdout != "skip" {
        let parts: Vec<&str> = stdout.split_whitespace().collect();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0], "-1");
        assert_eq!(parts[1], "38"); // ENOSYS = 38
    }
}
