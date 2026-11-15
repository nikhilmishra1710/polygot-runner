mod manager;
#[allow(clippy::module_inception)]
mod workspace;

pub use manager::WorkspaceManager;
pub use workspace::Workspace;
