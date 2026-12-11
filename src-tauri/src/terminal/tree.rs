//! Ends a shell together with everything it started.
//!
//! Windows: the shell is placed in a Job Object with KILL_ON_JOB_CLOSE, so its whole
//! process tree ends when the session closes, and also when WispCode itself exits or
//! crashes, because the OS closes the job handle. Processes the shell starts in the
//! first instant before assignment, or that explicitly break away from the job, are
//! not covered.
//!
//! Unix: the PTY makes the shell a session and process-group leader; the group gets
//! SIGHUP, which is what closing a terminal window does.

pub struct ProcessTree {
    #[cfg(windows)]
    job: Option<windows::Job>,
    #[cfg(unix)]
    group: Option<i32>,
}

impl ProcessTree {
    pub fn adopt(pid: Option<u32>) -> Self {
        Self {
            #[cfg(windows)]
            job: pid.and_then(windows::Job::with_process),
            #[cfg(unix)]
            group: pid.and_then(|p| i32::try_from(p).ok()),
        }
    }

    pub fn terminate(&self) {
        #[cfg(windows)]
        if let Some(job) = &self.job {
            job.terminate();
        }
        #[cfg(unix)]
        if let Some(group) = self.group {
            // SAFETY: killpg only sends a signal; a stale group id fails with ESRCH and is ignored.
            unsafe {
                libc::killpg(group, libc::SIGHUP);
            }
        }
    }
}

impl Drop for ProcessTree {
    fn drop(&mut self) {
        self.terminate();
    }
}

#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::null;

    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };

    pub struct Job(HANDLE);

    // SAFETY: a job handle is a kernel object reference; the calls made on it are thread-safe.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn with_process(pid: u32) -> Option<Self> {
            // SAFETY: every handle is checked before use and closed on each failure path; `info`
            // is a plain C struct that is valid when zeroed.
            unsafe {
                let job = CreateJobObjectW(null(), null());
                if job.is_null() {
                    return None;
                }
                let job = Job(job);
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let set = SetInformationJobObject(
                    job.0,
                    JobObjectExtendedLimitInformation,
                    (&raw const info).cast::<c_void>(),
                    u32::try_from(size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>()).ok()?,
                );
                if set == 0 {
                    return None;
                }
                let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
                if process.is_null() {
                    return None;
                }
                let assigned = AssignProcessToJobObject(job.0, process);
                CloseHandle(process);
                (assigned != 0).then_some(job)
            }
        }

        pub fn terminate(&self) {
            // SAFETY: the handle is valid for the lifetime of `self`.
            unsafe {
                TerminateJobObject(self.0, 1);
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            // SAFETY: closing the last handle triggers KILL_ON_JOB_CLOSE; the handle is not used again.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}
