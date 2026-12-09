use std::io;

const SANDBOX_HOSTNAME: &[u8] = b"sandbox";
const SIOCGIFFLAGS: libc::c_ulong = 0x8913;
const SIOCSIFFLAGS: libc::c_ulong = 0x8914;

#[repr(C, align(8))]
struct IfReq {
    name: [libc::c_char; libc::IFNAMSIZ],
    flags: libc::c_short,
    _padding: [u8; 22],
}

fn write_setgroups(pid: libc::pid_t) -> io::Result<()> {
    let path = format!("/proc/{pid}/setgroups");

    std::fs::write(path, "deny")?;

    Ok(())
}

fn write_uid_map(pid: libc::pid_t) -> io::Result<()> {
    let uid = unsafe { libc::geteuid() };

    let path = format!("/proc/{pid}/uid_map");
    let content = format!("0 {uid} 1");
    std::fs::write(path, content)?;
    Ok(())
}

fn write_gid_map(pid: libc::pid_t) -> io::Result<()> {
    let gid = unsafe { libc::getegid() };

    let path = format!("/proc/{pid}/gid_map");
    let content = format!("0 {gid} 1");
    std::fs::write(path, content)?;
    Ok(())
}

pub struct NamespaceManager;

impl NamespaceManager {
    pub fn enter_user_namespace() -> io::Result<()> {
        let rc = unsafe { libc::unshare(libc::CLONE_NEWUSER) };

        if rc == -1 {
            return Err(io::Error::last_os_error());
        }

        Ok(())
    }

    pub fn finish_user_namespace(pid: libc::pid_t) -> io::Result<()> {
        write_setgroups(pid)?;
        write_uid_map(pid)?;
        write_gid_map(pid)?;

        Ok(())
    }
}

pub struct MountNamespace;

impl MountNamespace {
    pub fn enter() -> io::Result<()> {
        let rc = unsafe { libc::unshare(libc::CLONE_NEWNS) };

        if rc == -1 {
            return Err(io::Error::last_os_error());
        }

        Ok(())
    }

    pub fn make_private() -> io::Result<()> {
        let rc = unsafe {
            libc::mount(
                std::ptr::null(),
                c"/".as_ptr(),
                std::ptr::null(),
                libc::MS_REC | libc::MS_PRIVATE,
                std::ptr::null(),
            )
        };

        if rc == -1 {
            return Err(io::Error::last_os_error());
        }

        Ok(())
    }
}

pub struct IsolationNamespaces;

impl IsolationNamespaces {
    pub fn enter() -> io::Result<()> {
        let flags = libc::CLONE_NEWUTS | libc::CLONE_NEWIPC | libc::CLONE_NEWNET;

        if unsafe { libc::unshare(flags) } == -1 {
            return Err(io::Error::last_os_error());
        }

        Ok(())
    }

    pub fn configure() -> io::Result<()> {
        set_hostname(SANDBOX_HOSTNAME)?;
        bring_loopback_up()
    }
}

fn set_hostname(hostname: &[u8]) -> io::Result<()> {
    if unsafe { libc::sethostname(hostname.as_ptr().cast(), hostname.len()) } == -1 {
        return Err(io::Error::last_os_error());
    }

    Ok(())
}

fn bring_loopback_up() -> io::Result<()> {
    let fd = unsafe { libc::socket(libc::AF_INET, libc::SOCK_DGRAM | libc::SOCK_CLOEXEC, 0) };

    if fd == -1 {
        return Err(io::Error::last_os_error());
    }

    let result = configure_loopback(fd);
    unsafe {
        libc::close(fd);
    }

    result
}

fn configure_loopback(fd: libc::c_int) -> io::Result<()> {
    let mut request: IfReq = unsafe { std::mem::zeroed() };

    for (dst, src) in request.name.iter_mut().zip(b"lo\0") {
        *dst = *src as libc::c_char;
    }

    if unsafe { libc::ioctl(fd, SIOCGIFFLAGS, &mut request) } == -1 {
        return Err(io::Error::last_os_error());
    }

    request.flags |= libc::IFF_UP as libc::c_short;

    if unsafe { libc::ioctl(fd, SIOCSIFFLAGS, &request) } == -1 {
        return Err(io::Error::last_os_error());
    }

    Ok(())
}
