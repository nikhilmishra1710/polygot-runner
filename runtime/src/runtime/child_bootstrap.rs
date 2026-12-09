use std::{
    ffi::CString,
    io,
    os::{
        fd::{AsRawFd, OwnedFd},
        unix::ffi::OsStrExt,
    },
};

use crate::{
    runtime::{RuntimeCommand, unix::configure_child},
    sandbox::RootFilesystem,
    seccomp::SeccompFilter,
};

pub struct ChildBootstrap<'a> {
    command: &'a RuntimeCommand,

    stdin: OwnedFd,
    stdout: OwnedFd,
    stderr: OwnedFd,
}

impl<'a> ChildBootstrap<'a> {
    pub fn new(
        command: &'a RuntimeCommand,
        stdin: OwnedFd,
        stdout: OwnedFd,
        stderr: OwnedFd,
    ) -> Self {
        Self {
            command,
            stdin,
            stdout,
            stderr,
        }
    }
}

impl<'a> ChildBootstrap<'a> {
    pub fn run(self) -> ! {
        if let Err(err) = self.run_inner() {
            eprintln!("{err}");
        }

        unsafe {
            libc::_exit(127);
        }
    }

    fn run_inner(self) -> io::Result<()> {
        self.redirect_stdio()?;
        self.configure()?;
        self.exec()?;

        unreachable!();
    }

    fn redirect_stdio(&self) -> io::Result<()> {
        redirect(&self.stdin, libc::STDIN_FILENO)?;
        redirect(&self.stdout, libc::STDOUT_FILENO)?;
        redirect(&self.stderr, libc::STDERR_FILENO)?;

        Ok(())
    }

    fn configure(&self) -> io::Result<()> {
        let rootfs = RootFilesystem::new(&self.command.working_directory);

        rootfs.setup(&self.command.working_directory, 64 * 1024 * 1024)?;
        rootfs.enter()?;
        configure_child(&self.command.limits)?;
        std::env::set_current_dir("/")?;

        drop_capabilities()?;

        unsafe {
            // This tells the kernel: "This process and its children can NEVER gain new privileges"
            // (e.g., via setuid binaries). Seccomp requires this.
            if libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 {
                eprintln!("Fatal: Failed to set NO_NEW_PRIVS");
                std::process::exit(1);
            }
        }

        // 4. Install Seccomp Filter
        if let Err(e) = SeccompFilter::install(self.command.seccomp_profile) {
            eprintln!("Fatal: Failed to install seccomp filter: {}", e);
            std::process::exit(1);
        }

        Ok(())
    }

    fn exec(self) -> io::Result<()> {
        let exe = CString::new(self.command.executable.path.as_os_str().as_bytes())?;

        let mut argv = Vec::new();

        argv.push(exe.clone());

        for arg in &self.command.args {
            argv.push(CString::new(arg.as_bytes())?);
        }

        let argv_ptrs: Vec<_> = argv
            .iter()
            .map(|s| s.as_ptr())
            .chain(std::iter::once(std::ptr::null()))
            .collect();

        unsafe {
            libc::execv(exe.as_ptr(), argv_ptrs.as_ptr());
        }

        Err(io::Error::last_os_error())
    }
}

fn redirect(fd: &OwnedFd, target: libc::c_int) -> io::Result<()> {
    let rc = unsafe { libc::dup2(fd.as_raw_fd(), target) };

    if rc == -1 {
        return Err(io::Error::last_os_error());
    }

    Ok(())
}

fn drop_capabilities() -> io::Result<()> {
    // 1. Lock down securebits: prevent setuid from granting capabilities.
    //    SECBIT_NOROOT | SECBIT_NOROOT_LOCKED
    let securebits = (libc::SECBIT_NOROOT | libc::SECBIT_NOROOT_LOCKED) as libc::c_ulong;
    if unsafe { libc::prctl(libc::PR_SET_SECUREBITS, securebits, 0, 0, 0) } == -1 {
        return Err(io::Error::last_os_error());
    }

    // 2. Drop all capabilities from the bounding set.
    //    Loop over all possible capability numbers (0..=63). Stop at EINVAL.
    for cap in 0..=63 {
        let rc = unsafe { libc::prctl(libc::PR_CAPBSET_DROP, cap as libc::c_ulong, 0, 0, 0) };
        if rc == -1 {
            let err = io::Error::last_os_error();
            if err.raw_os_error() != Some(libc::EINVAL) {
                return Err(err);
            }
            // EINVAL means the capability number is invalid (past CAP_LAST_CAP). Stop.
            break;
        }
    }

    // 3. Clear all ambient capabilities.
    if unsafe {
        libc::prctl(
            libc::PR_CAP_AMBIENT,
            libc::PR_CAP_AMBIENT_CLEAR_ALL as libc::c_ulong,
            0,
            0,
            0,
        )
    } == -1
    {
        let err = io::Error::last_os_error();
        // PR_CAP_AMBIENT_CLEAR_ALL may return EINVAL on older kernels; ignore.
        if err.raw_os_error() != Some(libc::EINVAL) {
            return Err(err);
        }
    }

    // 4. Zero out the effective, permitted, and inheritable sets via capset.
    //    Use version 3 (two 32-bit words = 64 capabilities).
    #[repr(C)]
    struct CapHeader {
        version: u32,
        pid: i32,
    }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct CapData {
        effective: u32,
        permitted: u32,
        inheritable: u32,
    }

    const LINUX_CAPABILITY_VERSION_3: u32 = 0x20080522;

    let header = CapHeader {
        version: LINUX_CAPABILITY_VERSION_3,
        pid: 0, // 0 means current thread
    };
    let data = [CapData::default(); 2];

    // syscall(SYS_capset, &header, &data)
    let rc = unsafe { libc::syscall(libc::SYS_capset, &header as *const CapHeader, data.as_ptr()) };
    if rc == -1 {
        return Err(io::Error::last_os_error());
    }

    Ok(())
}
